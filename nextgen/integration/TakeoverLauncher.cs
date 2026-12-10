// Native messaging stdio launcher. No command shell or URL command-line arguments.
// Only the canonical project's trusted registered Node executable is started.
using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Text;
using System.Web.Script.Serialization;
using System.Collections.Generic;
namespace DownloadXDesktop {
 public static class TakeoverLauncher {
  public static int Main(){
   Process child=null;
   try{
    string folder=AppDomain.CurrentDomain.BaseDirectory;
    string root=Path.GetFullPath(Path.Combine(folder,"..",".."));
    if(!File.Exists(Path.Combine(root,"portable.flag")))return 2;
    string config=Path.Combine(folder,"node-runtime.json");
    if(!File.Exists(config)||new FileInfo(config).Length>4096)return 3;
    var data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(config));
    string node=Convert.ToString(data["node"]);
    string worker=Path.Combine(root,"Source","NextGen","integration","takeover-host.mjs");
    if(!Path.IsPathRooted(node)||!File.Exists(node)||!File.Exists(worker)||
       (File.GetAttributes(node)&FileAttributes.ReparsePoint)!=0)return 4;
    // Framework 4.x creates a StreamWriter for redirected input. Use a BOM-free encoding
    // before starting it; otherwise the preamble corrupts the binary native frame.
    Console.InputEncoding=new UTF8Encoding(false);
    Console.OutputEncoding=new UTF8Encoding(false);
    child=new Process{StartInfo=new ProcessStartInfo{
     FileName=node,Arguments="\""+worker+"\"",WorkingDirectory=root,
     UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
     RedirectStandardOutput=true,RedirectStandardError=true
    }};
    if(!child.Start())return 5;
    var running=child;
    var stdin=new Thread(delegate(){
     try{var source=Console.OpenStandardInput();var dest=running.StandardInput.BaseStream;byte[] block=new byte[16384];int n;while((n=source.Read(block,0,block.Length))>0){dest.Write(block,0,n);dest.Flush();}}
     catch{}finally{try{running.StandardInput.Close();}catch{}}
    });stdin.IsBackground=true;stdin.Start();
    var stderr=new Thread(delegate(){try{running.StandardError.BaseStream.CopyTo(Stream.Null);}catch{}});
    stderr.IsBackground=true;stderr.Start();
    Stream output=Console.OpenStandardOutput();
    byte[] bytes=new byte[16384];int read;
    while((read=child.StandardOutput.BaseStream.Read(bytes,0,bytes.Length))>0){output.Write(bytes,0,read);output.Flush();}
    child.WaitForExit();return child.ExitCode;
   }catch{return 1;}
   finally{if(child!=null){try{if(!child.HasExited)child.Kill();}catch{}child.Dispose();}}
  }
 }
}
