import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { inspectDownload } from '../lib/preflight.mjs';
const payload=Buffer.alloc(5*1024*1024,0x6a);
const server=http.createServer((req,res)=>{
 if(req.url==='/auth'){res.writeHead(403);res.end();return;}
 if(req.url==='/invalid'){res.writeHead(206,{'content-range':'bytes 1-1/20'});res.end('z');return;}
 const single=req.url==='/single';
 const range=req.headers.range&&!single;
 const start=range?0:0,end=range?0:payload.length-1;
 res.writeHead(range?206:200,{'etag':'"preflight"','content-length':end-start+1,
  ...(range?{'content-range':`bytes ${start}-${end}/${payload.length}`}:{})});
 res.end(req.method==='HEAD'?undefined:payload.subarray(start,end+1));
});
let root;
test.before(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));root=`http://127.0.0.1:${server.address().port}`;});
test.after(async()=>{await new Promise(r=>server.close(r));});
test('preflight detects resumable source and recommends parallel transfers',async()=>{
 const info=await inspectDownload(root+'/range');
 assert.equal(info.sizeBytes,payload.length);
 assert.equal(info.resumable,true);
 assert.equal(info.strongValidator,true);
 assert.equal(info.suggestedConnections,4);
});
test('preflight refuses to treat ignored Range as resumable',async()=>{
 const info=await inspectDownload(root+'/single');
 assert.equal(info.resumable,false);
 assert.equal(info.suggestedConnections,1);
});
test('preflight fails closed on invalid Range, auth and URL credential',async()=>{
 await assert.rejects(inspectDownload(root+'/invalid'),/INVALID_RANGE_PROBE/);
 await assert.rejects(inspectDownload(root+'/auth'),/AUTH_REQUIRED/);
 await assert.rejects(inspectDownload('https://user:pass@example.com/file'),/SAFE_HTTP_URL/);
});

test('preflight accepts empty representations, rejects compressed ranges and recognizes proxy auth', async()=>{
 const s=http.createServer((req,res)=>{
  if(req.url==='/proxy'){res.writeHead(407);res.end();return;}
  if(req.url==='/empty'){
   res.writeHead(req.headers.range?416:200,req.headers.range?{'content-range':'bytes */0'}:{'content-length':'0'});res.end();return;
  }
  if(req.url==='/compressed'&&req.headers.range){res.writeHead(206,{'content-range':'bytes 0-0/20','content-encoding':'gzip'});res.end('x');return;}
  res.writeHead(200,{'content-length':req.method==='HEAD'?'99':'2'});res.end(req.method==='HEAD'?undefined:'ok');
 });
 await new Promise(r=>s.listen(0,'127.0.0.1',r));
 const url=`http://127.0.0.1:${s.address().port}`;
 try{
  const empty=await inspectDownload(url+'/empty');assert.equal(empty.sizeBytes,0);assert.equal(empty.resumable,false);
  assert.equal((await inspectDownload(url+'/stale')).sizeBytes,2);
  await assert.rejects(inspectDownload(url+'/compressed'),/UNEXPECTED_CONTENT_ENCODING/);
  await assert.rejects(inspectDownload(url+'/proxy'),/PROXY_AUTH_REQUIRED/);
 }finally{await new Promise(r=>s.close(r));}
});
