import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {downloadFile} from '../lib/downloader.mjs';
const listen = server => new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const close = server => new Promise(ok=>server.close(ok));
test('concurrent downloads into same output cannot corrupt sidecars',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-lock-test-'));
 const payload=Buffer.alloc(256*1024,123);
 const server=http.createServer((req,res)=>{
  const range=/bytes=(\d+)-(\d+)/.exec(req.headers.range||'');
  const start=range?Number(range[1]):0,end=range?Number(range[2]):payload.length-1;
  res.writeHead(range?206:200,{'content-length':end-start+1,'etag':'"lock"',
   ...(range?{'content-range':`bytes ${start}-${end}/${payload.length}`}:{})});
  setTimeout(()=>res.end(req.method==='HEAD'?undefined:payload.subarray(start,end+1)),120);
 });
 await listen(server);
 try{
  const target=path.join(dir,'data.bin');const opts={url:`http://127.0.0.1:${server.address().port}/x`,output:target,concurrency:1,chunkBytes:32768};
  const first=downloadFile(opts);
  await new Promise(ok=>setTimeout(ok,200));
  await assert.rejects(downloadFile(opts),/DOWNLOAD_ALREADY_ACTIVE|OUTPUT_LOCK_BUSY_OR_UNKNOWN/);
  await first;
  assert.deepEqual(await fs.readFile(target),payload);
  await assert.rejects(fs.stat(target+'.dxnext.lock'),{code:'ENOENT'});
 }finally{await close(server);await fs.rm(dir,{recursive:true,force:true});}
});

test('recognized stale lock is recovered; unrelated or malformed lock is preserved',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-stale-'));
 const payload=Buffer.alloc(64*1024,24);
 const server=http.createServer((req,res)=>{
   const m=/bytes=(\d+)-(\d+)/.exec(req.headers.range||'');
   const start=m?Number(m[1]):0,end=m?Number(m[2]):payload.length-1;
   res.writeHead(m?206:200,{'content-length':end-start+1,'etag':'"lock"',
     ...(m?{'content-range':`bytes ${start}-${end}/${payload.length}`}:{})});
   res.end(req.method==='HEAD'?undefined:payload.subarray(start,end+1));
 });
 await listen(server);
 try{
  const output=path.join(dir,'data.bin');const lock=output+'.dxnext.lock';
  await fs.writeFile(lock,JSON.stringify({schema:1,pid:987654321,token:'00000000-0000-4000-8000-000000000000',at:Date.now()-86400000}));
  const opts={url:`http://127.0.0.1:${server.address().port}/data`,output};
  await downloadFile(opts);
  assert.deepEqual(await fs.readFile(output),payload);
  await assert.rejects(fs.stat(lock),{code:'ENOENT'});
  const other=path.join(dir,'other.bin');const otherLock=other+'.dxnext.lock';
  await fs.writeFile(otherLock,'personal data: do not remove');
  await assert.rejects(downloadFile({...opts,output:other}),/OUTPUT_LOCK_UNREADABLE/);
  assert.equal(await fs.readFile(otherLock,'utf8'),'personal data: do not remove');
 }finally{await close(server);await fs.rm(dir,{recursive:true,force:true});}
});
