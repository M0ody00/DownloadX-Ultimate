import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { downloadFile } from '../lib/downloader.mjs';
import { TransferTransport } from '../lib/transport.mjs';

const data = crypto.randomBytes(512 * 1024 + 37);
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
let folder, server, origin;
let retryOnce = new Map();
let delayedRequests = 0;
const body = (req, res, resource) => {
  const payload = resource === '/unknown' ? data.subarray(0, 90000) : data;
  let start = 0, end = payload.length - 1;
  if (req.headers.range && !['/single', '/unknown'].includes(resource)) {
    const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range);
    if (!match) { res.writeHead(416); res.end(); return; }
    start = Number(match[1]); end = Number(match[2]);
    if (start >= payload.length || end >= payload.length) { res.writeHead(416); res.end(); return; }
  }
  const partial = !!req.headers.range && !['/single', '/unknown'].includes(resource);
  const headers = { etag: '"test-revision-7"', 'accept-ranges': partial ? 'bytes' : 'none' };
  if (resource !== '/unknown') headers['content-length'] = partial ? end - start + 1 : payload.length;
  if (partial) headers['content-range'] = `bytes ${start}-${end}/${payload.length}`;
  res.writeHead(partial ? 206 : 200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  res.end(payload.subarray(partial ? start : 0, partial ? end + 1 : payload.length));
};

