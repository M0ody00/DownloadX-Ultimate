import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {buildCurlConfig,parseCurlFeatures,CurlTransferBackend,parsePacRoute,resolveWindowsProxy} from '../lib/advanced-transport.mjs';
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

test('real NTLM proxy challenge generates Type 3 authentication response without sending it to origin', {skip:!curlPath,timeout:15000},async()=>{
 const version=spawnSync(curlPath,['-q','--version'],{encoding:'utf8'}).stdout;
 if(!parseCurlFeatures(version).has('NTLM'))return; // capability gate separately checks unsupported builds
 // Synthetic challenge, not a production credential or domain. No password validation is claimed.
 const target=http.createServer((req,res)=>{
  assert.equal(req.headers['proxy-authorization'],undefined);
  res.end('ntlm-local');
 });
 const proxy=http.createServer();
 const sockets=new Set();
 let type1=0,type3=0,originRequests=0;
 target.on('request',()=>originRequests++);
 const challenge=Buffer.alloc(48);
 challenge.write('NTLMSSP\0',0,'ascii');challenge.writeUInt32LE(2,8);
 challenge.writeUInt32LE(0x00088205,20); // Unicode, NTLM, extended session security, request target.
 Buffer.from('0123456789abcdef','hex').copy(challenge,24);
 proxy.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>{})});
 proxy.on('connect',(req,socket,head)=>{
  const auth=req.headers['proxy-authorization']||'';
  let type=0;
  if(auth.startsWith('NTLM ')){
   const token=Buffer.from(auth.slice(5),'base64');
   if(token.length>=12&&token.subarray(0,8).toString('ascii')==='NTLMSSP\0')type=token.readUInt32LE(8);
  }
  if(type===1){
   type1++;
   // Reattach HTTP parser to the CONNECT socket using a small raw follow-up reader.
   socket.write('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: NTLM '+challenge.toString('base64')+'\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n');
   let pending=head.toString('latin1');
   const next=chunk=>{
    pending+=chunk.toString('latin1');
    if(!pending.includes('\r\n\r\n'))return;
    socket.off('data',next);
    const m=/^Proxy-Authorization:\s*NTLM\s+([A-Za-z0-9+/=]+)\r?$/im.exec(pending);
    if(!m){socket.destroy();return;}
    const token=Buffer.from(m[1],'base64');
    if(token.length<12||token.readUInt32LE(8)!==3){socket.destroy();return;}
    type3++;
    const upstream=net.connect(target.address().port,'127.0.0.1');
    sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));
    upstream.on('error',()=>socket.destroy());
    upstream.once('connect',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');socket.pipe(upstream);upstream.pipe(socket)});
   };
   socket.on('data',next);if(pending.includes('\r\n\r\n'))next(Buffer.alloc(0));return;
  }
  // Curl may send an unauthenticated CONNECT first. Reconnect for challenge.
  socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: NTLM\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
 });
 await listen(target);await listen(proxy);
 const backend=new CurlTransferBackend({mode:'enterprise',curlPath,proxyUrl:'http://127.0.0.1:'+proxy.address().port,
  proxyAuth:'ntlm',username:'DXTEST\\user',password:'fixture-only-password'},{timeoutMs:5000});
 try{
  const response=await backend.request('http://127.0.0.1:'+target.address().port+'/file');
  const chunks=[];for await(const b of response.stream)chunks.push(b);
  assert.equal(Buffer.concat(chunks).toString(),'ntlm-local');
  assert.ok(type1>0&&type3>0);assert.equal(originRequests,1);
 }finally{backend.close();for(const socket of sockets)socket.destroy();target.closeAllConnections();await close(proxy);await close(target)}
});

test('PAC route parser accepts only the first supported explicit proxy, not silent DIRECT fallback',()=>{
 assert.equal(parsePacRoute('PROXY proxy.example:8080; DIRECT'),'http://proxy.example:8080');
 assert.equal(parsePacRoute('HTTPS proxy.example:8443'),'https://proxy.example:8443');
 assert.equal(parsePacRoute('DIRECT'),null);
 assert.throws(()=>parsePacRoute('SOCKS5 proxy.example:1080; DIRECT'),/UNSUPPORTED_ROUTE/);
});
test('Windows WinHTTP evaluates real PAC JavaScript and denies unauthorized DIRECT routes',{skip:process.platform!=='win32'||!curlPath,timeout:120000},async()=>{
 let pacHits=0,proxyHits=0;
 const proxy=http.createServer();
 const sockets=new Set();
 proxy.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{})});
 proxy.on('connect',(req,socket)=>{
  proxyHits++;socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  socket.once('data',data=>{
   assert.match(data.toString(),/^GET \/proxy HTTP\/1\.1/);
   socket.end('HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nPAC');
  });
 });
 await listen(proxy);
 const pac=http.createServer((_req,res)=>{
  pacHits++;
  res.writeHead(200,{'content-type':'application/x-ns-proxy-autoconfig','cache-control':'no-store'});
  res.end('function FindProxyForURL(url, host) { if (host == "direct.example") return "DIRECT"; return "PROXY 127.0.0.1:'+proxy.address().port+'"; }');
 });
 await listen(pac);
 const pacUrl='http://127.0.0.1:'+pac.address().port+'/proxy.pac';
 const backend=new CurlTransferBackend({mode:'enterprise',curlPath,pacUrl},{timeoutMs:30000});
 try{
  assert.equal(await resolveWindowsProxy('http://direct.example/file',{pacUrl,timeoutMs:30000}),null);
  await assert.rejects(backend.request('http://direct.example/file'),/DIRECT_NOT_AUTHORIZED/);
  const response=await backend.request('http://proxy.example/proxy');
  const chunks=[];for await(const b of response.stream)chunks.push(b);
  assert.equal(Buffer.concat(chunks).toString(),'PAC');
  assert.ok(pacHits>=1);assert.equal(proxyHits,1);
 }finally{backend.close();for(const socket of sockets)socket.destroy();pac.closeAllConnections();await close(proxy);await close(pac)}
});
