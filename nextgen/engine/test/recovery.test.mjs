import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {downloadFile} from '../lib/downloader.mjs';
const hash = x=>crypto.createHash('sha256').update(x).digest('hex');
const fixture = crypto.randomBytes(512*1024+991);
const listen = s=>new Promise(ok=>s.listen(0,'127.0.0.1',ok));
const close=s=>new Promise(ok=>s.close(ok));
function rangeHandler({weak=false}={}) {
 let requests=0;
 const server=http.createServer((req,res)=>{
   requests++;
   const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
   const start=m?Number(m[1]):0,end=m?Number(m[2]):fixture.length-1;
   const headers={'etag':weak?'W/"weak"':'"stable"','accept-ranges':'bytes',
     'content-length':end-start+1};
   if(m)headers['content-range']=`bytes ${start}-${end}/${fixture.length}`;
   res.writeHead(m?206:200,headers);
   res.end(req.method==='HEAD'?undefined:fixture.subarray(start,end+1));
 });
 return {server,requests:()=>requests};
}

test('damaged completed chunk is detected and redownloaded on resume',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-corruption-'));
 const {server,requests}=rangeHandler();await listen(server);
 const target=path.join(temp,'file.bin');
 const base={url:`http://127.0.0.1:${server.address().port}/file`,output:target,chunkBytes:32768,concurrency:1};
 const ctrl=new AbortController();let progressed=false;
 try{
  await assert.rejects(downloadFile({...base,signal:ctrl.signal},e=>{
    if(e.state==='progress'&&!progressed){progressed=true;ctrl.abort();}
  }),/Canceled/);
  const checkpoint=JSON.parse(await fs.readFile(target+'.dxnext.json','utf8'));
  assert.equal(checkpoint.schema,2);
  assert.ok(checkpoint.hashes.some(x=>typeof x==='string'&&x.length===64));
  const file=await fs.open(target+'.dxnext.partial','r+');
  try{await file.write(Buffer.from([0,1,2,3,4,5]),0,6,0);}finally{await file.close();}
  const before=requests();
  const result=await downloadFile(base);
  assert.equal(result.resumed,true);
  assert.ok(requests()-before>checkpoint.done.filter(x=>!x).length,'corrupt completed piece should be downloaded again');
  assert.equal(hash(await fs.readFile(target)),hash(fixture));
 }finally{await close(server);await fs.rm(temp,{recursive:true,force:true});}
});

test('weak ETags are rejected as resume validators unless full expected SHA is supplied',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-weak-'));
 const {server}=rangeHandler({weak:true});await listen(server);
 const target=path.join(temp,'file.bin');
 const base={url:`http://127.0.0.1:${server.address().port}/file`,output:target,chunkBytes:32768,concurrency:1};
 const ctrl=new AbortController();let progressed=false;
 try{
  await assert.rejects(downloadFile({...base,signal:ctrl.signal},e=>{
    if(e.state==='progress'&&!progressed){progressed=true;ctrl.abort();}
  }),/Canceled/);
  const before=await fs.stat(target+'.dxnext.partial');
  await assert.rejects(downloadFile(base),/UNVERIFIED_RESUME/);
  const after=await fs.stat(target+'.dxnext.partial');
  assert.equal(after.size,before.size);
  const out=await downloadFile({...base,expectedSha256:hash(fixture)});
  assert.equal(hash(await fs.readFile(out.output)),hash(fixture));
 }finally{await close(server);await fs.rm(temp,{recursive:true,force:true});}
});

test('single stream resumes by safe restart on truncated first response', async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-single-retry-'));
 let fullGets=0;
 const server=http.createServer((req,res)=>{
   if(req.headers.range){res.writeHead(200,{'content-length':fixture.length,'etag':'"single"'});res.end(fixture);return;}
   if(req.method==='HEAD'){res.writeHead(200,{'content-length':fixture.length,'etag':'"single"'});res.end();return;}
   fullGets++;
   if(fullGets===1){
     res.writeHead(200,{'content-length':fixture.length,'etag':'"single"'});
     res.write(fixture.subarray(0,32768));
     setImmediate(()=>res.destroy());return;
   }
   res.writeHead(200,{'content-length':fixture.length,'etag':'"single"'});res.end(fixture);
 });
 await listen(server);
 try{
   const output=path.join(temp,'single.bin');
   await downloadFile({url:`http://127.0.0.1:${server.address().port}/file`,output,retries:2});
   assert.equal(fullGets,2);
   assert.equal(hash(await fs.readFile(output)),hash(fixture));
 }finally{await close(server);await fs.rm(temp,{recursive:true,force:true});}
});

test('expected SHA must be valid 64 character hex',async()=>{
 await assert.rejects(downloadFile({url:'https://example.com/file',output:path.join(os.tmpdir(),'foo'),expectedSha256:'abcd'}),/expectedSha256/);
});

test('empty HTTP file with 416 range probe is downloaded and hash verified', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-empty-'));
 const server=http.createServer((req,res)=>{
  if(req.headers.range){res.writeHead(416,{'content-range':'bytes */0'});res.end();return;}
  res.writeHead(200,{'content-length':'0','etag':'"empty"'});res.end();
 });
 await listen(server);
 try{
  const target=path.join(dir,'empty.bin');
  const result=await downloadFile({url:`http://127.0.0.1:${server.address().port}/empty`,
    output:target,expectedSha256:hash(Buffer.alloc(0))});
  assert.equal(result.bytes,0);
  assert.equal((await fs.stat(target)).size,0);
 }finally{await close(server);await fs.rm(dir,{recursive:true,force:true});}
});

test('pause cancels a long Retry-After during initial capability probe', {timeout:5000}, async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-retry-cancel-'));
 const controller=new AbortController();
 let timer;
 const server=http.createServer((req,res)=>{
  if(req.method==='HEAD'){res.writeHead(200,{'content-length':'100'});res.end();return;}
  res.writeHead(503,{'retry-after':'30'});res.end();
  timer=setTimeout(()=>controller.abort(),100);
 });
 await listen(server);
 try{
  const target=path.join(dir,'paused.bin');
  await assert.rejects(downloadFile({url:`http://127.0.0.1:${server.address().port}/file`,
    output:target,signal:controller.signal}),/Canceled/);
  await assert.rejects(fs.stat(target),{code:'ENOENT'});
 }finally{clearTimeout(timer);controller.abort();await close(server);await fs.rm(dir,{recursive:true,force:true});}
});

test('single-stream range probe GET length takes precedence over stale HEAD size', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-head-size-'));
 const data=Buffer.from('correct');
 const server=http.createServer((req,res)=>{
  if(req.method==='HEAD'){res.writeHead(200,{'content-length':'999'});res.end();return;}
  res.writeHead(200,{'content-length':String(data.length)});res.end(data);
 });
 await listen(server);
 try{
  const target=path.join(dir,'file.bin');
  const result=await downloadFile({url:`http://127.0.0.1:${server.address().port}/file`,
    output:target,expectedSha256:hash(data)});
  assert.equal(result.bytes,data.length);
 }finally{await close(server);await fs.rm(dir,{recursive:true,force:true});}
});
