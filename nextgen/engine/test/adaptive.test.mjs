import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { AdaptiveTransferGate, TransferSpeedEstimator, autoChunkBytes, retryAfterMs } from '../lib/adaptive.mjs';
import { downloadFile } from '../lib/downloader.mjs';

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

test('Retry-After numeric and HTTP dates have a bounded interpretation', () => {
  assert.equal(retryAfterMs('2'), 2000);
  assert.equal(retryAfterMs('99999'), 30000);
  assert.equal(retryAfterMs('Thu, 10 Dec 2026 12:00:03 GMT', Date.parse('2026-12-10T12:00:00Z')), 3000);
  assert.equal(retryAfterMs('garbage'), null);
  assert.equal(retryAfterMs(null), null);
});

test('auto chunk selector adapts piece size to content and worker count', () => {
  assert.ok(autoChunkBytes(80_000, 4) >= 16 * 1024);
  assert.ok(autoChunkBytes(60 * 1024 * 1024 * 1024, 8) >= autoChunkBytes(1 * 1024 * 1024, 8));
  assert.ok(autoChunkBytes(100 * 1024 * 1024, 6) <= 32 * 1024 * 1024);
  assert.throws(() => autoChunkBytes(100000, 999), /Workers/);
});

test('AIMD gate increases after sustained success and reduces upon server backpressure', async () => {
  let now = 1000;
  const changes = [];
  const gate = new AdaptiveTransferGate(6, { clock: () => now, onChange: event => changes.push(event) });
  assert.equal(gate.limit, 4);
  for (let i = 0; i < 8; i++) gate.success();
  assert.equal(gate.limit, 5);
  gate.throttle(2000, { status: 429 });
  assert.equal(gate.limit, 2);
  assert.equal(gate.cooldownUntil, 3000);
  assert.equal(changes.at(-1).status, 429);
  now += 2500;
  for (let i = 0; i < 4; i++) gate.success();
  assert.equal(gate.limit, 3);
  await gate.acquire();
  assert.equal(gate.active, 1);
  gate.release();
  assert.equal(gate.active, 0);
});

test('gate aborts while waiting instead of hanging', async () => {
  const gate = new AdaptiveTransferGate(1);
  await gate.acquire();
  const abort = new AbortController();
  const pending = gate.acquire(abort.signal);
  abort.abort();
  await assert.rejects(pending, /Canceled/);
  gate.release();
});

test('moving-average speed estimator smoothes rapid network changes', () => {
  let now = 0;
  const estimator = new TransferSpeedEstimator({ clock: () => now, alpha: 0.5 });
  assert.equal(estimator.record(0), 0);
  now = 1000;
  assert.equal(estimator.record(4096), 4096);
  now = 2000;
  assert.equal(estimator.record(4096), 2048);
  now = 3000;
  assert.equal(estimator.record(8192), 3072);
});

