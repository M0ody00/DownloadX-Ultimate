import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {mirrorWebsite} from './mirror.mjs';
import {verifyMirror,sha256} from './verify-mirror.mjs';
async function makeMirror(){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-siteverify-'));
 const srv=http.createServer((req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(404);res.end();return;}
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<html><head><link rel="stylesheet" href="/main.css"></head><body><img src="/photo.png"></body></html>');return;}
  if(req.url==='/main.css'){res.setHeader('content-type','text/css');res.end('body{background:url("/photo.png")}');return;}
  if(req.url==='/photo.png'){res.setHeader('content-type','image/png');res.end('IMAGE-BYTES');return;}
  res.writeHead(404);res.end();
 });
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));
 const out=path.join(tmp,'archive');
 try {await mirrorWebsite({url:`http://127.0.0.1:${srv.address().port}/`,outputDirectory:out,politeDelayMs:0});}
 finally {await new Promise(ok=>srv.close(ok));}
 return {tmp,out};
}
async function clean(tmp){await fs.rm(tmp,{recursive:true,force:true});}
test('mirror auditor verifies saved pages, CSS assets and landing page',async()=>{
 const {tmp,out}=await makeMirror();
 try{
  const result=await verifyMirror(out);
  assert.equal(result.ok,true);assert.ok(result.verified>=4);
  assert.equal(result.reported,result.verified);
  assert.match(result.reportSha256,/^[0-9a-f]{64}$/);
  assert.equal((await verifyMirror(out,{expectedReportSha256:result.reportSha256})).ok,true);
 }finally{await clean(tmp);}
});
test('mirror auditor identifies modified CSS or image without changing file',async()=>{
 const {tmp,out}=await makeMirror();
 try{
  const report=JSON.parse(await fs.readFile(path.join(out,'mirror-report.json'),'utf8'));
  const item=report.assets.find(x=>x.url.endsWith('.css'));
  await fs.appendFile(path.join(out,item.name),'/* tampered */');
  const r=await verifyMirror(out);assert.equal(r.ok,false);
  assert.ok(r.failures.some(x=>x.file===item.name&&x.error==='SHA256_MISMATCH'));
 }finally{await clean(tmp);}
});
test('mirror auditor rejects report manipulation when external report digest provided',async()=>{
 const {tmp,out}=await makeMirror();
 try{
  const original=await fs.readFile(path.join(out,'mirror-report.json'));
  await fs.writeFile(path.join(out,'mirror-report.json'),original.toString()+'\n');
  await assert.rejects(verifyMirror(out,{expectedReportSha256:sha256(original)}),/MIRROR_REPORT_CHANGED/);
 }finally{await clean(tmp);}
});
test('mirror auditor rejects traversal paths in untrusted report',async()=>{
 const {tmp,out}=await makeMirror();
 try{
  const p=path.join(out,'mirror-report.json'),r=JSON.parse(await fs.readFile(p,'utf8'));
  r.pages[0].name='../outside.bin';await fs.writeFile(p,JSON.stringify(r));
  const check=await verifyMirror(out);assert.equal(check.ok,false);
  assert.match(check.failures[0].error,/MIRROR_PATH_INVALID/);
 }finally{await clean(tmp);}
});
test('mirror auditor refuses symbolic links even when expected content matches',async t=>{
 const {tmp,out}=await makeMirror();
 try{
  const r=JSON.parse(await fs.readFile(path.join(out,'mirror-report.json'),'utf8'));
  const file=path.join(out,r.pages[0].name),back=path.join(tmp,'outside.html');
  await fs.copyFile(file,back);await fs.unlink(file);
  try{await fs.symlink(back,file);}catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOSYS'].includes(error.code)){
    t.skip('Windows account cannot create test symbolic links; auditor remains unchanged');return;
   }throw error;
  }
  const result=await verifyMirror(out);assert.equal(result.ok,false);
  assert.ok(result.failures.some(x=>x.error==='MIRROR_SYMLINK_REFUSED'));
 }finally{await clean(tmp);}
});
