// Shared, cooperative bandwidth budget. All concurrent DownloadX jobs in one
// batch/scheduler can use the same instance; no global OS/network settings.
const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal?.aborted){reject(new Error('Canceled'));return;}
 const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
 function abort(){clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(new Error('Canceled'));}
 signal?.addEventListener('abort',abort,{once:true});
});
export class SharedBandwidthLimiter {
 constructor(bytesPerSecond,{clock=()=>Date.now(),wait=sleep}={}){
  if(!Number.isFinite(bytesPerSecond)||bytesPerSecond<=0||bytesPerSecond>1e11)
   throw new Error('INVALID_SHARED_BANDWIDTH_RATE');
  this.rate=bytesPerSecond;this.clock=clock;this.wait=wait;this.next=this.clock();
  this.reservedBytes=0;
 }
 async consume(bytes,signal){
  if(!Number.isSafeInteger(bytes)||bytes<0||bytes>128*1024*1024)throw new Error('INVALID_RATE_LIMIT_REQUEST');
  if(signal?.aborted)throw new Error('Canceled');
  if(bytes===0)return;
  const start=Math.max(this.clock(),this.next);
  const finish=start+bytes*1000/this.rate;
  this.next=finish;
  this.reservedBytes+=bytes;
  await this.wait(Math.max(0,Math.ceil(finish-this.clock())),signal);
 }
}
