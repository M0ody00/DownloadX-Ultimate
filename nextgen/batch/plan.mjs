import path from 'node:path';
import { downloadFile } from '../engine/lib/downloader.mjs';
import { SharedBandwidthLimiter } from '../engine/lib/bandwidth.mjs';
import { safeDiagnostic } from '../security/diagnostics.mjs';

const WIN_RESERVED=/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const invalid=/[<>:"/\\|?*\u0000-\u001f\u007f]/g;
const types={
  archives:/\.(?:zip|rar|7z|gz|tar|iso|bz2|xz)$/i,
  documents:/\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|epub)$/i,
  videos:/\.(?:mp4|mkv|avi|mov|webm|ts|m3u8|mpd)$/i,
  music:/\.(?:mp3|flac|wav|m4a|ogg|aac)$/i,
  images:/\.(?:png|jpe?g|webp|svg|gif|bmp|ico)$/i,
  programs:/\.(?:exe|msi|apk|deb|dmg)$/i,
};
export function category(name){
  return Object.entries(types).find(([,test])=>test.test(name))?.[0]??'other';
}
export function safeFilename(value){
  if(typeof value!=='string')throw new Error('INVALID_FILENAME');
  const trimmed=value.trim().replace(invalid,'_').replace(/[. ]+$/,'');
  const output=WIN_RESERVED.test(trimmed)?'_'+trimmed:trimmed;
  if(!output||output==='.'||output==='..'||output.length>160)throw new Error('INVALID_FILENAME');
  return output;
}
export function createBatchPlan(source,{root,concurrency=2,perDownloadConnections=4,maxJobs=500,globalSpeedLimitKBps=0}={}){
  if(!path.isAbsolute(root||''))throw new Error('ABSOLUTE_BATCH_ROOT_REQUIRED');
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>5)throw new Error('INVALID_BATCH_CONCURRENCY');
  if(!Number.isInteger(perDownloadConnections)||perDownloadConnections<1||perDownloadConnections>12)
    throw new Error('INVALID_CONNECTION_COUNT');
  if(!Array.isArray(source)||source.length>maxJobs)throw new Error('INVALID_BATCH_JOB_COUNT');
  if(!Number.isInteger(globalSpeedLimitKBps)||globalSpeedLimitKBps<0||globalSpeedLimitKBps>10_000_000)
    throw new Error('INVALID_GLOBAL_BANDWIDTH_LIMIT');
  const unique=new Set(),destinations=new Set(),jobs=[];
  for(let i=0;i<source.length;i++){
    const item=typeof source[i]==='string'?{url:source[i]}:source[i];
    if(!item||typeof item.url!=='string')throw new Error('INVALID_BATCH_ENTRY');
    let url;
    try{url=new URL(item.url);}catch{throw new Error('INVALID_BATCH_URL');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)
      throw new Error('UNSAFE_BATCH_URL');
    if(unique.has(url.href))continue;
    unique.add(url.href);
    const pathName=decodeURIComponent(url.pathname.split('/').at(-1)||'');
    const name=safeFilename(item.filename||pathName||`download-${i+1}.bin`);
    const group=category(name);
    const output=path.join(root,group,name);
    if(destinations.has(output.toLowerCase()))throw new Error('BATCH_OUTPUT_COLLISION: rename one of the source files');
    destinations.add(output.toLowerCase());
    const priority=item.priority??3;
    if(!Number.isInteger(priority)||priority<1||priority>5)throw new Error('INVALID_PRIORITY');
    jobs.push({id:i+1,url:url.href,output,category:group,priority,concurrency:perDownloadConnections});
  }
  return {version:1,concurrency,globalSpeedLimitKBps,jobs:jobs.sort((a,b)=>b.priority-a.priority||a.id-b.id)};
}
export async function runBatch(plan,{signal,onEvent=()=>{},downloader=downloadFile}={}){
  if(!plan||plan.version!==1||!Array.isArray(plan.jobs))throw new Error('INVALID_BATCH_PLAN');
  const rateLimiter=plan.globalSpeedLimitKBps>0?new SharedBandwidthLimiter(plan.globalSpeedLimitKBps*1024):null;
  let cursor=0;
  const results=[];
  const worker=async()=>{
    while(cursor<plan.jobs.length){
      if(signal?.aborted)break;
      const job=plan.jobs[cursor++];
      onEvent({id:job.id,state:'started'});
      try{
        const result=await downloader({url:job.url,output:job.output,concurrency:job.concurrency,signal,rateLimiter},
          state=>onEvent({id:job.id,...state}));
        results.push({id:job.id,state:'completed',bytes:result.bytes});
        onEvent({id:job.id,state:'completed'});
      }catch(e){
        results.push({id:job.id,state:signal?.aborted?'canceled':'failed',reason:safeDiagnostic(e,300)});
        onEvent({id:job.id,state:signal?.aborted?'canceled':'failed'});
      }
    }
  };
  await Promise.all(Array.from({length:plan.concurrency},()=>worker()));
  return {total:plan.jobs.length,completed:results.filter(x=>x.state==='completed').length,
    failed:results.filter(x=>x.state==='failed').length,canceled:results.filter(x=>x.state==='canceled').length,
    results:results.sort((a,b)=>a.id-b.id)};
}
