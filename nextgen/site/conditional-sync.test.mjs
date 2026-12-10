import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mirrorWebsite} from './mirror.mjs';
import {snapshotAndCompare} from './snapshot-sync.mjs';
import {verifyMirror} from './verify-mirror.mjs';

const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const close=server=>new Promise(resolve=>server.close(resolve));
function createSite(){
 let binary=Buffer.from('CONTENT__A'.repeat(1000));
 let count=0,notModified=0,headers=[];
 const server=http.createServer((req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(404);res.end();return;}
  if(req.url==='/'){
   res.writeHead(200,{'content-type':'text/html'});
   res.end('<html><head><link href="/style.css" rel="stylesheet"></head><body><img src="/picture.png"></body></html>');return;
  }
  if(req.url==='/style.css'){
   res.writeHead(200,{'content-type':'text/css'});res.end('body{background: url("/picture.png")}');return;
  }
  if(req.url==='/picture.png'){
   count++;headers.push(req.headers);
   const etag='"'+binary.toString('utf8').slice(0,10)+'-'+binary.length+'"';
   if(req.headers['if-none-match']===etag){notModified++;res.writeHead(304,{etag});res.end();return;}
   res.writeHead(200,{'content-type':'image/png',etag});res.end(binary);return;
  }
  res.writeHead(404);res.end();
 });
 return {server,counts:()=>({count,notModified,headers}),change:()=>{binary=Buffer.from('CHANGED__B'.repeat(900))}};
}

test('conditional snapshot sync reuses byte-verified 304 assets and copies, not hardlinks',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-conditional-'));
 const site=createSite();await listen(site.server);
 try{
  const url=`http://127.0.0.1:${site.server.address().port}/`;
  const old=path.join(temp,'first'),second=path.join(temp,'second');
  const a=await mirrorWebsite({url,outputDirectory:old,politeDelayMs:0});
  assert.equal(a.assets.length,2);
  const b=await snapshotAndCompare({url,previousDirectory:old,outputDirectory:second,politeDelayMs:0});
  assert.equal(site.counts().notModified,1);
  assert.equal(b.delta.summary.unchanged,3);
  const next=JSON.parse(await fs.readFile(path.join(second,'mirror-report.json'),'utf8'));
  assert.equal(next.notModifiedAssets,1);
  assert.ok(next.reusedBytes>=1000);
  assert.equal((await verifyMirror(second)).ok,true);
  const originalName=a.assets.find(x=>x.url.endsWith('/picture.png')).name;
  assert.deepEqual(await fs.readFile(path.join(old,originalName)),await fs.readFile(path.join(second,originalName)));
  // The newly copied file and the old archive must not share the same inode.
  assert.notEqual((await fs.stat(path.join(old,originalName))).ino,(await fs.stat(path.join(second,originalName))).ino);
 }finally{await close(site.server);await fs.rm(temp,{recursive:true,force:true});}
});

test('conditional sync redownloads a changed binary asset, leaves the previous archive intact',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-revalidate-'));
 const site=createSite();await listen(site.server);
 try{
  const url=`http://127.0.0.1:${site.server.address().port}/`;
  const old=path.join(temp,'old'),newer=path.join(temp,'new');
  const a=await mirrorWebsite({url,outputDirectory:old,politeDelayMs:0});
  const oldAsset=a.assets.find(x=>x.url.endsWith('/picture.png'));
  const first=await fs.readFile(path.join(old,oldAsset.name));
  site.change();
  const result=await snapshotAndCompare({url,previousDirectory:old,outputDirectory:newer,politeDelayMs:0});
  assert.equal(result.delta.summary.changed,1);
  const next=JSON.parse(await fs.readFile(path.join(newer,'mirror-report.json'),'utf8'));
  assert.equal(next.notModifiedAssets,0);
  assert.notDeepEqual(await fs.readFile(path.join(newer,oldAsset.name)),first);
  assert.deepEqual(await fs.readFile(path.join(old,oldAsset.name)),first);
 }finally{await close(site.server);await fs.rm(temp,{recursive:true,force:true});}
});

test('untrusted prior snapshot aborts before creating new output or contacting site',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-invalid-snapshot-'));
 const site=createSite();await listen(site.server);
 try{
  const url=`http://127.0.0.1:${site.server.address().port}/`;
  const old=path.join(temp,'old'),newer=path.join(temp,'new');
  const a=await mirrorWebsite({url,outputDirectory:old,politeDelayMs:0});
  await fs.appendFile(path.join(old,a.assets[0].name),'corruption');
  const count=site.counts().count;
  await assert.rejects(snapshotAndCompare({url,previousDirectory:old,outputDirectory:newer,politeDelayMs:0}),/UNTRUSTED_SNAPSHOT/);
  await assert.rejects(fs.stat(newer),{code:'ENOENT'});
  assert.equal(site.counts().count,count);
 }finally{await close(site.server);await fs.rm(temp,{recursive:true,force:true});}
});

test('rejects cross-source reuse and existing destination without overwriting',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-crossreuse-'));
 const site=createSite();await listen(site.server);
 try{
  const url=`http://127.0.0.1:${site.server.address().port}/`;
  const old=path.join(temp,'old'),out=path.join(temp,'out');
  await mirrorWebsite({url,outputDirectory:old,politeDelayMs:0});
  await assert.rejects(mirrorWebsite({url:url+'other',outputDirectory:out,previousDirectory:old,politeDelayMs:0}),/PREVIOUS_MIRROR_ROOT_MISMATCH/);
  await assert.rejects(fs.stat(out),{code:'ENOENT'});
  await assert.rejects(mirrorWebsite({url,outputDirectory:old,previousDirectory:old,politeDelayMs:0}),/CANNOT_REUSE_OUTPUT_DIRECTORY/);
 }finally{await close(site.server);await fs.rm(temp,{recursive:true,force:true});}
});
