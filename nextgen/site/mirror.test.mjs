import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {mirrorWebsite} from './mirror.mjs';
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r));const close=s=>new Promise(r=>s.close(r));
function website(){const paths=[];
 const server=http.createServer((req,res)=>{
  paths.push(req.url);
  if(req.url==='/robots.txt'){res.setHeader('content-type','text/plain');res.end('User-agent: *\nDisallow: /private');return;}
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<html><head><link href="/style.css" rel="stylesheet"></head><body><img src="/image.png"><a href="/second">Second</a><a href="/private">Private</a><script>alert("unsafe")</script></body></html>');return;}
  if(req.url==='/second'){res.setHeader('content-type','text/html');res.end('<html><body>Allowed <a href="/">Home</a></body></html>');return;}
  if(req.url==='/style.css'){res.setHeader('content-type','text/css');res.end('body{color:black}');return;}
  if(req.url==='/image.png'){res.setHeader('content-type','image/png');res.end(Buffer.from([137,80,78,71,0,0]));return;}
  if(req.url==='/private'){res.setHeader('content-type','text/html');res.end('SECRET');return;}
  res.writeHead(404);res.end();
 });return {server,paths};}

test('real bounded offline mirror saves same-origin pages/assets, rewrites links and honors robots',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dxsite-'));
 const {server,paths}=website();await listen(server);
 try{
  const root=`http://127.0.0.1:${server.address().port}/`;
  const out=path.join(temp,'offline');
  const result=await mirrorWebsite({url:root,outputDirectory:out,maxPages:4,maxAssets:4,politeDelayMs:0});
  assert.equal(result.pages.length,2);assert.equal(result.assets.length,2);
  assert.ok(!paths.includes('/private'));
  assert.ok((await fs.readFile(path.join(out,'index.html'),'utf8')).includes('pages/'));
  const homepage=await fs.readFile(path.join(out,result.pages.find(x=>x.url===root).name),'utf8');
  assert.match(homepage,/assets\//);assert.match(homepage,/\.html/);assert.doesNotMatch(homepage,/<script/);
  await assert.rejects(mirrorWebsite({url:root,outputDirectory:out,politeDelayMs:0}),/EEXIST/);
 }finally{await close(server);await fs.rm(temp,{recursive:true,force:true});}
});

test('redirect outside origin is rejected and never fetched',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dxredirectsite-'));
 const {server,paths}=website();await listen(server);
 let outside=0;const external=http.createServer((_req,res)=>{outside++;res.end('sensitive')});await listen(external);
 server.removeAllListeners('request');server.on('request',(req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(404);res.end();return;}
  res.writeHead(302,{location:`http://127.0.0.1:${external.address().port}/secret`});res.end();
 });
 try{
  const out=path.join(temp,'outside');
  const result=await mirrorWebsite({url:`http://127.0.0.1:${server.address().port}/`,outputDirectory:out,politeDelayMs:0});
  assert.equal(result.pages.length,0);assert.equal(outside,0);
 }finally{await close(server);await close(external);await fs.rm(temp,{recursive:true,force:true});}
});
