// Dynamic request spans built from fixed, independently verified checkpoint blocks.
// The checkpoint schema stays unchanged; only request allocation adapts.
export class DynamicRangeQueue {
 constructor(done,{blockBytes,maxWorkers,maxSpanBlocks=8}){
  this.pending=done.map((v,i)=>v?-1:i).filter(i=>i>=0);
  this.blockBytes=blockBytes;this.maxWorkers=maxWorkers;this.maxSpanBlocks=Math.min(8,Math.max(1,maxSpanBlocks));
  this.samples=new Map();
 }
 claim(worker){
  if(!this.pending.length)return null;
  const rate=this.samples.get(worker)||0;
  const target=rate?Math.max(1,Math.round(rate*0.8/this.blockBytes)):1;
  // Keep enough independent work available for the other workers.
  const budget=Math.max(1,Math.ceil(this.pending.length/this.maxWorkers));
  const count=Math.min(this.maxSpanBlocks,target,budget,this.pending.length);
  const indexes=[this.pending.shift()];
  while(indexes.length<count&&this.pending[0]===indexes.at(-1)+1)indexes.push(this.pending.shift());
  return indexes;
 }
 record(worker,bytes,ms){
  if(!Number.isFinite(ms)||ms<=0||bytes<=0)return;
  const rate=bytes*1000/ms,previous=this.samples.get(worker);
  this.samples.set(worker,previous?previous*0.65+rate*0.35:rate);
 }
}
