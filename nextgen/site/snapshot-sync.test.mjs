import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mirrorWebsite } from './mirror.mjs';
import {diffSnapshots,snapshotAndCompare,compareReports} from './snapshot-sync.mjs';
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const close=server=>new Promise(resolve=>server.close(resolve));
function site(){
 let changed=false,extra=false;
 const server=http.createServer((req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(404);res.end();return;}
  if(req.url==='/img.png'){res.setHeader('content-type','image/png');res.end(Buffer.from([1,2,3]));return;}
  res.setHeader('content-type','text/html');res.end(`<html><head></head><body>${changed?'V2':'V1'}<img src="/img.png"/>${extra?'<a href="/new.html">More</a>':''}</body></html>`);
 });
 return {server,change:()=>changed=true,add:()=>extra=true};
}
test('two read-only verified snapshots report additions and changes without URLs',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dx-snapshot-v6-'));const s=site();await listen(s.server);
 const url=`http://127.0.0.1:${s.server.address().port}/`;
 try{
  await mirrorWebsite({url,outputDirectory:path.join(root,'old'),politeDelayMs:0});
  s.change();s.add();
  const result=await snapshotAndCompare({url,previousDirectory:path.join(root,'old'),
   outputDirectory:path.join(root,'fresh'),politeDelayMs:0});
  assert.equal(result.delta.summary.added,1);
  assert.equal(result.delta.summary.changed,1);
  assert.equal(result.delta.summary.unchanged,1);
  assert.equal(result.delta.summary.removed,0);
  assert.doesNotMatch(JSON.stringify(result.delta),/127\.0\.0\.1|http:/);
  assert.equal((await diffSnapshots(path.join(root,'old'),path.join(root,'fresh'))).summary.changed,1);
  assert.ok((await fs.readFile(path.join(root,'old','index.html'),'utf8')).includes('Open saved'));
 }finally{await close(s.server);await fs.rm(root,{recursive:true,force:true});}
});
test('refuses altering the old archive, mismatched roots and untrusted snapshot content',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dx-snapshot-safe-'));const s=site();await listen(s.server);
 const url=`http://127.0.0.1:${s.server.address().port}/`;
 const out=path.join(root,'old');
 try{
  await mirrorWebsite({url,outputDirectory:out,politeDelayMs:0});
  await assert.rejects(snapshotAndCompare({url,previousDirectory:out,outputDirectory:out}),/CANNOT_WRITE_OVER/);
  await assert.rejects(snapshotAndCompare({url:url+'other',previousDirectory:out,outputDirectory:path.join(root,'new')}),/SNAPSHOT_START_URL_CHANGED/);
  const report=JSON.parse(await fs.readFile(path.join(out,'mirror-report.json'),'utf8'));
  await fs.appendFile(path.join(out,report.pages[0].name),'modified');
  await assert.rejects(snapshotAndCompare({url,previousDirectory:out,outputDirectory:path.join(root,'new')}),/UNTRUSTED_SNAPSHOT/);
  await assert.rejects(fs.stat(path.join(root,'new')),{code:'ENOENT'});
 }finally{await close(s.server);await fs.rm(root,{recursive:true,force:true});}
});
test('snapshot delta records removed files without exposing secret query strings',()=>{
 const a={root:'https://example.org/x',pages:[{url:'https://example.org/?secret=abc',name:'pages/a.html',sha256:'a'.repeat(64)}],assets:[]};
 const b={root:a.root,pages:[],assets:[]};
 const diff=compareReports(a,b);
 assert.equal(diff.summary.removed,1);
 assert.doesNotMatch(JSON.stringify(diff),/secret|example\.org/);
 assert.throws(()=>compareReports(a,{...b,root:'https://evil.example.net'}),/SNAPSHOT_ORIGIN/);
});
