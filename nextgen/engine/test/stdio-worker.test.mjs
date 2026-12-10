import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'stdio-worker.mjs');
const content = Buffer.from('hello from the Windows stdio bridge'.repeat(2048));
async function run(payload, chunk = null) {
  const child = spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', data => out += data);
  child.stderr.on('data', data => err += data);
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (chunk) {
    for (let i = 0; i < input.length; i += chunk) child.stdin.write(input.slice(i, i + chunk));
    child.stdin.end();
  } else child.stdin.end(input);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject); child.once('close', resolve);
  });
  assert.equal(err, '');
  return { code, lines: out.trim().split('\n').map(x => JSON.parse(x)) };
}
test('stdin worker downloads a real local file without URL in command line or config', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-length': content.length, 'content-type': 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : content);
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dx-stdin-'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const target = path.join(dir, 'payload.bin');
    const result = await run({ schema: 1, action: 'download',
      url: `http://127.0.0.1:${server.address().port}/download`, output: target }, 32);
    assert.equal(result.code, 0);
    assert.equal(result.lines.at(-1).state, 'success');
    assert.deepEqual(await fs.readFile(target), content);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('stdio worker rejects unsupported actions and schema', async () => {
  for (const request of [
    { schema: 1, action: 'delete', output: '/tmp/anything' },
    { schema: 99, action: 'download' },
    'not JSON',
  ]) {
    const result = await run(request);
    assert.equal(result.code, 1);
    assert.equal(result.lines.at(-1).state, 'failed');
  }
});
test('stdio worker rejects oversize request and credentials embedded in URL', async () => {
  const long = await run('x'.repeat(256 * 1024 + 100));
  assert.equal(long.code, 1);
  assert.match(long.lines[0].message, /REQUEST_TOO_LARGE/);
  const credentials = await run({schema:1,action:'download',url:'https://user:password@example.org/f',output:'/tmp/downloadx-demo'});
  assert.equal(credentials.code, 1);
  assert.match(credentials.lines.at(-1).message, /Credentials embedded/);
});

test('Windows UTF-8 BOM and CRLF framing preserve escaped Unicode output paths', async () => {
  const server=http.createServer((req,res)=>{
    res.writeHead(200,{'content-length':content.length});
    res.end(req.method==='HEAD'?undefined:content);
  });
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dx-stdin-bom-'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const target=path.join(dir,'تحميل.bin');
    const json=JSON.stringify({schema:1,action:'download',url:`http://127.0.0.1:${server.address().port}/file`,output:target})
      .replace(/[^\x00-\x7F]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
    const result=await run('\uFEFF'+json+'\r\n',16);
    assert.equal(result.code,0,JSON.stringify(result.lines));
    assert.equal(result.lines.at(-1).state,'success');
    assert.deepEqual(await fs.readFile(target),content);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(dir,{recursive:true,force:true});
  }
});
