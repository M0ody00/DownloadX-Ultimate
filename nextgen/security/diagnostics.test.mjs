import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {safeDiagnostic} from './diagnostics.mjs';
import {TransferTransport} from '../engine/lib/transport.mjs';

test('secrets, temporary URLs and local Windows usernames are masked',()=>{
 const text='Error for https://private.example.com/download?token=SUPERSECRET Authorization: Bearer SECRET_KEY C:\\Users\\AHMED\\Downloads\\file.zip';
 const cleaned=safeDiagnostic(text);
 assert.ok(cleaned.includes('[URL_REDACTED]'));
 assert.ok(cleaned.includes('C:\\Users\\[USER]\\'));
 for(const leak of ['SUPERSECRET','SECRET_KEY','AHMED'])assert.ok(!cleaned.includes(leak));
});
test('bounded logs are single line and reject invalid limits',()=>{
 assert.equal(safeDiagnostic('a\nb\rc'), 'a b c');
 assert.equal(safeDiagnostic('z'.repeat(1000),80).length,80);
 assert.throws(()=>safeDiagnostic('x',20000),/Invalid diagnostic/);
});
test('cross-origin redirect drops all sensitive extended header variants and referrer',async()=>{
 let seen={};
 const destination=http.createServer((req,res)=>{seen={...req.headers};res.end('OK');});
 await new Promise(resolve=>destination.listen(0,'127.0.0.1',resolve));
 const origin=http.createServer((req,res)=>{res.writeHead(302,{location:`http://127.0.0.1:${destination.address().port}/file`});res.end();});
 await new Promise(resolve=>origin.listen(0,'127.0.0.1',resolve));
 const transport=new TransferTransport();
 try{
  const result=await transport.request(`http://127.0.0.1:${origin.address().port}/start`,{headers:{
   authorization:'Bearer XYZZ',cookie:'sensitive=1','x-auth-token':'private',
   'x-session-token':'private','x-csrf-token':'secret','x-api-key':'private',
   referer:'https://secrets.example.com/?token=private','x-client-version':'test-v4'
  }});
  await new Promise(resolve=>{result.stream.resume();result.stream.on('end',resolve);});
  for(const h of ['authorization','cookie','x-auth-token','x-session-token','x-csrf-token','x-api-key','referer'])
    assert.equal(seen[h],undefined,`no ${h} on the redirected origin`);
  assert.equal(seen['x-client-version'],'test-v4');
 }finally{
  transport.close();await new Promise(resolve=>origin.close(resolve));await new Promise(resolve=>destination.close(resolve));
 }
});
