import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {buildCurlConfig,parseCurlFeatures,CurlTransferBackend} from '../lib/advanced-transport.mjs';
import {downloadFile} from '../lib/downloader.mjs';

const locate=spawnSync(process.platform==='win32'?'where.exe':'which',[process.platform==='win32'?'curl.exe':'curl'],{encoding:'utf8'});
const curlPath=locate.status===0?locate.stdout.trim().split(/\r?\n/)[0]:null;
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r));
const close=s=>new Promise(r=>s.close(r));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');

test('advanced transport config requires real HTTP3, explicit proxy and sanitized stdin framing',()=>{
 const cfg=buildCurlConfig('https://example.org/file',{mode:'http3',headers:{range:'bytes=0-99'}});
 assert.match(cfg,/^http3-only$/m);assert.match(cfg,/^proxy = ""$/m);
 assert.doesNotMatch(cfg,/insecure|location/);
 assert.throws(()=>buildCurlConfig('http://example.org/file',{mode:'http3'}),/DIRECT_HTTPS/);
 assert.throws(()=>buildCurlConfig('https://example.org/file',{headers:{x:'a\ninsecure'}}),/CONTROL_CHARACTER/);
 assert.throws(()=>new CurlTransferBackend({mode:'http3',curlPath:'curl'}),/ABSOLUTE_CURL_PATH/);
 assert.ok(parseCurlFeatures('curl x\nFeatures: HTTP3 NTLM SPNEGO').has('HTTP3'));
 const proxy=buildCurlConfig('https://example.org/file',{mode:'enterprise',proxy:'http://proxy.example:8080',auth:'negotiate',credentials:':'});
 assert.match(proxy,/proxy-negotiate/);assert.match(proxy,/proxytunnel/);
 assert.match(proxy,/proxy-user = ":"/);
});
test('enterprise proxy credentials require explicit user consent and an authorized proxy route',()=>{
 const base={mode:'enterprise',curlPath:path.resolve('curl.exe'),proxyUrl:'http://proxy.example:8080'};
 assert.throws(()=>new CurlTransferBackend({...base,proxyAuth:'ntlm'}),/CONSENT/);
 assert.throws(()=>new CurlTransferBackend({...base,useSystemProxy:true}),/SELECT_ONE/);
 assert.throws(()=>new CurlTransferBackend({mode:'enterprise',curlPath:base.curlPath,useSystemProxy:true,proxyAuth:'ntlm',username:'x',password:'y'}),/FIXED_AUTHENTICATED_PROXY/);
 const ntlm=buildCurlConfig('https://example.org/file',{mode:'enterprise',proxy:base.proxyUrl,auth:'ntlm',credentials:'user:pass'});
 assert.match(ntlm,/^proxy-ntlm$/m);assert.match(ntlm,/^proxy-user = "user:pass"$/m);
});
test('real curl CONNECT transport preserves ranges, hash and proxy routing', {skip:!curlPath,timeout:20000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-advanced-'));
 const data=Buffer.alloc(384*1024,0x61);
 let tunnels=0,requests=0;
 const target=http.createServer((req,res)=>{
  requests++;
  const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  const a=m?Number(m[1]):0,b=m?Number(m[2]):data.length-1;
  const headers={'content-length':b-a+1,'etag':'"advanced-test"','accept-ranges':'bytes'};
  if(m)headers['content-range']='bytes '+a+'-'+b+'/'+data.length;
  res.writeHead(m?206:200,headers);res.end(req.method==='HEAD'?undefined:data.subarray(a,b+1));
 });
 const sockets=new Set();
 const proxy=http.createServer((_req,res)=>{res.writeHead(400);res.end()});
 proxy.on('connect',(req,socket,head)=>{
  tunnels++;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  if(req.url!=='127.0.0.1:'+target.address().port){socket.destroy();return;}
  const upstream=net.connect(target.address().port,'127.0.0.1');
  sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));
  upstream.on('error',()=>socket.destroy());
  upstream.once('connect',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
   if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);
  });
 });
 await listen(target);await listen(proxy);
 try{
  const output=path.join(dir,'file.bin');
  const result=await downloadFile({url:'http://127.0.0.1:'+target.address().port+'/file',output,
   chunkBytes:65536,concurrency:3,expectedSha256:hash(data),advancedTransport:{
    mode:'enterprise',curlPath,proxyUrl:'http://127.0.0.1:'+proxy.address().port}});
  assert.equal(result.bytes,data.length);assert.equal(hash(await fs.readFile(output)),hash(data));
  assert.equal(tunnels,requests);assert.ok(tunnels>2);
 }finally{for(const s of sockets)s.destroy();target.closeAllConnections();await close(proxy);await close(target);await fs.rm(dir,{recursive:true,force:true});}
});
test('system PAC direct decision is denied unless explicitly allowed; curl cannot bypass a failed proxy', {skip:!curlPath,timeout:10000},async()=>{
 const backend=new CurlTransferBackend({mode:'enterprise',curlPath,useSystemProxy:true},{resolver:async()=>null});
 try{await assert.rejects(backend.request('https://example.org/file'),/DIRECT_NOT_AUTHORIZED/)}finally{backend.close()}
 const proxy=http.createServer();
 proxy.on('connect',(_req,s)=>s.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n'));
 await listen(proxy);
 const blocked=new CurlTransferBackend({mode:'enterprise',curlPath,proxyUrl:'http://127.0.0.1:'+proxy.address().port});
 try{await assert.rejects(blocked.request('http://127.0.0.1:9/file'),/PROXY_AUTH_REQUIRED|ADVANCED_TRANSFER_FAILED/)}finally{blocked.close();await close(proxy)}
});
test('HTTP3 unavailable is explicit, not disguised as HTTP1 or HTTP2', {skip:!curlPath},async()=>{
 const version=spawnSync(curlPath,['-q','--version'],{encoding:'utf8'}).stdout;
 const backend=new CurlTransferBackend({mode:'http3',curlPath});
 try{
  if(!parseCurlFeatures(version).has('HTTP3'))await assert.rejects(backend.capability(),/CURL_HTTP3_UNAVAILABLE/);
  else assert.ok((await backend.capability()).has('HTTP3'));
 }finally{backend.close()}
});
