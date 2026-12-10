// Dynamic request spans built from fixed, independently verified checkpoint blocks.
// The checkpoint schema stays unchanged; only request allocation adapts.
export class DynamicRangeQueue {
 constructor(done,{blockBytes,maxWorkers,maxSpanBlocks=8}){
  this.pending=done.map((v,i)=>v?-1:i).filter(i=>i>=0);
  this.blockBytes=blockBytes;this.maxWorkers=maxWorkers;this.maxSpanBlocks=Math.min(8,Math.max(1,maxSpanBlocks));
  this.samples=new Map();this.active=new Set();this.waiters=new Set();
 }
 claim(worker){
  if(!this.pending.length)return null;
  const rate=this.samples.get(worker)||0;
  // After the first measured block, batch at least three blocks when the queue permits.
  // Slow HDD checkpoint latency must not collapse dynamic mode into one-block requests.
  const target=rate?Math.max(3,Math.round(rate*0.8/this.blockBytes)):1;
  // Keep enough independent work available for the other workers.
  const budget=Math.max(1,Math.ceil(this.pending.length/this.maxWorkers));
  const count=Math.min(this.maxSpanBlocks,target,budget,this.pending.length);
  const indexes=[this.pending.shift()];
  while(indexes.length<count&&this.pending[0]===indexes.at(-1)+1)indexes.push(this.pending.shift());
  return indexes;
 }
 wake(){for(const fn of [...this.waiters])fn();}
 async next(worker,signal){
  for(;;){
   if(signal?.aborted)throw Error('Canceled');
   const blocks=this.claim(worker);
   if(blocks){this.active.add(worker);return blocks;}
   if(!this.active.size)return null;
   await new Promise((resolve,reject)=>{
    const finish=error=>{this.waiters.delete(wake);signal?.removeEventListener('abort',abort);error?reject(error):resolve();};
    const wake=()=>finish(),abort=()=>finish(Error('Canceled'));
    this.waiters.add(wake);if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
   });
  }
 }
 finish(worker){this.active.delete(worker);this.wake();}
 // Cooperative tail release is allowed only after the owner commits a complete block.
 // Do not reassign an active byte range while its original owner can still write it.
 releaseTail(worker,indexes,elapsedMs){
  if(!this.active.has(worker)||this.pending.length||!this.waiters.size||indexes.length<2||elapsedMs<100)return false;
  this.pending.push(...indexes);this.pending.sort((a,b)=>a-b);this.wake();return true;
 }
 record(worker,bytes,ms){
  if(!Number.isFinite(ms)||ms<=0||bytes<=0)return;
  const rate=bytes*1000/ms,previous=this.samples.get(worker);
  this.samples.set(worker,previous?previous*0.65+rate*0.35:rate);
 }
}
