import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { cssDependencies, rewriteCss } from './css-assets.mjs';
import { mirrorWebsite } from './mirror.mjs';

test('CSS parser finds only safe, same-origin resource references', () => {
 const css='@import "nested.css"; .a{background:url(../bg.png)} .b{src:url(data:image/png;base64,x)} .c{src:url(https://external.org/a.png)}';
 assert.deepEqual(cssDependencies(css,'https://example.org/css/main.css'),[
  'https://example.org/bg.png','https://example.org/css/nested.css'].sort((a,b)=>0));
});
test('CSS rewrites only resources saved by the mirror',()=>{
 const css='.a{background:url("../bg.png")} .b{background:url("https://other.net/a.png")}';
 const saved=new Map([['https://example.org/bg.png','assets/hash.png']]);
 const output=rewriteCss(css,'https://example.org/css/main.css','assets/style.css',saved);
 assert.match(output,/url\("hash.png"\)/);
 assert.match(output,/https:\/\/other\.net/);
});
test('offline site mirror resolves nested CSS images/fonts and never requests external origin',async()=>{
 const visits=[];
 const server=http.createServer((req,res)=>{
  visits.push(req.url);
  const host='http://127.0.0.1:'+server.address().port;
  const map={
   '/robots.txt':['text/plain','User-agent: *\nDisallow: /private\n'],
   '/':['text/html','<html><head><link href="/theme/main.css" rel="stylesheet"></head><body>OK</body></html>'],
   '/theme/main.css':['text/css',`@import "nested.css";body{background:url("../img/bg.png")}span{background:url("http://127.0.0.2:1234/blocked.png")}`],
   '/theme/nested.css':['text/css','.x{src:url("../fonts/font.woff2")}'],
   '/img/bg.png':['image/png',Buffer.from([137,80,78,71])],
   '/fonts/font.woff2':['font/woff2',Buffer.from('woff2')]
  };
  const found=map[req.url];if(!found){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',found[0]);res.end(found[1]);
 });
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-css-'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const root=`http://127.0.0.1:${server.address().port}/`;
  const report=await mirrorWebsite({url:root,outputDirectory:path.join(dir,'archive'),maxPages:2,maxAssets:8,politeDelayMs:0});
  assert.equal(report.pages.length,1);
  assert.equal(report.assets.length,4);
  assert.deepEqual(visits.sort(),['/robots.txt','/','/theme/main.css','/theme/nested.css','/img/bg.png','/fonts/font.woff2'].sort());
  const style=await fs.readFile(path.join(dir,'archive',report.assets.find(a=>a.url.endsWith('/main.css')).name),'utf8');
  assert.ok(!style.includes('url("../img/bg.png")'));
  assert.ok(style.includes('127.0.0.2:1234/blocked.png'),'external URLs remain literal but CSP forbids loading them');
  const nested=await fs.readFile(path.join(dir,'archive',report.assets.find(a=>a.url.endsWith('/nested.css')).name),'utf8');
  assert.ok(!nested.includes('../fonts/font.woff2'));
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
