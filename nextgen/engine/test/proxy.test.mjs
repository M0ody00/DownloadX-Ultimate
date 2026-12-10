import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { TransferTransport } from '../lib/transport.mjs';
import { downloadFile } from '../lib/downloader.mjs';
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', done));
const close = server => new Promise(done => server.close(done));
const consume = async stream => { let text = ''; for await (const chunk of stream) text += chunk.toString('utf8'); return text; };

test('HTTP forward proxy uses absolute URI, host header and auth, never silent direct fallback', async () => {
  let seen = [];
  const target = http.createServer((req, res) => {seen.push({where:'direct'}); res.end('direct');});
  const proxy = http.createServer((req, res) => {
    seen.push({where:'proxy', url:req.url, auth:req.headers['proxy-authorization'], host:req.headers.host});
    res.writeHead(200,{ 'content-length': 7 });res.end('proxied');
  });
  await listen(target);await listen(proxy);
  const url = `http://127.0.0.1:${target.address().port}/data?q=7`;
  const transport = new TransferTransport({ allowHttp2: true,
    proxy: { url: `http://127.0.0.1:${proxy.address().port}`, username:'u',password:'p' } });
  try{
    const response = await transport.request(url);
    assert.equal(await consume(response.stream),'proxied');
    assert.equal(seen.length,1);
    assert.equal(seen[0].url,url);
    assert.equal(seen[0].host,new URL(url).host);
    assert.equal(seen[0].auth,'Basic dTpw');
  }finally{transport.close();await close(proxy);await close(target);}
});

test('configured proxy error never falls back to direct download',async()=>{
  const target = http.createServer((_req,res)=>res.end('secret-data'));
  const proxy = http.createServer((_req,res)=>{res.writeHead(407);res.end();});
  await listen(target);await listen(proxy);
  const transport=new TransferTransport({proxy:{url:`http://127.0.0.1:${proxy.address().port}`}});
  try{
    const reply=await transport.request(`http://127.0.0.1:${target.address().port}/secret`);
    assert.equal(reply.status,407);reply.stream.resume();
  }finally{transport.close();await close(proxy);await close(target);}
});

test('proxy exact-host bypass requests directly',async()=>{
  const target=http.createServer((_req,res)=>res.end('direct'));
  const proxy=http.createServer((_req,res)=>{res.writeHead(502);res.end();});
  await listen(target);await listen(proxy);
  const transport=new TransferTransport({proxy:{url:`http://127.0.0.1:${proxy.address().port}`,bypassHosts:['127.0.0.1']}});
  try{
    const reply=await transport.request(`http://127.0.0.1:${target.address().port}/test`);
    assert.equal(await consume(reply.stream),'direct');
  }finally{transport.close();await close(proxy);await close(target);}
});

test('HTTPS CONNECT proxy carries validated TLS without direct connection or leaking auth upstream',{skip:spawnSync('openssl',['version']).status!==0},async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-proxy-'));
  const cert=path.join(dir,'cert.pem'),key=path.join(dir,'key.pem');
  const g=spawnSync('openssl',['req','-x509','-nodes','-newkey','rsa:2048','-keyout',key,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName = IP:127.0.0.1'],{stdio:'ignore'});
  assert.equal(g.status,0);
  const origin=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
    assert.equal(req.headers['proxy-authorization'],undefined);
    res.writeHead(200,{'content-length':6});res.end('secure');
  });
  const connects=[];
  const proxy=http.createServer((_req,res)=>{res.writeHead(400);res.end()});
  proxy.on('connect',(req, client,head)=>{
    connects.push({path:req.url,auth:req.headers['proxy-authorization']});
    const upstream=net.connect(origin.address().port,'127.0.0.1');
    upstream.once('connect',()=>{
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)upstream.write(head);
      client.pipe(upstream);upstream.pipe(client);
    });
    upstream.once('error',()=>client.destroy());client.once('error',()=>upstream.destroy());
  });
  await listen(origin);await listen(proxy);
  const transport=new TransferTransport({tlsOptions:{ca:await fs.readFile(cert)},proxy:{url:`http://127.0.0.1:${proxy.address().port}`,username:'test',password:'safe'}});
  try{
    const reply=await transport.request(`https://127.0.0.1:${origin.address().port}/protected`);
    assert.equal(reply.status,200);assert.equal(await consume(reply.stream),'secure');
    assert.equal(connects.length,1);
    assert.equal(connects[0].auth,`Basic ${Buffer.from('test:safe').toString('base64')}`);
  }finally{transport.close();await close(proxy);await close(origin);await fs.rm(dir,{recursive:true,force:true});}
});

test('refuses inline proxy passwords and unsupported proxy schemes',()=>{
 assert.throws(()=>new TransferTransport({proxy:{url:'http://u:p@localhost:8877'}}),/credentials/);
 assert.throws(()=>new TransferTransport({proxy:{url:'socks4://localhost:1080'}}),/Only HTTP and SOCKS5/);
});

test('HTTPS CONNECT 407 is a terminal authentication failure, never direct fallback', {timeout:5000}, async()=>{
  const proxy=http.createServer();
  let attempts=0;
  proxy.on('connect',(_req,socket)=>{
    attempts++;
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');
  });
  await listen(proxy);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-proxy-auth-'));
  try{
    await assert.rejects(downloadFile({url:'https://127.0.0.1:9/file',output:path.join(dir,'file.bin'),
      retries:3,timeoutMs:500,proxy:{url:`http://127.0.0.1:${proxy.address().port}`}}), /PROXY_AUTH_REQUIRED/);
    assert.equal(attempts,1);
  }finally{await close(proxy);await fs.rm(dir,{recursive:true,force:true});}
});

test('stalled CONNECT tunnel TLS handshake is bounded', {timeout:5000}, async()=>{
  const proxy=http.createServer();
  const sockets=new Set();
  proxy.on('connect',(_req,socket)=>{
    sockets.add(socket);socket.once('close',()=>sockets.delete(socket));
    socket.on('error',()=>{});socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  });
  await listen(proxy);
  const transport=new TransferTransport({timeoutMs:100,proxy:{url:`http://127.0.0.1:${proxy.address().port}`}});
  try{
    await assert.rejects(transport.request('https://127.0.0.1:9/file'),{code:'ETIMEDOUT'});
  }finally{transport.close();for(const socket of sockets)socket.destroy();await close(proxy);}
});
