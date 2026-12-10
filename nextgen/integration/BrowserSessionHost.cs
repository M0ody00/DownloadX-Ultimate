// Separate native messaging host candidate; does not replace com.downloadx.host.
// Only records explicit, completed browser-owned downloads; never reads credentials or file contents.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Security.Cryptography;
using System.Web.Script.Serialization;

namespace DownloadXDesktop {
 public static class BrowserSessionHost {
  private const int MaxFrame=65536;
  private static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
  static byte[] ReadExactly(Stream s,int count) {
   byte[] b=new byte[count];int offset=0;
   while(offset<count){int n=s.Read(b,offset,count-offset);if(n==0)throw new EndOfStreamException();offset+=n;}
   return b;
  }
  static void Reply(Stream s,object message) {
   byte[] b=Encoding.UTF8.GetBytes(Json.Serialize(message));
   byte[] n=BitConverter.GetBytes(b.Length);s.Write(n,0,n.Length);s.Write(b,0,b.Length);s.Flush();
  }
  static void RefuseReparse(string p) {
   if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new IOException("REPARSE_POINT_REFUSED");
  }
  static string CanonicalRoot() {
   string root=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..",".."));
   if(!File.Exists(Path.Combine(root,"portable.flag")))throw new IOException("CANONICAL_PORTABLE_FOLDER_REQUIRED");
   RefuseReparse(root);return root;
  }
  static string ReceiptRoot(string root) {
   string state=Path.Combine(root,"State");
   Directory.CreateDirectory(state);RefuseReparse(state);
   string dest=Path.Combine(state,"BrowserReceipts");
   Directory.CreateDirectory(dest);RefuseReparse(dest);return dest;
  }
  static string RequiredText(Dictionary<string,object> data,string key,int max) {
   object o;string s;
   if(!data.TryGetValue(key,out o)||(s=o as string)==null||s.Length<1||s.Length>max)
     throw new IOException("INVALID_"+key);
   foreach(char c in s)if(char.IsControl(c))throw new IOException("INVALID_"+key);
   return s;
  }
  static long RequiredInteger(Dictionary<string,object> d,string key,long min) {
   object raw;if(!d.TryGetValue(key,out raw)||!(raw is int||raw is long))throw new IOException("INVALID_"+key);
   long n=Convert.ToInt64(raw);if(n<min)throw new IOException("INVALID_"+key);return n;
  }
  public static int Main(string[] args) {
   Stream input=Console.OpenStandardInput(),output=Console.OpenStandardOutput();
   try{
    int length=BitConverter.ToInt32(ReadExactly(input,4),0);
    if(length<2||length>MaxFrame)throw new IOException("INVALID_FRAME");
    var d=Json.Deserialize<Dictionary<string,object>>(new UTF8Encoding(false,true).GetString(ReadExactly(input,length)));
    if(d==null||d.Count!=7||RequiredInteger(d,"schema",1)!=1||
      RequiredText(d,"type",32)!="browser-completed")throw new IOException("INVALID_MESSAGE");
    string browser=RequiredText(d,"browser",24);
    if(browser!="chromium"&&browser!="firefox")throw new IOException("INVALID_BROWSER");
    long id=RequiredInteger(d,"downloadId",0),bytes=RequiredInteger(d,"bytes",0);
    string stamp=RequiredText(d,"startTime",64);
    DateTimeOffset started;
    if(!DateTimeOffset.TryParse(stamp,System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.AssumeUniversal,out started))
      throw new IOException("INVALID_START_TIME");
    string file=RequiredText(d,"filename",32760);
    // No UNC, device paths, relative paths, alternate data streams or reparse points.
    if(file.Length<3||!Char.IsLetter(file[0])||file[1]!=':'||(file[2]!='\\'&&file[2]!='/')||file.IndexOf(':',2)>=0)
      throw new IOException("LOCAL_ABSOLUTE_FILE_REQUIRED");
    file=Path.GetFullPath(file);
    var info=new FileInfo(file);
    if(!info.Exists||info.Length!=bytes)throw new IOException("BROWSER_FILE_NOT_COMPLETE");
    RefuseReparse(file);
    for(DirectoryInfo parent=info.Directory;parent!=null;parent=parent.Parent)RefuseReparse(parent.FullName);
    string folder=ReceiptRoot(CanonicalRoot());
    string stable=Json.Serialize(new {browser=browser,downloadId=id,bytes=bytes,filename=file,startTime=started.ToUniversalTime().ToString("o")});
    string hash;
    using(var sha=SHA256.Create())hash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(stable))).Replace("-","").ToLowerInvariant();
    string final=Path.Combine(folder,hash+".json");
    if(File.Exists(final)){RefuseReparse(final);Reply(output,new {ok=true,duplicate=true,receiptId=hash});return 0;}
    string temp=Path.Combine(folder,hash+"."+Guid.NewGuid().ToString("N")+".pending");
    try{
     var record=new {schema=1,type="browser-completed",browser=browser,downloadId=id,bytes=bytes,
       filename=file,startTime=started.ToUniversalTime().ToString("o"),receivedUtc=DateTime.UtcNow.ToString("o"),transferOwner="browser"};
     byte[] payload=Encoding.UTF8.GetBytes(Json.Serialize(record));
     using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){stream.Write(payload,0,payload.Length);stream.Flush(true);}
     try{File.Move(temp,final);}catch(IOException){if(!File.Exists(final))throw;RefuseReparse(final);}
    }finally{if(File.Exists(temp))File.Delete(temp);}
    Reply(output,new {ok=true,receiptId=hash});return 0;
   }catch{try{Reply(output,new {ok=false,code="BROWSER_RECEIPT_REJECTED"});}catch{}return 1;}
  }
 }
}
