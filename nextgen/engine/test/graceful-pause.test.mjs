import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
const worker=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../stdio-worker.mjs');
const content=crypto.randomBytes(4*1024*1024);
const close=server=>new Promise(resolve=>server.close(resolve));
function launch(request,{pauseOnProgress=false}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[worker],{stdio:['pipe','pipe','pipe']});
  let events=[],paused=false;const lines=readline.createInterface({input:child.stdout});
  lines.on('line',line=>{
   try{const e=JSON.parse(line);events.push(e);
    if(pauseOnProgress&&!paused&&e.state==='progress'){
     paused=true;
     child.stdin.write(JSON.stringify({schema:1,action:'cancel'})+'\n');
     child.stdin.end();
    }
   }catch{}
  });
  child.once('error',reject);
  child.once('close',(code,signal)=>{lines.close();resolve({code,signal,events});});
  child.stdin.write(JSON.stringify(request)+'\n');
  if(!pauseOnProgress)child.stdin.end();
 });
}
test('graceful UI-style Pause preserves checkpoints and immediately releases lock',async()=>{
 const server=http.createServer(async(req,res)=>{
  const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range??'');
  const begin=match?Number(match[1]):0;const end=match?Number(match[2]):content.length-1;
  const headers={'etag':'"dx-graceful"','content-length':end-begin+1};
  if(match)headers['content-range']=`bytes ${begin}-${end}/${content.length}`;
  res.writeHead(match?206:200,headers);
  if(req.method==='HEAD'){res.end();return;}
  for(let pos=begin;pos<=end&&!res.destroyed;pos+=16384){
   if(!res.write(content.subarray(pos,Math.min(pos+16384,end+1))))
    await new Promise(ok=>res.once('drain',ok));
   await new Promise(ok=>setTimeout(ok,2));
  }
  res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dx-v6-pause-'));
 const output=path.join(temp,'pause.bin');
 const request={schema:1,action:'download',url:`http://127.0.0.1:${server.address().port}/bin`,
  output,chunkBytes:128*1024,concurrency:1};
 try{
  const first=await launch(request,{pauseOnProgress:true});
  assert.equal(first.code,130);
  assert.equal(first.signal,null);
  assert.ok(first.events.some(x=>x.state==='progress'));
  assert.ok(first.events.some(x=>x.state==='canceled'));
  const manifest=JSON.parse(await fs.readFile(output+'.dxnext.json','utf8'));
  assert.ok(manifest.done.includes(true));assert.ok(manifest.done.includes(false));
  await assert.rejects(fs.stat(output+'.dxnext.lock'),{code:'ENOENT'});
  const resumed=await launch(request);
  assert.equal(resumed.code,0);
  assert.ok(resumed.events.some(x=>x.state==='started'&&x.resumed===true));
  assert.deepEqual(await fs.readFile(output),content);
 }finally{server.closeAllConnections();await close(server);await fs.rm(temp,{recursive:true,force:true});}
});