before(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dxnext-test-'));
  server = http.createServer((req, res) => {
    if (req.url === '/auth') { res.writeHead(403); res.end(); return; }
    if (req.url === '/retry' && req.headers.range && req.headers.range !== 'bytes=0-0') {
      const key = req.headers.range;
      if (!retryOnce.has(key)) { retryOnce.set(key, true); res.writeHead(503, { 'retry-after': '0' }); res.end(); return; }
    }
    if (req.url === '/mismatch' && req.headers.range && req.headers.range !== 'bytes=0-0') {
      res.writeHead(206, { 'content-range': `bytes 0-0/${data.length}` }); res.end('bad'); return;
    }
    if (req.url === '/slow' && req.headers.range && req.headers.range !== 'bytes=0-0') {
      delayedRequests++;
      setTimeout(() => body(req, res, '/slow'), 40); return;
    }
    if (req.url === '/redirect') { res.writeHead(302, { location: '/file' }); res.end(); return; }
    body(req, res, req.url);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await fs.rm(folder, { recursive: true, force: true });
});
const output = name => path.join(folder, name);
const params = (endpoint, name, extra = {}) => ({ url: origin + endpoint, output: output(name), concurrency: 5,
  chunkBytes: 32768, retries: 2, ...extra });

test('multi-segment transfer passes sha256 integrity and cleans sidecars', async () => {
  const target = output('range.bin');
  const result = await downloadFile(params('/file', 'range.bin', { expectedSha256: hash(data) }));
  assert.equal(result.bytes, data.length);
  assert.equal(hash(await fs.readFile(target)), hash(data));
  await assert.rejects(fs.stat(target + '.dxnext.partial'), { code: 'ENOENT' });
  await assert.rejects(fs.stat(target + '.dxnext.json'), { code: 'ENOENT' });
});

test('never overwrite user-owned existing target', async () => {
  await fs.writeFile(output('exists.bin'), 'user personal data');
  await assert.rejects(downloadFile(params('/file', 'exists.bin')), /OUTPUT_EXISTS/);
  assert.equal(await fs.readFile(output('exists.bin'), 'utf8'), 'user personal data');
});

test('backoff retries recover from transient 503 failures', async () => {
  await downloadFile(params('/retry', 'retry.bin'));
  assert.ok(retryOnce.size > 0);
  assert.equal(hash(await fs.readFile(output('retry.bin'))), hash(data));
});

test('HTTP 403 is surfaced and output file is not created', async () => {
  await assert.rejects(downloadFile(params('/auth', 'protected.bin')), /AUTH_REQUIRED/);
  await assert.rejects(fs.stat(output('protected.bin')), { code: 'ENOENT' });
});

test('invalid Content-Range cannot silently corrupt output', async () => {
  await assert.rejects(downloadFile(params('/mismatch', 'mismatch.bin')), /Invalid Content-Range/);
  await assert.rejects(fs.stat(output('mismatch.bin')), { code: 'ENOENT' });
  const partial = await fs.stat(output('mismatch.bin.dxnext.partial'));
  assert.ok(partial.size > 0);
});

test('non-range server falls back to stream with content length', async () => {
  await downloadFile(params('/single', 'single.bin'));
  assert.equal(hash(await fs.readFile(output('single.bin'))), hash(data));
});

test('server with unknown content length uses safe single stream', async () => {
  await downloadFile(params('/unknown', 'unknown.bin'));
  assert.equal((await fs.readFile(output('unknown.bin'))).length, 90000);
});

test('redirected link downloads correctly', async () => {
  await downloadFile(params('/redirect', 'redirect.bin'));
  assert.equal(hash(await fs.readFile(output('redirect.bin'))), hash(data));
});

test('abort/resume preserves verified chunks and completes', async () => {
  const cancel = new AbortController();
  let progressed = false;
  await assert.rejects(downloadFile(params('/slow', 'resume.bin', { signal: cancel.signal, concurrency: 1 }),
    state => { if (state.state === 'progress' && !progressed) { progressed = true; cancel.abort(); } }), /Canceled/);
  assert.equal(progressed, true);
  const manifest = JSON.parse(await fs.readFile(output('resume.bin.dxnext.json'), 'utf8'));
  assert.ok(manifest.done.some(Boolean));
  const result = await downloadFile(params('/slow', 'resume.bin', { concurrency: 2 }));
  assert.equal(result.resumed, true);
  assert.equal(hash(await fs.readFile(output('resume.bin'))), hash(data));
});

test('changes in source identity reject old sidecars without deletion', async () => {
  const target = output('mismatch.bin');
  const originalPartial = await fs.stat(target + '.dxnext.partial');
  await assert.rejects(downloadFile(params('/file', 'mismatch.bin')), /SOURCE_CHANGED/);
  assert.equal((await fs.stat(target + '.dxnext.partial')).size, originalPartial.size);
});

test('transport negotiates HTTP/1.1 and keeps request compatible', async () => {
  const transport = new TransferTransport({ allowHttp2: true });
  try {
    const response = await transport.request(origin + '/file', { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.protocol, 'HTTP/1.1');
    response.stream.resume();
  } finally { transport.close(); }
});

test('cross-origin redirect drops authorization and cookies', async () => {
  let seen = {};
  const secondary = http.createServer((req, res) => {
    seen = { authorization: req.headers.authorization, cookie: req.headers.cookie };
    res.writeHead(200, { 'content-length': 2 }); res.end('OK');
  });
  await new Promise(resolve => secondary.listen(0, '127.0.0.1', resolve));
  const primary = http.createServer((_, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${secondary.address().port}/file` }); res.end();
  });
  await new Promise(resolve => primary.listen(0, '127.0.0.1', resolve));
  const transport = new TransferTransport();
  try {
    const r = await transport.request(`http://127.0.0.1:${primary.address().port}/redirect`, {
      headers: { authorization: 'Bearer SECRET', cookie: 'session=SECRET' },
    });
    await new Promise(resolve => { r.stream.resume(); r.stream.on('end', resolve); });
    assert.equal(seen.authorization, undefined);
    assert.equal(seen.cookie, undefined);
  } finally {
    transport.close();
    await new Promise(resolve => primary.close(resolve));
    await new Promise(resolve => secondary.close(resolve));
  }
});

test('credentials embedded in URL are rejected', async () => {
  await assert.rejects(downloadFile(params('/file', 'userinfo.bin', {
    url: origin.replace('http://', 'http://user:secret@') + '/file',
  })), /Credentials embedded/);
});

test('redirected full and segmented downloads never reattach original origin credentials', async () => {
  const received = [];
  const secondary = http.createServer((req, res) => {
    received.push(req.headers);
    body(req, res, req.url);
  });
  await new Promise(resolve => secondary.listen(0, '127.0.0.1', resolve));
  const primary = http.createServer((req, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${secondary.address().port}${req.url}` });
    res.end();
  });
  await new Promise(resolve => primary.listen(0, '127.0.0.1', resolve));
  try {
    for (const endpoint of ['/file', '/single']) {
      const target = output('origin-guard-' + endpoint.slice(1) + '.bin');
      await downloadFile({ url: `http://127.0.0.1:${primary.address().port}${endpoint}`,
        output: target, chunkBytes: 32768, concurrency: 3, expectedSha256: hash(data),
        headers: { Authorization: 'Bearer TEST', Cookie: 'session=TEST', 'X-Api-Key': 'TEST' } });
      assert.equal(hash(await fs.readFile(target)), hash(data));
    }
    assert.ok(received.length > 5);
    for (const headers of received) {
      assert.equal(headers.authorization, undefined);
      assert.equal(headers.cookie, undefined);
      assert.equal(headers['x-api-key'], undefined);
    }
  } finally {
    await new Promise(resolve => primary.close(resolve));
    await new Promise(resolve => secondary.close(resolve));
  }
});