test('adaptive ranged downloader honors a temporary 429 throttle then completes intact', async t => {
  const data = crypto.randomBytes(450_000);
  let first429 = true;
  const server = http.createServer((req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if (m && !(m[1] === '0' && m[2] === '0') && first429) {
      first429 = false;
      res.writeHead(429, { 'retry-after': '0' }); res.end(); return;
    }
    const start = m ? Number(m[1]) : 0;
    const end = m ? Number(m[2]) : data.length - 1;
    const headers = { 'etag': '"adaptive-epoch-1"', 'content-length': end - start + 1, 'accept-ranges': 'bytes' };
    if (m) headers['content-range'] = `bytes ${start}-${end}/${data.length}`;
    res.writeHead(m ? 206 : 200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(data.subarray(start, end + 1));
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dxnext-adaptive-'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); });
  const events = [];
  const output = path.join(dir, 'adaptive.bin');
  const result = await downloadFile({ url: `http://127.0.0.1:${server.address().port}/file`, output,
    concurrency: 6, retries: 3, chunkBytes: 32768, adaptiveConcurrency: true,
    expectedSha256: sha(data) }, x => events.push(x));
  assert.equal(result.bytes, data.length);
  assert.equal(sha(await fs.readFile(output)), sha(data));
  assert.equal(first429, false);
  assert.ok(events.some(x => x.state === 'adaptive' && x.type === 'backpressure'));
  assert.ok(events.some(x => x.state === 'adaptive' && x.type === 'increase'));
  assert.ok(events.some(x => x.state === 'progress' && x.workers >= 1));
});

test('autoChunking transfers intact data without creating excessive pieces', async t => {
  const data = crypto.randomBytes(900_000);
  const server = http.createServer((req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m ? Number(m[2]) : data.length - 1;
    const headers = { etag: '"auto-chunk-test"', 'content-length': end - start + 1 };
    if (m) headers['content-range'] = `bytes ${start}-${end}/${data.length}`;
    res.writeHead(m ? 206 : 200, headers);
    if (req.method === 'HEAD') res.end();
    else res.end(data.subarray(start, end + 1));
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dxnext-auto-'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); });
  const events = [];
  await downloadFile({ url: `http://127.0.0.1:${server.address().port}/file`, output: path.join(dir, 'test.bin'),
    autoChunking: true, concurrency: 5 }, x => events.push(x));
  assert.equal(sha(await fs.readFile(path.join(dir, 'test.bin'))), sha(data));
  assert.equal(events[0].chunkBytes, 256 * 1024);
});

test('initial byte-range capability probe retries HTTP 503 before starting any file writes',async t=>{
 const data=crypto.randomBytes(210000);
 let probes=0;
 const server=http.createServer((req,res)=>{
  const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  if(m && m[1]==='0' && m[2]==='0' && probes++===0){
   res.writeHead(503,{'retry-after':'0'});res.end();return;
  }
  const start=m?Number(m[1]):0,end=m?Number(m[2]):data.length-1;
  const h={'content-length':end-start+1,'etag':'"initial-probe-epoch"'};
  if(m)h['content-range']=`bytes ${start}-${end}/${data.length}`;
  res.writeHead(m?206:200,h);
  if(req.method==='HEAD')res.end();else res.end(data.subarray(start,end+1));
 });
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dxnext-probe-'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});});
 const output=path.join(dir,'good.bin');
 await downloadFile({url:`http://127.0.0.1:${server.address().port}/data`,output,retries:2,
   chunkBytes:32768,expectedSha256:sha(data)});
 assert.ok(probes>=2);
 assert.equal(sha(await fs.readFile(output)),sha(data));
});

test('event-driven gate wakes immediately when a worker releases its lease', async () => {
  const gate = new AdaptiveTransferGate(1);
  await gate.acquire();
  let acquired = false;
  const pending = gate.acquire().then(() => { acquired = true; });
  assert.equal(gate.waiters.size, 1);
  gate.release();
  await pending;
  assert.equal(acquired, true);
  assert.equal(gate.waiters.size, 0);
  gate.release();
});

test('gate clears aborted waiters and wakes at cooldown expiry', async () => {
  const gate = new AdaptiveTransferGate(2);
  gate.throttle(100);
  const c = new AbortController();
  const canceled = gate.acquire(c.signal);
  c.abort();
  await assert.rejects(canceled, /Canceled/);
  assert.equal(gate.waiters.size, 0);
  await gate.acquire();
  assert.equal(gate.active, 1);
  gate.release();
  assert.equal(gate.waiters.size, 0);
});

test('completed HTTP requests detach abort listeners from shared download signal', async t => {
  const { getEventListeners } = await import('node:events');
  const { TransferTransport } = await import('../lib/transport.mjs');
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const transport = new TransferTransport({ allowHttp2: false });
  t.after(async () => { transport.close(); await new Promise(resolve => server.close(resolve)); });
  const controller = new AbortController();
  for (let i = 0; i < 25; i++) {
    const reply = await transport.request(`http://127.0.0.1:${server.address().port}/`, { signal: controller.signal });
    for await (const _ of reply.stream) {}
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
