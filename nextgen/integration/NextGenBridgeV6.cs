// V6 GRACEFUL PAUSE REVIEW CANDIDATE ONLY. Not included in the installed v0.9 WinForms project.
// Requires .NET Framework with System.Web.Extensions and Node.js 22+.
// Signed download links are passed through stdin, NEVER command line arguments or temp JSON.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
namespace DownloadXDesktop {
 internal static class NextGenBridgeV6 {
  public sealed class Event {
   public string State;
   public string Message;
   public long Bytes;
   public long TotalBytes;
   public double SpeedBytesPerSec;
   public int Workers;
   public double EtaSeconds;
   public string Protocol;
  }
  public sealed class Handle : IDisposable {
   public Process Process;
   private int closed;
   public bool IsRunning { get { return Process != null && !Process.HasExited; } }
   public void Cancel() {
    // New v6 worker protocol: a gracefully aborted transfer keeps its verified
    // checkpoints and releases the output ownership lock immediately.
    if(Process==null||Process.HasExited)return;
    try {
     lock(Process.StandardInput) {
      Process.StandardInput.WriteLine("{\"schema\":1,\"action\":\"cancel\"}");
      Process.StandardInput.Flush();
     }
    } catch {
     // If stdin failed because the worker has already terminated, do not attempt
     // arbitrary filesystem cleanup. The downloaded bytes are never deleted here.
    }
   }
   public void Pause(){Cancel();}
   public void Dispose(){if(Interlocked.Exchange(ref closed,1)!=0)return;if(Process!=null)Process.Dispose();}
  }
  private static string ToAsciiJson(string json) {
   var result=new StringBuilder(json.Length);
   foreach(char c in json) {
    if(c>127)result.Append("\\u").Append(((int)c).ToString("x4",System.Globalization.CultureInfo.InvariantCulture));
    else result.Append(c);
   }
   return result.ToString();
  }
  public static Handle Launch(string canonicalRoot,string nodeExecutable,string url,string output,
   int connections,int speedKBps,Action<Event> onEvent,Action<int> onExit, bool allowVerifiedLinkRenewal=false, Dictionary<string,object> advancedTransport=null) {
   if(String.IsNullOrWhiteSpace(canonicalRoot)||!Path.IsPathRooted(canonicalRoot))
    throw new ArgumentException("Canonical project root must be an absolute directory");
   if(connections<1||connections>12)throw new ArgumentOutOfRangeException("connections");
   if(speedKBps<0||speedKBps>100000000)throw new ArgumentOutOfRangeException("speedKBps");
   Uri uri;
   if(!Uri.TryCreate(url,UriKind.Absolute,out uri)||
     (uri.Scheme!=Uri.UriSchemeHttp && uri.Scheme!=Uri.UriSchemeHttps)||uri.UserInfo.Length!=0)
    throw new ArgumentException("Valid HTTP(S) URL without embedded credentials required");
   if(!Path.IsPathRooted(output))throw new ArgumentException("Absolute output path required");
   string worker=Path.Combine(canonicalRoot,"Source","NextGen","engine","stdio-worker.mjs");
   if(!File.Exists(worker))throw new FileNotFoundException("NextGen source is not staged",worker);
   if(!File.Exists(nodeExecutable))throw new FileNotFoundException("Node executable not found",nodeExecutable);
   string request=new JavaScriptSerializer().Serialize(new {
    schema=1,action="download",url=url,output=output,
    concurrency=connections,speedLimitKBps=speedKBps,
    adaptiveConcurrency=true,autoChunking=true,retries=3,allowHttp2=true,
    allowVerifiedLinkRenewal=allowVerifiedLinkRenewal,advancedTransport=advancedTransport
   });
   // Framework 4.0 does not support ProcessStartInfo.StandardInputEncoding.
   // Escape non-ASCII UTF-16 units before writing JSON through the legacy
   // redirected stdin codepage. The Node worker's JSON parser restores Arabic
   // filenames and other Unicode values without exposing the URL in argv.
   request=ToAsciiJson(request);
   var psi=new ProcessStartInfo {
    FileName=nodeExecutable,
    Arguments="\""+worker.Replace("\"",String.Empty)+"\"",
    WorkingDirectory=canonicalRoot,
    UseShellExecute=false,CreateNoWindow=true,
    RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
   };
   var process=new Process();process.StartInfo=psi;
   process.OutputDataReceived+=delegate(object sender,DataReceivedEventArgs e){
    if(e.Data==null||e.Data.Length>8192||onEvent==null)return;
    try {
     var fields=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(e.Data);
     if(fields==null||!fields.ContainsKey("state"))return;
     var evt=new Event();evt.State=Convert.ToString(fields["state"]);
     if(fields.ContainsKey("message"))evt.Message=Convert.ToString(fields["message"]);
     if(fields.ContainsKey("bytes") && fields["bytes"]!=null)evt.Bytes=Convert.ToInt64(fields["bytes"]);
     if(fields.ContainsKey("totalBytes") && fields["totalBytes"]!=null)evt.TotalBytes=Convert.ToInt64(fields["totalBytes"]);
     if(fields.ContainsKey("speedBytesPerSec") && fields["speedBytesPerSec"]!=null)
      evt.SpeedBytesPerSec=Convert.ToDouble(fields["speedBytesPerSec"]);
     if(fields.ContainsKey("workers") && fields["workers"]!=null)evt.Workers=Convert.ToInt32(fields["workers"]);
     if(fields.ContainsKey("etaSeconds") && fields["etaSeconds"]!=null)evt.EtaSeconds=Convert.ToDouble(fields["etaSeconds"]);
     if(fields.ContainsKey("protocol") && fields["protocol"]!=null)evt.Protocol=Convert.ToString(fields["protocol"]);
     onEvent(evt); // Caller must marshal to the WinForms UI thread.
    } catch { /* Keep the transfer alive when a diagnostic line is malformed. */ }
   };
   process.ErrorDataReceived+=delegate(object sender,DataReceivedEventArgs e){
    // Do not forward full stderr to UI logs: it could contain tokenized URLs.
   };
   var handle=new Handle{Process=process};
   try {
    if(!process.Start())throw new IOException("Could not start NextGen worker");
    process.BeginOutputReadLine();process.BeginErrorReadLine();
    // Do not close stdin here: the WinForms pause button can send a bounded
    // cancellation control message on a later line. Legacy EOF clients still work.
    process.StandardInput.WriteLine(request);
    process.StandardInput.Flush();
    ThreadPool.QueueUserWorkItem(delegate{
     try{process.WaitForExit();if(onExit!=null)onExit(process.ExitCode);}
     catch{} // Caller may have disposed after intentional cancellation.
     finally{try{process.StandardInput.Close();}catch{}}
    });
    return handle;
   }catch{
    try{if(!process.HasExited)process.Kill();}catch{}
    handle.Dispose();throw;
   }
  }
 }
}
