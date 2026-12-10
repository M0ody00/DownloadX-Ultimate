import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { downloadFile } from '../lib/downloader.mjs';
import { TransferTransport } from '../lib/transport.mjs';

const content=crypto.randomBytes(50000);
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r));
const close=s=>new Promise(r=>s.close(r));
function proxyServer(auth=null){
 const seen=[];
 const proxy=net.createServer(client=>{
  let data=Buffer.alloc(0),state='method',target=null;
  client.on('error',()=>{});
  client.on('data',function onData(chunk){
   data=Buffer.concat([data,chunk]);
   while(true){
    if(state==='method'){
     if(data.length<2)return;
     const n=data[1];if(data.length<2+n)return;
     const methods=data.subarray(2,2+n);data=data.subarray(2+n);
     const chosen=auth?2:0;
     client.write(Buffer.from([5,methods.includes(chosen)?chosen:255]));
     if(!methods.includes(chosen)){client.end();return;}
     state=auth?'auth':'connect';continue;
    }
    if(state==='auth'){
     if(data.length<2)return;
     const n=data[1];if(data.length<3+n)return;
     const m=data[2+n];if(data.length<3+n+m)return;
     const user=data.subarray(2,2+n).toString(),pass=data.subarray(3+n,3+n+m).toString();
     data=data.subarray(3+n+m);
     const good=user===auth.username&&pass===auth.password;
     client.write(Buffer.from([1,good?0:1]));
     if(!good){client.end();return;}
     state='connect';continue;
    }
    if(state==='connect'){
     if(data.length<4)return;
     let host,bytes;
     if(data[3]===1){if(data.length<10)return;host=Array.from(data.subarray(4,8)).join('.');bytes=10;}
     else if(data[3]===3){if(data.length<5)return;const n=data[4];if(data.length<7+n)return;host=data.subarray(5,5+n).toString();bytes=7+n;}
     else{client.destroy();return;}
     const port=data.readUInt16BE(bytes-2),remaining=data.subarray(bytes);
     seen.push({host,port});client.removeListener('data',onData);
     target=net.connect(port,host,()=>{
       client.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));
       if(remaining.length)target.write(remaining);
       client.pipe(target);target.pipe(client);
     });
     target.on('error',()=>client.destroy());client.on('close',()=>target.destroy());
     return;
    }
   }
  });
 });
 return {proxy,seen};
}
test('SOCKS5 no-auth remote DNS transports a real HTTP download',async()=>{
 const target=http.createServer((req,res)=>{res.writeHead(200,{'content-length':content.length});res.end(req.method==='HEAD'?undefined:content);});
 const {proxy,seen}=proxyServer();await listen(target);await listen(proxy);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-socks5-'));
 try{
  const targetFile=path.join(dir,'download.bin');
  const origin=`http://localhost:${target.address().port}/file`;
  await downloadFile({url:origin,output:targetFile,proxy:{url:`socks5://127.0.0.1:${proxy.address().port}`},allowHttp2:false});
  assert.deepEqual(await fs.readFile(targetFile),content);
  assert.ok(seen.some(s=>s.host==='localhost'));
 }finally{await close(proxy);await close(target);await fs.rm(dir,{recursive:true,force:true});}
});
test('SOCKS5 username/password authentication works; incorrect credentials fail closed',async()=>{
 const target=http.createServer((req,res)=>{res.writeHead(200,{'content-length':3});res.end('hey');});
 const {proxy,seen}=proxyServer({username:'user',password:'secret'});await listen(target);await listen(proxy);
 const transport=new TransferTransport({allowHttp2:false,proxy:{url:`socks5://127.0.0.1:${proxy.address().port}`,username:'user',password:'secret'},timeoutMs:3000});
 const failed=new TransferTransport({allowHttp2:false,proxy:{url:`socks5://127.0.0.1:${proxy.address().port}`,username:'user',password:'wrong'},timeoutMs:3000});
 try{
  const reply=await transport.request(`http://127.0.0.1:${target.address().port}/file`);
  const chunks=[];for await(const piece of reply.stream)chunks.push(piece);
  assert.equal(Buffer.concat(chunks).toString(),'hey');
  assert.ok(seen.length>0);
  await assert.rejects(failed.request(`http://127.0.0.1:${target.address().port}/file`),/SOCKS5_AUTH_REFUSED/);
 }finally{transport.close();failed.close();await close(proxy);await close(target);}
});
test('SOCKS5 can tunnel HTTPS while still verifying target certificate', {skip:spawnSync('openssl',['version']).status!==0},async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'dx-socks-tls-'));
 const key=path.join(folder,'key.pem'),crt=path.join(folder,'cert.pem');
 const generated=spawnSync('openssl',['req','-x509','-nodes','-newkey','rsa:2048','-keyout',key,'-out',crt,'-days','1',
  '-subj','/CN=localhost','-addext','subjectAltName = DNS:localhost'],{stdio:'ignore'});
 assert.equal(generated.status,0);
 const target=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(crt)},(req,res)=>{res.end('tls-good');});
 const {proxy}=proxyServer();await listen(target);await listen(proxy);
 const transport=new TransferTransport({allowHttp2:false,proxy:{url:`socks5://127.0.0.1:${proxy.address().port}`},tlsOptions:{ca:await fs.readFile(crt)},timeoutMs:3000});
 const untrusted=new TransferTransport({allowHttp2:false,proxy:{url:`socks5://127.0.0.1:${proxy.address().port}`},timeoutMs:3000});
 try{
  const reply=await transport.request(`https://localhost:${target.address().port}/tls`);
  let data='';for await(const piece of reply.stream)data+=piece;
  assert.equal(data,'tls-good');
  await assert.rejects(untrusted.request(`https://localhost:${target.address().port}/tls`),/certificate|self-signed/i);
 }finally{transport.close();untrusted.close();await close(proxy);await close(target);await fs.rm(folder,{recursive:true,force:true});}
});
