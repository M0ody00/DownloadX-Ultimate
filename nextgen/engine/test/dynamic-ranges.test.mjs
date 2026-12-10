import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {DynamicRangeQueue} from '../lib/dynamic-ranges.mjs';
import {downloadFile} from '../lib/downloader.mjs';
test('faster workers claim larger contiguous spans without reusing completed blocks',()=>{
 const q=new DynamicRangeQueue(Array(40).fill(false).map((v,i)=>i===10),{blockBytes:32768,maxWorkers:3});
 assert.deepEqual(q.claim(0),[0]);q.record(0,32768,5);
 assert.deepEqual(q.claim(0),[1,2,3,4,5,6,7,8]);assert.deepEqual(q.claim(1),[9]);assert.deepEqual(q.claim(1),[11]);
 const all=[];let a;while(a=q.claim(0))all.push(...a);assert.equal(new Set(all).size,all.length);assert.ok(!all.includes(10));
});
test('dynamic spans download actual bytes, checkpoint blocks independently, and resume after cancellation',async t=>{
 const block=32768,data=crypto.randomBytes(64*block),expected=crypto.createHash('sha256').update(data).digest('hex');
 let requests=[];const server=http.createServer((req,res)=>{
  const r=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');const a=r?Number(r[1]):0,b=r?Number(r[2]):data.length-1;
  const h={'content-length':b-a+1,'etag':'"dynamic-fixture"','accept-ranges':'bytes'};
  if(r){h['content-range']='bytes '+a+'-'+b+'/'+data.length;requests.push([a,b]);}
  res.writeHead(r?206:200,h);res.end(req.method==='HEAD'?undefined:data.subarray(a,b+1));
 });
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-dynamic-'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const out=path.join(dir,'test.bin'),options={url:'http://127.0.0.1:'+server.address().port+'/test',output:out,concurrency:2,chunkBytes:block,dynamicSegmentation:true,expectedSha256:expected};
 const c=new AbortController();let count=0;
 await assert.rejects(downloadFile({...options,signal:c.signal},e=>{if(e.state==='progress'&&++count===9)c.abort();}),/Canceled|abort/i);
 const checkpoint=JSON.parse(await fs.readFile(out+'.dxnext.json','utf8'));
 assert.ok(checkpoint.done.some(Boolean));assert.ok(!checkpoint.done.every(Boolean));
 assert.ok(checkpoint.done.every((v,i)=>!v||/^[a-f0-9]{64}$/.test(checkpoint.hashes[i])));
 requests=[];
 const result=await downloadFile(options);assert.equal(result.resumed,true);assert.equal(result.bytes,data.length);
 assert.deepEqual(await fs.readFile(out),data);assert.ok(requests.some(([a,b])=>b-a+1>block));
 for(const [a,b] of requests.filter(([a,b])=>a!==0||b!==0))for(let i=a/block;i<=Math.floor(b/block);i++)assert.equal(checkpoint.done[i],false);
});

test('idle worker receives a live slow range tail after the durable block boundary',async t=>{
 const block=32768,data=crypto.randomBytes(80*block),expected=crypto.createHash('sha256').update(data).digest('hex');
 let slow=false,slowStart=-1,slowEnd=-1,releaseSlow=null;const finished=new Set();
 const maybeRelease=()=>{if(releaseSlow&&finished.size===80-(slowEnd-slowStart+1)){const release=releaseSlow;releaseSlow=null;setTimeout(release,200);}};
 const server=http.createServer((req,res)=>{
  const r=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');const a=r?Number(r[1]):0,b=r?Number(r[2]):data.length-1;
  const h={'content-length':b-a+1,etag:'"tail-fixture"','accept-ranges':'bytes'};
  if(r)h['content-range']='bytes '+a+'-'+b+'/'+data.length;
  res.writeHead(r?206:200,h);
  if(req.method==='HEAD'){res.end();return;}
  if(r&&!slow&&b-a+1>=3*block){
   slow=true;slowStart=a/block;slowEnd=Math.floor(b/block);let pos=a,timer;
   res.flushHeaders();
   // Gate the first slow block on actual durable completion of all other work.
   // Windows disk sync latency must not determine whether the idle worker exists.
   const start=()=>{if(res.destroyed)return;timer=setInterval(()=>{if(res.destroyed){clearInterval(timer);return;}const end=Math.min(pos+block,b+1);res.write(data.subarray(pos,end));pos=end;if(pos>b){clearInterval(timer);res.end();}},180);};
   releaseSlow=start;maybeRelease();
   const guard=setTimeout(()=>{if(releaseSlow){releaseSlow=null;res.destroy(Error('SLOW_FIXTURE_WAIT_TIMEOUT'));}},20000);
   res.on('close',()=>{clearTimeout(guard);clearInterval(timer);});return;
  }
  res.end(data.subarray(a,b+1));
 });
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-tail-'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const out=path.join(dir,'test.bin'),events=[];
 await downloadFile({url:'http://127.0.0.1:'+server.address().port+'/test',output:out,concurrency:2,chunkBytes:block,dynamicSegmentation:true,expectedSha256:expected},e=>{events.push(e);if(e.state==='progress'&&(!slow||e.chunk<slowStart||e.chunk>slowEnd)){finished.add(e.chunk);maybeRelease();}});
 assert.equal(slow,true);assert.ok(events.some(e=>e.type==='tail-reassigned'&&e.blocks>=2));
 assert.deepEqual(await fs.readFile(out),data);
 const blocks=events.filter(e=>e.state==='progress').map(e=>e.chunk);assert.equal(blocks.length,80);assert.equal(new Set(blocks).size,80);
});
