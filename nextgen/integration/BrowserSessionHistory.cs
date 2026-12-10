// Consume completed-browser receipts as read-only history. No re-download, move,
// deletion, credential access, or automatic opening of the selected file.
using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;
namespace DownloadXDesktop {
 public static class BrowserSessionHistory {
  public sealed class Receipt {
   public string ReceiptId, Filename, Browser, StartTime;
   public long Bytes;
   public bool Exists;
  }
  public static List<Receipt> Read(string canonicalRoot,int limit=500){
   if(!Path.IsPathRooted(canonicalRoot)||limit<1||limit>5000)throw new ArgumentException("INVALID_RECEIPT_QUERY");
   string directory=Path.Combine(canonicalRoot,"State","BrowserReceipts");
   var result=new List<Receipt>();
   if(!Directory.Exists(directory))return result;
   foreach(string file in Directory.EnumerateFiles(directory,"*.json",SearchOption.TopDirectoryOnly)){
    if(result.Count>=limit)break;
    try{
     var meta=new FileInfo(file);
     if(meta.Length>65536||(meta.Attributes&FileAttributes.ReparsePoint)!=0)continue;
     string id=Path.GetFileNameWithoutExtension(file);
     if(!System.Text.RegularExpressions.Regex.IsMatch(id,"^[a-f0-9]{64}$"))continue;
     var row=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(file));
     if(Convert.ToInt32(row["schema"])!=1||Convert.ToString(row["type"])!="browser-completed"||
       Convert.ToString(row["transferOwner"])!="browser")continue;
     string filename=Convert.ToString(row["filename"]);
     long bytes=Convert.ToInt64(row["bytes"]);
     if(filename.Length<3||!Char.IsLetter(filename[0])||filename[1]!=':'||filename[2]!='\\'||filename.IndexOf(':',2)>=0||bytes<0)continue;
     var local=new FileInfo(filename);
     result.Add(new Receipt {ReceiptId=id,Filename=filename,Bytes=bytes,Browser=Convert.ToString(row["browser"]),
      StartTime=Convert.ToString(row["startTime"]),Exists=local.Exists&&local.Length==bytes});
    }catch{ /* Corrupt receipts never block history or trigger network operations. */ }
   }
   result.Sort((a,b)=>String.CompareOrdinal(b.StartTime,a.StartTime));return result;
  }
 }
}
