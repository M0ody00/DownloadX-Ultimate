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
