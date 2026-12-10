import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http2 from 'node:http2';
import { TransferTransport } from '../lib/transport.mjs';
import { downloadFile } from '../lib/downloader.mjs';

const available = spawnSync('openssl', ['version']).status === 0;
test('real TLS ALPN HTTP/2 range transfer with certificate validation', { skip: !available }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dx-h2-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'certificate.pem');
  const generated = spawnSync('openssl', ['req', '-x509', '-nodes', '-newkey', 'rsa:2048',
    '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName = IP:127.0.0.1'], { stdio: 'ignore' });
  assert.equal(generated.status, 0, 'Temporary local test certificate');
  const data = Buffer.alloc(128 * 1024, 0x5a);
  const tls = http2.createSecureServer({ key: await fs.readFile(key), cert: await fs.readFile(cert), allowHTTP1: false });
  tls.on('stream', (stream, headers) => {
    const range = headers.range;
    const m = /^bytes=(\d+)-(\d+)$/.exec(range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m ? Number(m[2]) : data.length - 1;
    const partial = !!m;
    stream.respond({ ':status': partial ? 206 : 200, 'etag': '"h2-test"',
      'content-length': partial ? end - start + 1 : data.length,
      ...(partial ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}) });
    stream.end(headers[':method'] === 'HEAD' ? undefined : data.subarray(start, end + 1));
  });
  await new Promise(resolve => tls.listen(0, '127.0.0.1', resolve));
  const transport = new TransferTransport({ tlsOptions: { ca: await fs.readFile(cert) }, timeoutMs: 5000 });
  try {
    const url = `https://127.0.0.1:${tls.address().port}/file`;
    const origin = new URL(url).origin;
    const sessions = await Promise.all(Array.from({length:8},()=>transport.getH2(origin)));
    assert.ok(sessions[0]);
    assert.ok(sessions.every(s=>s===sessions[0]),'Concurrent negotiations share one TLS session');
    const target = path.join(dir, 'final.bin');
    const result = await downloadFile({ url, output: target, concurrency: 3,
      chunkBytes: 32768, transport });
    assert.equal(result.protocol, 'HTTP/2');
    assert.deepEqual(await fs.readFile(target), data);
  } finally {
    transport.close();
    await new Promise(resolve => tls.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('HTTP/2 stalls time out both before headers and during body transfer', { timeout: 5000 }, async () => {
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    stream.on('error', () => {});
    if (headers[':path'] === '/body') {
      stream.respond({ ':status': 200 });
      stream.write('partial');
    }
    // Deliberately never finish these two requests.
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const session = http2.connect(origin);
  const transport = new TransferTransport({ timeoutMs: 100 });
  try {
    await assert.rejects(transport.oneHttp2(session, origin + '/headers', { method: 'GET', headers: {} }), { code: 'ETIMEDOUT' });
    const response = await transport.oneHttp2(session, origin + '/body', { method: 'GET', headers: {} });
    await assert.rejects(async () => {
      for await (const _ of response.stream) {}
    }, { code: 'ETIMEDOUT' });
  } finally {
    session.destroy();
    transport.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('HTTP/2 cancellation rejects the body while leaving sibling streams healthy', {timeout:5000}, async()=>{
 const server=http2.createServer();
 server.on('stream',(stream,headers)=>{
  stream.on('error',()=>{});
  stream.respond({':status':200});
  if(headers[':path']==='/cancel')stream.write('partial');
  else stream.end('healthy');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const session=http2.connect(origin);
 const transport=new TransferTransport({timeoutMs:1000});
 const controller=new AbortController();
 try{
  const response=await transport.oneHttp2(session,origin+'/cancel',{method:'GET',headers:{},signal:controller.signal});
  const reading=(async()=>{for await(const _ of response.stream){}})();
  controller.abort();
  await assert.rejects(reading,/Canceled/);
  const healthy=await transport.oneHttp2(session,origin+'/healthy',{method:'GET',headers:{}});
  const pieces=[];for await(const b of healthy.stream)pieces.push(b);
  assert.equal(Buffer.concat(pieces).toString(),'healthy');
 }finally{session.destroy();transport.close();await new Promise(resolve=>server.close(resolve));}
});
