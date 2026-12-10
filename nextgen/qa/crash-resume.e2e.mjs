// Isolated 32 MiB forced-process-termination and persistent checkpoint test.
// No user file paths or outside websites are used. Requires Node.js >=22.
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
const worker=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../engine/stdio-worker.mjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function execute(request,{stopOnFirstChunk=false}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[worker],{stdio:['pipe','pipe','pipe']});
  const seen=[];let stopped=false;let stderr='';
  const r=readline.createInterface({input:child.stdout});
  r.on('line',line=>{
   try{
    const event=JSON.parse(line);seen.push(event);
    if(stopOnFirstChunk&&!stopped&&event.state==='progress'){
     stopped=true;child.kill('SIGKILL');
    }
   }catch{}
  });
  child.stderr.setEncoding('utf8');child.stderr.on('data',value=>stderr+=value.slice(0,500));
  child.once('error',reject);
  child.once('close',(code,signal)=>{r.close();resolve({code,signal,seen,stderr});});
  child.stdin.write(JSON.stringify(request));child.stdin.end();
 });
}
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-powerloss-v6-'));
 const bytes=crypto.randomBytes(32*1024*1024);const expected=crypto.createHash('sha256').update(bytes).digest('hex');
 let requests=0;
 const server=http.createServer(async(req,res)=>{
  requests++;
  const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  const begin=range?Number(range[1]):0,end=range?Number(range[2]):bytes.length-1;
  const headers={'etag':'"dx-v6-stable"','content-length':end-begin+1,'accept-ranges':'bytes'};
  if(range)headers['content-range']=`bytes ${begin}-${end}/${bytes.length}`;
  res.writeHead(range?206:200,headers);
  if(req.method==='HEAD'){res.end();return;}
  for(let i=begin;i<=end&&!res.destroyed;i+=128*1024){
   if(!res.write(bytes.subarray(i,Math.min(end+1,i+128*1024))))
    await new Promise(r=>res.once('drain',r));
   await wait(1);
  }
  res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const out=path.join(temp,'powerloss.bin');
 const req={schema:1,action:'download',url:`http://127.0.0.1:${server.address().port}/powerloss`,output:out,
  concurrency:2,chunkBytes:1024*1024,retries:1,expectedSha256:expected};
 try{
  const killed=await execute(req,{stopOnFirstChunk:true});
  if(killed.signal!=='SIGKILL'||!killed.seen.some(x=>x.state==='progress'))
   throw new Error('PROCESS_KILL_WAS_NOT_VERIFIED');
  const manifest=JSON.parse(await fs.readFile(out+'.dxnext.json','utf8'));
  const completedChunks=manifest.done.filter(Boolean).length;
  if(completedChunks<1||completedChunks>=32)throw new Error('CRASH_CHECKPOINT_NOT_PARTIAL');
  // v5 lock recovery refuses locks younger than 5 seconds; respect its safety window.
  await wait(5200);
  const resumed=await execute(req);
  if(resumed.code!==0||!resumed.seen.some(x=>x.state==='success'))
   throw new Error('PROCESS_RESUME_FAILED '+JSON.stringify(resumed.seen.at(-1)));
  if(!(await fs.readFile(out)).equals(bytes))throw new Error('SHA256_CORRUPTION_AFTER_KILL');
  try{await fs.stat(out+'.dxnext.json');throw new Error('CHECKPOINT_NOT_CLEANED')}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const result={passed:true,bytes:bytes.length,completedBeforeKill:completedChunks,
   completedAfterResume:32,downloadRequests:requests,sha256Verified:true,
   os:process.platform,scope:'isolated local process-crash simulation; not Windows power-loss certification'};
  console.log('NEXTGEN_PROCESS_CRASH_RECOVERY_PASS',JSON.stringify(result));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true});}
}
main().catch(e=>{console.error('NEXTGEN_PROCESS_CRASH_RECOVERY_FAILED',e.stack);process.exitCode=1});
