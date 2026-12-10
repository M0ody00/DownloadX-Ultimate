// Reproducible synthetic local fixture for comparing transfer policies.
// This is NOT an IDM benchmark. Real comparisons require measurements from both apps
// on the same host, connection, network, file, and time period.
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { downloadFile } from '../engine/lib/downloader.mjs';

const mib = 1024 * 1024;
export function median(values) {
  if (!Array.isArray(values) || !values.length || values.some(n => !Number.isFinite(n) || n < 0))
    throw new Error('Invalid measurement set');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] :
    (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}
export function compareWithIdm(ours, idm) {
  if (!ours || !idm || !Array.isArray(ours.rounds) || !Array.isArray(idm.rounds))
    throw new Error('Both measured runs required');
  if (ours.sourceSha256 !== idm.sourceSha256 || ours.bytes !== idm.bytes ||
      !/^[a-f0-9]{64}$/.test(ours.sourceSha256 || '') || ours.bytes < 1)
    throw new Error('BENCHMARK_INPUT_NOT_COMPARABLE');
  const own = median(ours.rounds.map(x => x.mibps));
  const other = median(idm.rounds.map(x => x.mibps));
  if (other <= 0) throw new Error('INVALID_IDM_THROUGHPUT');
  return { ratio: Number((own / other).toFixed(3)), ownMedianMiBps: own,
    idmMedianMiBps: other, faster: own > other, verifiedExternally: false,
    note: 'Both measurement inputs are user-supplied or locally collected, never independently IDM-certified.' };
}
export async function localBenchmark({ bytes = 4 * mib, rounds = 2, concurrency = 4, compareDynamic=false, signal } = {}) {
  if (!Number.isInteger(bytes) || bytes < 256 * 1024 || bytes > 64 * mib) throw new Error('Local fixture range: 256 KiB–64 MiB');
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) throw new Error('Rounds must be 1–10');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 12) throw new Error('Invalid concurrency');
  const data = crypto.randomBytes(bytes);
  const sourceSha256 = crypto.createHash('sha256').update(data).digest('hex');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'downloadx-benchmark-'));
  let rangeRequests=0;
  const server = http.createServer((req, res) => {
    const parsed = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if(parsed&&req.method!=='HEAD')rangeRequests++;
    const start = parsed ? Number(parsed[1]) : 0;
    const end = parsed ? Number(parsed[2]) : bytes - 1;
    if (start < 0 || start > end || end >= bytes) { res.writeHead(416);res.end();return; }
    const headers = { 'etag': '"bench-' + sourceSha256.slice(0, 16) + '"',
      'accept-ranges': 'bytes', 'content-length': end - start + 1 };
    if (parsed) headers['content-range'] = `bytes ${start}-${end}/${bytes}`;
    res.writeHead(parsed ? 206 : 200, headers);
    if (req.method === 'HEAD') { res.end();return; }
    res.end(data.subarray(start, end + 1));
  });
  const report = { schema: 1, method: 'local-loopback-fixture', bytes, sourceSha256,
    protocols: [], concurrency, chunkBytes: 1024 * 1024, variants: {}, note: 'Both variants use identical chunking and fixture. Localhost is NOT an IDM speed comparison.' };
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/benchmark.bin`;
    const variants = [{ name: 'fixed', adaptiveConcurrency: false, autoChunking: false },
      { name: 'adaptive', adaptiveConcurrency: true, autoChunking: false }];
    if(compareDynamic)variants.push({name:'dynamic',adaptiveConcurrency:true,autoChunking:false,dynamicSegmentation:true});
    const results=Object.fromEntries(variants.map(v=>[v.name,[]]));
    const chunkBytes=compareDynamic?256*1024:1024*1024;report.chunkBytes=chunkBytes;report.note='Identical checkpoint blocks and loopback fixture; dynamic mode may combine multiple blocks into a request. Not an IDM comparison.';
    report.executionOrder = [];
    // Alternate order within rounds to reduce warm-cache and host-load bias.
    for (let round = 0; round < rounds; round++) {
      for (const variant of (round % 2 ? [...variants].reverse() : variants)) {
        report.executionOrder.push(variant.name);
        if (signal?.aborted) throw new Error('Benchmark canceled');
        const output = path.join(temp, `${variant.name}-${round}.bin`);
        const started = process.hrtime.bigint();
        const cpuStart = process.cpuUsage();
        const requestsBefore=rangeRequests;
        const result = await downloadFile({ url, output, concurrency, retries: 2,
          expectedSha256: sourceSha256, chunkBytes, ...variant, signal });
        const seconds = Math.max(0.000001, Number(process.hrtime.bigint() - started) / 1e9);
        const cpu = process.cpuUsage(cpuStart);
        const resultSha = crypto.createHash('sha256').update(await fs.readFile(output)).digest('hex');
        if (resultSha !== sourceSha256) throw new Error('BENCHMARK_INTEGRITY_FAILURE');
        report.protocols.push(result.protocol);
        results[variant.name].push({ seconds: Number(seconds.toFixed(4)),
          mibps: Number(((bytes / mib) / seconds).toFixed(4)), sha256Verified: true,rangeRequests:rangeRequests-requestsBefore,
          processCpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(3)),
          processRssBytesAfterTransfer: process.memoryUsage().rss });
      }
    }
    for (const [name, measured] of Object.entries(results)) {
      report.variants[name] = { rounds: measured,
        medianMiBps: Number(median(measured.map(r => r.mibps)).toFixed(4)),
        medianProcessCpuMs: median(measured.map(r => r.processCpuMs)),medianRangeRequests:median(measured.map(r=>r.rangeRequests)) };
    }
    report.resourceNote = 'Process CPU includes the local fixture server; RSS is a snapshot, not a peak. These are not isolated client or IDM measurements.';
    return report;
  } finally {
    await new Promise(resolve => server.close(resolve));
    // Only the uniquely allocated temporary fixture is cleaned, never any user directory.
    await fs.rm(temp, { recursive: true, force: true });
  }
}
