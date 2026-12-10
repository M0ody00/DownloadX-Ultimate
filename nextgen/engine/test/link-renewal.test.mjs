import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { downloadFile } from '../lib/downloader.mjs';

const data=crypto.randomBytes(380_121);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
async function fixture({etag='"source-v1"',different=false,encoding=false}={}){
 const srv=http.createServer((req,res)=>{
  const raw=new URL(req.url,'http://localhost');
  const target=different&&raw.searchParams.get('token')==='new' ? Buffer.alloc(data.length,7) : data;
  const e=different&&raw.searchParams.get('token')==='new'?'"source-v2"':etag;
  const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  const start=range?Number(range[1]):0;
  const end=range?Number(range[2]):target.length-1;
  const heads={'accept-ranges':'bytes','content-length':end-start+1};
  if(e)heads.etag=e;
  if(range)heads['content-range']=`bytes ${start}-${end}/${target.length}`;
  if(encoding&&req.method!=='HEAD')heads['content-encoding']='gzip';
  res.writeHead(range?206:200,heads);
  res.end(req.method==='HEAD'?undefined:target.subarray(start,end+1));
 });
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));
 return {srv,port:srv.address().port};
}
async function stop(srv){await new Promise(ok=>srv.close(ok));}
async function firstPart(port,output){
 const url=`http://127.0.0.1:${port}/file?token=old`;
 const ac=new AbortController();
 await assert.rejects(downloadFile({url,output,signal:ac.signal,concurrency:1,chunkBytes:32768},e=>{
  if(e.state==='progress')ac.abort();
 }),/Canceled/);
 const checkpoint=JSON.parse(await fs.readFile(output+'.dxnext.json','utf8'));
 assert.ok(checkpoint.done.some(Boolean));
 assert.equal(checkpoint.sourceOrigin,`http://127.0.0.1:${port}`);
 return url;
}
test('signed URL renewal resumes same-origin same-size same-strong-ETag ranges only by explicit opt-in',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dxrenew-ok-'));
 const {srv,port}=await fixture();const output=path.join(tmp,'data.bin');
 try{
  await firstPart(port,output);
  const renewed=`http://127.0.0.1:${port}/file?token=new`;
  await assert.rejects(downloadFile({url:renewed,output,concurrency:2,chunkBytes:32768}),/LINK_RENEWAL_REQUIRES/);
  const result=await downloadFile({url:renewed,output,concurrency:2,chunkBytes:32768,allowVerifiedLinkRenewal:true});
  assert.equal(result.resumed,true);
  assert.equal(hash(await fs.readFile(output)),hash(data));
  await assert.rejects(fs.stat(output+'.dxnext.json'),{code:'ENOENT'});
 }finally{await stop(srv);await fs.rm(tmp,{recursive:true,force:true});}
});
test('renewed link refuses a changed ETag without modifying the checkpoint',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dxrenew-no-'));
 const {srv,port}=await fixture({different:true});const output=path.join(tmp,'data.bin');
 try{
  await firstPart(port,output);
  const before=await fs.readFile(output+'.dxnext.json','utf8');
  await assert.rejects(downloadFile({url:`http://127.0.0.1:${port}/file?token=new`,output,concurrency:1,chunkBytes:32768,allowVerifiedLinkRenewal:true}),/LINK_RENEWAL_REQUIRES/);
  assert.equal(await fs.readFile(output+'.dxnext.json','utf8'),before);
 }finally{await stop(srv);await fs.rm(tmp,{recursive:true,force:true});}
});
test('renewed link cannot cross to a different origin even if ETag and length match',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dxrenew-origin-'));
 const a=await fixture();const b=await fixture();const output=path.join(tmp,'data.bin');
 try{
  await firstPart(a.port,output);
  await assert.rejects(downloadFile({url:`http://127.0.0.1:${b.port}/file?token=new`,output,chunkBytes:32768,allowVerifiedLinkRenewal:true}),/LINK_RENEWAL_REQUIRES/);
 }finally{await stop(a.srv);await stop(b.srv);await fs.rm(tmp,{recursive:true,force:true});}
});
test('refuses unexpected compressed ranged replies instead of writing corrupt file',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dxencoding-'));
 const {srv,port}=await fixture({encoding:true});const output=path.join(tmp,'data.bin');
 try{
  await assert.rejects(downloadFile({url:`http://127.0.0.1:${port}/file`,output,chunkBytes:32768}),/UNEXPECTED_CONTENT_ENCODING/);
  await assert.rejects(fs.stat(output),{code:'ENOENT'});
 }finally{await stop(srv);await fs.rm(tmp,{recursive:true,force:true});}
});
test('disallows implicit link renewal enabling by nonboolean values',async()=>{
 await assert.rejects(downloadFile({url:'http://127.0.0.1/file',output:path.join(os.tmpdir(),'dxrenew-invalid'),allowVerifiedLinkRenewal:'yes'}),/allowVerifiedLinkRenewal/);
});

test('older v4 checkpoint without sourceOrigin can still resume the unchanged original URL',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dxrenew-legacy-'));
 const {srv,port}=await fixture();const output=path.join(tmp,'data.bin');
 try{
  const original=await firstPart(port,output);
  const mf=output+'.dxnext.json';const before=JSON.parse(await fs.readFile(mf,'utf8'));
  delete before.sourceOrigin;await fs.writeFile(mf,JSON.stringify(before));
  const result=await downloadFile({url:original,output,chunkBytes:32768,concurrency:2});
  assert.equal(result.resumed,true);assert.equal(hash(await fs.readFile(output)),hash(data));
 }finally{await stop(srv);await fs.rm(tmp,{recursive:true,force:true});}
});
