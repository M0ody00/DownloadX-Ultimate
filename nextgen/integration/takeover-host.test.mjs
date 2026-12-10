import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const source=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function frame(data){const body=Buffer.from(JSON.stringify(data));const header=Buffer.alloc(4);header.writeUInt32LE(body.length);return Buffer.concat([header,body]);}
function harness(child){
 let buffer=Buffer.alloc(0),queue=[],waiting=[];
 child.stdout.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=4){const n=buffer.readUInt32LE(0);assert.ok(n<=65536);if(buffer.length<n+4)break;const m=JSON.parse(buffer.subarray(4,n+4));buffer=buffer.subarray(n+4);if(waiting.length)waiting.shift()(m);else queue.push(m);}});
 child.stderr.resume();
 const next=()=>queue.length?Promise.resolve(queue.shift()):new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('NATIVE_FRAME_TIMEOUT')),12000);waiting.push(m=>{clearTimeout(timer);resolve(m)});});
 return {send:m=>child.stdin.write(frame(m)),next,async until(state){for(let i=0;i<100;i++){const m=await next();if(m.state===state)return m;if(m.state==='error')throw Error('NATIVE_ERROR_'+m.code);}throw Error('NATIVE_STATE_MISSING');}};
}
test('real framed native takeover host downloads exact attachment, rejects changed source and preserves existing files',{timeout:45000},async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dx-takeover-')));
 const staged=path.join(temp,'Source','NextGen');
 await fs.mkdir(path.join(staged,'integration'),{recursive:true});
 await fs.cp(path.join(source,'engine'),path.join(staged,'engine'),{recursive:true});
 await fs.copyFile(path.join(source,'integration','takeover-host.mjs'),path.join(staged,'integration','takeover-host.mjs'));
 await fs.writeFile(path.join(temp,'portable.flag'),'');
 const bytes=crypto.randomBytes(384*1024),etag='"fixture-v1"';
 const server=http.createServer((req,res)=>{
  const tag=req.url==='/changed'?'"fixture-v2"':etag;
  const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  const a=match?Number(match[1]):0,b=match?Number(match[2]):bytes.length-1;
  const headers={'etag':tag,'content-type':'application/zip','content-length':b-a+1,'content-disposition':'attachment; filename="archive.zip"','accept-ranges':'bytes'};
  if(match)headers['content-range']='bytes '+a+'-'+b+'/'+bytes.length;
  res.writeHead(match?206:200,headers);res.end(req.method==='HEAD'?undefined:bytes.subarray(a,b+1));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const children=[];
 // Stage the launcher once. Windows locks running executable images, and concurrent
 // native hosts intentionally share the same installed executable and runtime config.
 let exe=null;
 if(process.env.DX_TAKEOVER_LAUNCHER){
  const folder=path.join(temp,'Tools','TakeoverHost');await fs.mkdir(folder,{recursive:true});
  exe=path.join(folder,'DownloadX.TakeoverHost.exe');
  await fs.copyFile(process.env.DX_TAKEOVER_LAUNCHER,exe);
  await fs.writeFile(path.join(folder,'node-runtime.json'),JSON.stringify({node:process.execPath}));
 }
 const launch=async()=>{
  const child=exe?spawn(exe,[],{stdio:['pipe','pipe','pipe']}):spawn(process.execPath,[path.join(staged,'integration','takeover-host.mjs')],{stdio:['pipe','pipe','pipe']});
  children.push(child);return harness(child);
 };
 const base='http://127.0.0.1:'+server.address().port;
 const token=crypto.randomUUID();
 const msg={schema:1,action:'prepare',token,url:base+'/file',filename:'archive.zip',bytes:bytes.length,etag,mime:'application/zip'};
 try{
  const probe=await launch(),nonce=crypto.randomUUID();probe.send({schema:1,action:'health',token:nonce});const health=await probe.until('health');assert.equal(health.token,nonce);assert.equal(health.ok,true);assert.equal(health.protocol,1);assert.ok(health.nodeMajor>=22);
  const h=await launch();h.send(msg);const ready=await h.until('ready');assert.equal(ready.bytes,bytes.length);
  assert.equal(await fs.stat(path.join(temp,'Downloads')).then(()=>true,()=>false),false,'no output before browser pause/start');
  h.send({schema:1,action:'start',token});const result=await h.until('complete');
  assert.equal(result.verified,true);assert.equal(result.bytes,bytes.length);
  assert.deepEqual(await fs.readFile(result.filename),bytes);assert.equal(result.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));
  const receipt=JSON.parse(await fs.readFile(path.join(temp,'State','TakeoverReceipts',token+'.json'),'utf8'));
  assert.equal(receipt.sha256,result.sha256);assert.equal(receipt.url,undefined);
  if(process.platform==='win32')assert.match(await fs.readFile(result.filename+':Zone.Identifier','utf8'),/ZoneId=3/);
  const rejected=await launch();rejected.send({...msg,token:crypto.randomUUID(),url:base+'/changed'});
  const refusal=await rejected.next();assert.equal(refusal.state,'error');assert.equal(refusal.code,'SOURCE_CHANGED_TAKEOVER_IDENTITY');
  assert.deepEqual(await fs.readFile(result.filename),bytes);
 }finally{
  for(const child of children){child.stdin.end();if(child.exitCode===null)await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve()},1500);child.once('close',()=>{clearTimeout(timer);resolve()})});}
  server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
});
