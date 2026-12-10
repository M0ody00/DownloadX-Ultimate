// Windows-only, explicit opt-in, paired local benchmark using installed IDM.
// Never changes IDM configuration, opens a user profile, starts its queue, or deletes files.
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {downloadFile} from '../engine/lib/downloader.mjs';
import {median} from './measure.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function hash(file){const h=crypto.createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');}
export function pairedResult(rows,bytes,sha){
 if(!Number.isSafeInteger(bytes)||bytes<=0||!/^[a-f0-9]{64}$/.test(sha)||!Array.isArray(rows)||rows.length<10||rows.length%2)throw Error('INSUFFICIENT_PAIRED_EVIDENCE');
 for(let i=0;i<rows.length;i+=2){
  const a=rows[i],b=rows[i+1],expected=(i/2)%2===0?['IDM','DownloadX']:['DownloadX','IDM'];
  if(a.app!==expected[0]||b.app!==expected[1]||a.round!==i/2+1||b.round!==a.round)throw Error('INVALID_PAIRED_ORDER');
 }
 for(const r of rows)if(!Number.isFinite(r.seconds)||r.seconds<=0||r.bytes!==bytes||r.sha256!==sha||r.verified!==true)throw Error('UNVERIFIED_MEASUREMENT');
 const speed=r=>(bytes/1048576)/r.seconds;
 const idm=median(rows.filter(r=>r.app==='IDM').map(speed)),dx=median(rows.filter(r=>r.app==='DownloadX').map(speed));
 return {scope:'controlled loopback HTTP/1.1; not Internet or universal performance',rounds:rows.length/2,idmMedianMiBps:idm,downloadxMedianMiBps:dx,ratio:dx/idm,downloadxFaster:dx>idm};
}
export async function runIdmBenchmark({root,idmExe,rounds=5,bytes=16*1048576,run=false}){
 if(process.platform!=='win32'||!run)throw Error('WINDOWS_EXPLICIT_RUN_REQUIRED');
 if(!Number.isInteger(rounds)||rounds<5||rounds>10||!Number.isSafeInteger(bytes)||bytes<1048576||bytes>64*1048576)throw Error('FIXTURE_LIMIT');
 root=await fs.realpath(root);
 if(!(await fs.stat(path.join(root,'portable.flag'))).isFile())throw Error('CANONICAL_ROOT_REQUIRED');
 if(!path.isAbsolute(idmExe)||path.basename(idmExe).toLowerCase()!=='idman.exe'||!(await fs.stat(idmExe)).isFile())throw Error('INSTALLED_IDM_PATH_REQUIRED');
 const parent=path.join(root,'State','Benchmarks');
 await fs.mkdir(parent,{recursive:true});
 if((await fs.realpath(parent)).toLowerCase()!==parent.toLowerCase())throw Error('UNSAFE_BENCHMARK_DIRECTORY');
 const dir=await fs.mkdtemp(path.join(parent,'paired-'));
 const data=crypto.randomBytes(bytes),sha=crypto.createHash('sha256').update(data).digest('hex'),rows=[];
 const server=http.createServer((req,res)=>{
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  const a=range?Number(range[1]):0,b=range&&range[2]?Number(range[2]):bytes-1;
  if(a<0||b<a||b>=bytes){res.writeHead(416,{'content-range':'bytes */'+bytes});res.end();return;}
  const h={'content-type':'application/octet-stream','content-length':b-a+1,'accept-ranges':'bytes',etag:'"'+sha+'"','cache-control':'no-store'};
  if(range)h['content-range']='bytes '+a+'-'+b+'/'+bytes;
  res.writeHead(range?206:200,h);
  res.end(req.method==='HEAD'?undefined:data.subarray(a,b+1));
 });
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  for(let round=1;round<=rounds;round++){
   for(const app of round%2?['IDM','DownloadX']:['DownloadX','IDM']){
    const name=app+'-'+round+'.bin',out=path.join(dir,name),url='http://127.0.0.1:'+server.address().port+'/'+name;
    const start=process.hrtime.bigint();
    if(app==='IDM'){
     await new Promise((resolve,reject)=>{const child=spawn(idmExe,['/d',url,'/p',dir,'/f',name,'/n'],{shell:false,windowsHide:true,stdio:'ignore'});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});
     let ready=false;
     for(let i=0;i<2400;i++){try{if((await fs.stat(out)).size===bytes&&await hash(out)===sha){ready=true;break;}}catch{}await sleep(50);}
     if(!ready)throw Error('IDM_FIXTURE_TIMEOUT');
    }else await downloadFile({url,output:out,concurrency:4,adaptiveConcurrency:true,expectedSha256:sha});
    const seconds=Number(process.hrtime.bigint()-start)/1e9;
    if((await fs.stat(out)).size!==bytes||await hash(out)!==sha)throw Error('BENCHMARK_HASH_MISMATCH');
    rows.push({app,round,bytes,sha256:sha,verified:true,seconds});
    await fs.writeFile(path.join(dir,'measurements.json'),JSON.stringify({bytes,sha,rows},null,2));
   }
  }
  const result=pairedResult(rows,bytes,sha);
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(result,null,2));return {directory:dir,...result};
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=Object.fromEntries(process.argv.slice(2).filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)]}));
 runIdmBenchmark({root:args['--root'],idmExe:args['--idm-exe'],run:process.argv.includes('--run')}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
