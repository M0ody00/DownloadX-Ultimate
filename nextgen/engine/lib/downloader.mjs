import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { TransferTransport, stripOriginCredentials } from './transport.mjs';
import { AdaptiveTransferGate, TransferSpeedEstimator, autoChunkBytes, retryAfterMs } from './adaptive.mjs';
import {DynamicRangeQueue} from './dynamic-ranges.mjs';

const delay = async (ms, signal) => {
  try { await sleep(ms, undefined, { signal }); }
  catch (error) { if (signal?.aborted) throw new Error('Canceled'); throw error; }
};
const fingerprint = x => crypto.createHash('sha256').update(x).digest('hex');
const text = x => Array.isArray(x) ? x[0] : String(x ?? '');
const isRetryable = code => [408, 425, 429, 500, 502, 503, 504].includes(code);
const strongEtag = value => value && !/^W\//i.test(value) ? value : null;
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const statusError = (code, headers = {}) => Object.assign(new Error(code === 401 || code === 403 ?
  `AUTH_REQUIRED HTTP ${code}; renew or authorize the source URL manually` : code === 407 ?
  'PROXY_AUTH_REQUIRED HTTP 407; verify configured proxy credentials' : `HTTP ${code}`),
  { status: code, retryable: isRetryable(code), retryAfterMs: retryAfterMs(headers['retry-after']) });

async function atomicJson(file, obj) {
  const temp = file + '.atomic-' + process.pid + '-' + crypto.randomUUID();
  let handle;
  let owned = false;
  try {
    handle = await fsp.open(temp, 'wx', 0o600);
    owned = true;
    await handle.writeFile(JSON.stringify(obj));
    await handle.sync();
    await handle.close(); handle = null;
    await fsp.rename(temp, file);
  } finally {
    if (handle) await handle.close();
    if (owned) await fsp.rm(temp, { force: true }).catch(() => {});
  }
}

// .dxnext.lock is application-owned metadata, never a user's destination.
// A stale lock is recovered only when its recorded process no longer exists.
async function acquireOutputLock(lockPath) {
  const token = crypto.randomUUID();
  const content = JSON.stringify({ schema: 1, pid: process.pid, token, at: Date.now() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await fsp.open(lockPath, 'wx', 0o600);
      try { await handle.writeFile(content); await handle.sync(); }
      catch (error) { await handle.close(); throw error; }
      return { handle, token };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (attempt) throw new Error('DOWNLOAD_ALREADY_ACTIVE: output lock is held');
      let record;
      try { record = JSON.parse(await fsp.readFile(lockPath, 'utf8')); }
      catch { throw new Error('OUTPUT_LOCK_UNREADABLE: inspect the existing lock manually'); }
      if (record.schema !== 1 || !Number.isInteger(record.pid) || record.pid < 1 ||
        !/^[0-9a-f-]{36}$/i.test(record.token ?? '') ||
        !Number.isFinite(record.at) || Date.now() - record.at < 5000)
        throw new Error('OUTPUT_LOCK_BUSY_OR_UNKNOWN: existing lock preserved');
      let running = true;
      try { process.kill(record.pid, 0); }
      catch (check) { if (check.code === 'ESRCH') running = false; }
      if (running) throw new Error('DOWNLOAD_ALREADY_ACTIVE: owner process is still running');
      const stale = lockPath + '.stale-' + crypto.randomUUID();
      await fsp.rename(lockPath, stale);
      // Only delete our recognized stale lock; never any download data.
      const moved = JSON.parse(await fsp.readFile(stale, 'utf8'));
      if (moved.token !== record.token) {
        throw new Error('OUTPUT_LOCK_RACE: stale lock was modified during recovery');
      }
      await fsp.rm(stale);
    }
  }
  throw new Error('OUTPUT_LOCK_UNAVAILABLE');
}
async function releaseOutputLock(lockPath, owned) {
  if (!owned) return;
  try { await owned.handle.close(); } finally {
    try {
      const record = JSON.parse(await fsp.readFile(lockPath, 'utf8'));
      if (record.token === owned.token) await fsp.rm(lockPath);
    } catch { /* Never remove an unknown file. */ }
  }
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const piece of fs.createReadStream(file)) hash.update(piece);
  return hash.digest('hex');
}

class SpeedLimiter {
  constructor(bytesPerSecond = 0) { this.rate = bytesPerSecond; this.next = Date.now(); }
  async wait(bytes, signal) {
    if (!this.rate) return;
    const now = Date.now();
    const start = Math.max(now, this.next);
    this.next = start + Math.ceil(bytes * 1000 / this.rate);
    let left = start - now;
    while (left > 0) {
      if (signal?.aborted) throw new Error('Canceled');
      const pause = Math.min(150, left);
      await delay(pause, signal);
      left -= pause;
    }
  }
}

async function probe(transport, url, headers, signal, retries = 2) {
  let head = null;
  try {
    head = await transport.request(url, { method: 'HEAD', headers, signal });
    head.stream.resume();
    if ([401, 403, 407].includes(head.status)) throw statusError(head.status);
  } catch (err) {
    if ([401, 403, 407].includes(err.status) || signal?.aborted) throw err;
    head = null;
  }
  let rangeProbe;
  for (let attempt = 0; attempt <= Math.min(retries, 3); attempt++) {
    if (signal?.aborted) throw new Error('Canceled');
    rangeProbe = await transport.request(url, {
      headers: { ...headers, range: 'bytes=0-0' }, signal,
    });
    if (isRetryable(rangeProbe.status) && attempt < Math.min(retries, 3)) {
      rangeProbe.stream.resume();
      const wait = Math.min(30_000, retryAfterMs(rangeProbe.headers['retry-after']) ?? 200 * 2 ** attempt);
      await delay(wait, signal);
      continue;
    }
    break;
  }
  if (rangeProbe.status === 200) rangeProbe.stream.destroy();
  else rangeProbe.stream.resume();
  if (rangeProbe.status === 401 || rangeProbe.status === 403) throw statusError(rangeProbe.status);
  if (rangeProbe.status === 206 && ![undefined, 'identity'].includes(text(rangeProbe.headers['content-encoding']) || undefined))
    throw new Error('UNEXPECTED_CONTENT_ENCODING: refusing compressed byte ranges');
  // A valid empty representation answers a byte-range probe with 416 bytes */0.
  const empty = rangeProbe.status === 416 && /^bytes\s+\*\/0$/i.test(text(rangeProbe.headers['content-range']));
  if (![200, 206].includes(rangeProbe.status) && !empty) throw statusError(rangeProbe.status, rangeProbe.headers);
  let size = empty ? 0 : null;
  let supportsRanges = false;
  if (rangeProbe.status === 206) {
    const cr = /^bytes\s+0-0\/(\d+)$/.exec(text(rangeProbe.headers['content-range']));
    if (!cr) throw new Error('Invalid range probe Content-Range');
    size = Number(cr[1]);
    if (!Number.isSafeInteger(size) || size < 1) throw new Error('Invalid range probe size');
    supportsRanges = true;
  }
  if (size === null && rangeProbe.status === 200) {
    const length = text(rangeProbe.headers['content-length']);
    if (/^\d+$/.test(length) && Number.isSafeInteger(Number(length))) size = Number(length);
  }
  if (size === null && head?.status === 200 && head.finalUrl === rangeProbe.finalUrl) {
    const length = text(head.headers['content-length']);
    if (/^\d+$/.test(length) && Number.isSafeInteger(Number(length))) size = Number(length);
  }
  const compatibleHead = head?.status === 200 && head.finalUrl === rangeProbe.finalUrl ? head.headers : {};
  const etag = text(rangeProbe.headers.etag || compatibleHead.etag) || null;
  const modified = text(rangeProbe.headers['last-modified'] || compatibleHead['last-modified']) || null;
  return {
    size, supportsRanges,
    etag, modified,
    finalUrl: rangeProbe.finalUrl,
    crossedOrigin: rangeProbe.crossedOrigin === true || new URL(url).origin !== new URL(rangeProbe.finalUrl).origin,
    protocol: rangeProbe.protocol,
  };
}

function validateOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('Options required');
  const url = new URL(options.url);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) is supported');
  if (url.username || url.password) throw new Error('Credentials embedded in URLs are not supported');
  if (!options.output || !path.isAbsolute(options.output)) throw new Error('Output must be an absolute file path');
  const concurrency = options.concurrency ?? 6;
  const chunkBytes = options.chunkBytes ?? (2 * 1024 * 1024);
  const retries = options.retries ?? 3;
  const maxBytes = options.maxBytes ?? (2 ** 42);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 12) throw new Error('Concurrency must be 1–12');
  if (!Number.isInteger(chunkBytes) || chunkBytes < 16 * 1024 || chunkBytes > 32 * 1024 * 1024) throw new Error('Chunk size must be 16 KiB–32 MiB');
  if (!Number.isInteger(retries) || retries < 0 || retries > 8) throw new Error('Retries must be 0–8');
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error('Invalid maxBytes');
  if (!Number.isFinite(options.speedLimitKBps ?? 0) || (options.speedLimitKBps ?? 0) < 0 || (options.speedLimitKBps ?? 0) > 1e8) throw new Error('Invalid speed limit');
  if (options.expectedSha256 != null && !/^[0-9a-fA-F]{64}$/.test(options.expectedSha256)) throw new Error('Invalid expectedSha256: expected 64 hex digits');
  const headers = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\r\n]/.test(String(value))) throw new Error('Invalid request header');
    if (/^(host|connection|transfer-encoding|content-length|range|if-range|accept-encoding)$/i.test(name))
      throw new Error(`Reserved request header ${name}`);
    headers[name] = String(value);
  }
  if (options.dynamicSegmentation !== undefined && typeof options.dynamicSegmentation !== 'boolean') throw new Error('dynamicSegmentation must be boolean');
  if (options.autoChunking !== undefined && typeof options.autoChunking !== 'boolean') throw new Error('autoChunking must be boolean');
  if (options.allowVerifiedLinkRenewal !== undefined && typeof options.allowVerifiedLinkRenewal !== 'boolean') throw new Error('allowVerifiedLinkRenewal must be boolean');
  if (options.adaptiveConcurrency !== undefined && typeof options.adaptiveConcurrency !== 'boolean') throw new Error('adaptiveConcurrency must be boolean');
  return { ...options, url: url.href, concurrency, chunkBytes, retries, maxBytes, headers };
}

async function completeFile(part, target, manifestFile, expectedHash) {
  if (expectedHash) {
    const digest = await sha256File(part);
    if (digest.toLowerCase() !== expectedHash.toLowerCase()) throw new Error('SHA256_MISMATCH: partial file preserved for inspection');
  }
  // Hard-link within the same destination directory: fails instead of overwriting an existing user file.
  await fsp.link(part, target);
  await fsp.rm(part);
  await fsp.rm(manifestFile, { force: true });
}

export async function downloadFile(rawOptions, onProgress = () => {}) {
  const o = validateOptions(rawOptions);
  const started = Date.now();
  const part = o.output + '.dxnext.partial';
  const manifestFile = o.output + '.dxnext.json';
  const urlHash = fingerprint(o.url);
  const ownTransport = !o.transport;
  const transport = o.transport ?? new TransferTransport({
    timeoutMs: o.timeoutMs ?? 30000, concurrency: o.concurrency, allowHttp2: o.allowHttp2 !== false, proxy: o.proxy ?? null, advancedTransport: o.advancedTransport ?? null,
  });
  const controller = new AbortController();
  const combined = o.signal ? AbortSignal.any([o.signal, controller.signal]) : controller.signal;
  const limiter = new SpeedLimiter((o.speedLimitKBps ?? 0) * 1024);
  if(o.rateLimiter && typeof o.rateLimiter.consume !== 'function')throw new Error('INVALID_SHARED_RATE_LIMITER');
  let file;
  let ownedLock;
  const lockPath = o.output + '.dxnext.lock';
  let manifest;
  let savedBytes = 0;
  try {
    await fsp.mkdir(path.dirname(o.output), { recursive: true });
    if (fs.existsSync(o.output)) throw new Error('OUTPUT_EXISTS: refusing to overwrite existing user file');
    ownedLock = await acquireOutputLock(lockPath);
    const source = await probe(transport, o.url, o.headers, combined, o.retries);
    // The probe followed redirects; subsequent direct requests must not reattach the original origin's credentials.
    const transferHeaders = source.crossedOrigin ? stripOriginCredentials(o.headers) : o.headers;
    if (source.size != null && source.size > o.maxBytes) throw new Error('Download exceeds maximum allowed size');
    const chunkBytes = o.autoChunking === true && rawOptions.chunkBytes == null ?
      autoChunkBytes(source.size, o.concurrency) : o.chunkBytes;
    const chunks = source.supportsRanges && source.size >= chunkBytes ?
      Math.ceil(source.size / chunkBytes) : 0;
    if (chunks > 16384) throw new Error('Too many chunks; increase chunk size');
    const mode = chunks > 0 ? 'ranges' : 'single';
    // Weak ETags are NOT valid If-Range or reliable source identity validators.
    const etag = strongEtag(source.etag);
    const identity = { schema: 2, mode, urlSha256: urlHash, size: source.size,
      etag, modified: source.modified, chunkBytes, sourceOrigin: new URL(source.finalUrl).origin }; 
    const existingManifest = fs.existsSync(manifestFile);
    if (existingManifest) {
      if (mode === 'ranges' && !etag && !source.modified && !o.expectedSha256)
        throw new Error('UNVERIFIED_RESUME: server has no ETag/Last-Modified validator; checkpoint preserved');
      manifest = JSON.parse(await fsp.readFile(manifestFile, 'utf8'));
      // Signed URLs expire, but the bytes may still be the same. Explicit opt-in
      // permits a renewed link only on the SAME final origin, with identical
      // strong ETag, exact length and range mode. Unverifiable v4 manifests
      // remain resumable at their original URL but never accept a replacement.
      const renewed = manifest.urlSha256 !== urlHash;
      if (renewed && !(o.allowVerifiedLinkRenewal === true && mode === 'ranges' &&
        manifest.sourceOrigin && manifest.sourceOrigin === identity.sourceOrigin &&
        strongEtag(manifest.etag) && manifest.etag === identity.etag &&
        manifest.size === identity.size))
        throw new Error('SOURCE_CHANGED: LINK_RENEWAL_REQUIRES_VERIFIED_ORIGIN_ETAG_SIZE; checkpoint preserved');
      for (const [key, value] of Object.entries(identity)) {
        if (key === 'urlSha256' && renewed) continue;
        // v4 checkpoints predate sourceOrigin; retain original-URL resume only.
        if (key === 'sourceOrigin' && !renewed && !manifest.sourceOrigin) continue;
        if (manifest[key] !== value) throw new Error(`SOURCE_CHANGED: checkpoint mismatch for ${key}; existing files preserved`);
      }
      if (renewed) { manifest.urlSha256 = urlHash; manifest.sourceOrigin = identity.sourceOrigin; }

      if (!fs.existsSync(part)) throw new Error('Partial data missing; checkpoint kept for recovery');
      if (mode === 'ranges' && (!Array.isArray(manifest.done) || manifest.done.length !== chunks ||
          !Array.isArray(manifest.hashes) || manifest.hashes.length !== chunks ||
          manifest.done.some((done, i) => typeof done !== 'boolean' ||
            (done && !/^[0-9a-f]{64}$/.test(manifest.hashes[i])))))
        throw new Error('Checkpoint structure mismatch');
    } else {
      if (fs.existsSync(part)) throw new Error('ORPHAN_PARTIAL: existing temporary data preserved');
      manifest = { ...identity, done: Array(chunks).fill(false), hashes: Array(chunks).fill(null) };
      // Claim ownership exclusively before storing the checkpoint.
      file = await fsp.open(part, 'wx+', 0o600);
      if (mode === 'ranges') await file.truncate(source.size);
      await atomicJson(manifestFile, manifest);
    }
    if (!file) file = await fsp.open(part, 'r+');
    if (mode === 'ranges') {
      if ((await file.stat()).size !== source.size) throw new Error('Partial file size changed');
      // A checkpoint is only a claim; rehash each completed range on resume.
      // If it was tampered with or torn during power loss, retransmit that chunk.
      for (let i = 0; i < chunks; i++) if (manifest.done[i]) {
        const len = Math.min(chunkBytes, source.size - i * chunkBytes);
        const buffer = Buffer.allocUnsafe(len);
        const { bytesRead } = await file.read(buffer, 0, len, i * chunkBytes);
        if (bytesRead !== len || digest(buffer) !== manifest.hashes[i]) {
          manifest.done[i] = false; manifest.hashes[i] = null;
        } else savedBytes += len;
      }
      if (existingManifest) await atomicJson(manifestFile, manifest);
    } else if (existingManifest) {
      // A single-stream server offers no reliable resume. Restart ONLY our own .partial file.
      await file.truncate(0);
    }
    let transferredThisRun = 0;
    const estimator = new TransferSpeedEstimator();
    estimator.record(0);
    let currentWorkers = o.concurrency;
    const gate = new AdaptiveTransferGate(o.concurrency, { enabled: o.adaptiveConcurrency === true,
      onChange: event => { currentWorkers = event.workers; onProgress({ state: 'adaptive', ...event }); } });
    currentWorkers = gate.limit;
    const emit = (state, extra = {}) => {
      const elapsed = Math.max(1, Date.now() - started);
      const speedBytesPerSec = estimator.record(transferredThisRun) || Math.round(transferredThisRun * 1000 / elapsed);
      onProgress({ state, bytes: savedBytes, totalBytes: source.size, speedBytesPerSec,
        etaSeconds: source.size != null && speedBytesPerSec > 0 ?
          Math.ceil((source.size - savedBytes) / speedBytesPerSec) : null,
        protocol: source.protocol, workers: currentWorkers, chunkBytes, ...extra });
    };
    emit('started', { resumed: existingManifest, mode });
    if (mode === 'ranges') {
      let checkpointChain = Promise.resolve();
      const persist = () => { checkpointChain = checkpointChain.then(() => atomicJson(manifestFile, manifest)); return checkpointChain; };
      const dynamic = o.dynamicSegmentation === true && !!(etag || o.expectedSha256);
      const queue = new DynamicRangeQueue(manifest.done,{blockBytes:chunkBytes,maxWorkers:o.concurrency,maxSpanBlocks:dynamic?Math.max(1,Math.min(8,Math.floor(32*1024*1024/chunkBytes))):1});
      let firstError;
      const worker = async workerId => {
        while (!combined.aborted) {
          let indexes;
          try { indexes = dynamic ? await queue.next(workerId,combined) : queue.claim(workerId); }
          catch(err){ if(!firstError)firstError=err;controller.abort();break; }
          if (!indexes) break;
          const end = Math.min(source.size - 1, (indexes.at(-1)+1)*chunkBytes - 1);
          try {
            for (let attempt = 0; attempt <= o.retries; attempt++) {
              let lease = false, yielded = false;
              try {
                await gate.acquire(combined); lease = true;
                const first = indexes.find(i=>!manifest.done[i]);
                if(first===undefined)break;
                const start=first*chunkBytes;
                const requestStarted=performance.now();
                if(dynamic)onProgress({state:'segmentation',worker:workerId,start,end,blocks:indexes.at(-1)-first+1});
                const headers = { ...transferHeaders, range: `bytes=${start}-${end}` };
                if (etag || source.modified) headers['if-range'] = etag || source.modified;
                const res = await transport.request(source.finalUrl, { headers, signal: combined });
                if (res.status !== 206) {
                  res.stream.resume();
                  if (res.status === 200) throw new Error('SOURCE_CHANGED: server stopped honoring requested byte range');
                  throw statusError(res.status, res.headers);
                }
                if (!['', 'identity'].includes(text(res.headers['content-encoding']))) {
                  res.stream.destroy(); throw new Error('UNEXPECTED_CONTENT_ENCODING: refusing compressed byte ranges');
                }
                const actual = text(res.headers['content-range']);
                const expected = `bytes ${start}-${end}/${source.size}`;
                if (actual !== expected) { res.stream.resume(); throw new Error(`Invalid Content-Range: ${actual}`); }
                if (etag && res.headers.etag && text(res.headers.etag) !== etag) {
                  res.stream.resume(); throw new Error('SOURCE_CHANGED: ETag changed during transfer');
                }
                let position=start,block=first,blockHasher=crypto.createHash('sha256');
                readRange: for await(const buffer of res.stream){
                  if(combined.aborted)throw new Error('Canceled');
                  if(position+buffer.length>end+1)throw new Error('Response larger than Content-Range');
                  await limiter.wait(buffer.length,combined);
                  if(o.rateLimiter)await o.rateLimiter.consume(buffer.length,combined);
                  let offset=0;
                  while(offset<buffer.length){
                    if(combined.aborted)throw new Error('Canceled');
                    const boundary=Math.min(source.size,(block+1)*chunkBytes);
                    const length=Math.min(buffer.length-offset,boundary-position);
                    if(length<=0)throw new Error('Invalid segment boundary');
                    let written=0;
                    while(written<length){
                      const {bytesWritten}=await file.write(buffer,offset+written,length-written,position+written);
                      if(bytesWritten<1)throw new Error('Write returned zero bytes');
                      written+=bytesWritten;
                    }
                    blockHasher.update(buffer.subarray(offset,offset+length));
                    position+=length;offset+=length;
                    if(position===boundary){
                      await file.sync();
                      manifest.hashes[block]=blockHasher.digest('hex');
                      manifest.done[block]=true;
                      await persist();
                      const len=boundary-block*chunkBytes;
                      savedBytes+=len;transferredThisRun+=len;
                      emit('progress',{chunk:block});
                      block++;blockHasher=crypto.createHash('sha256');
                      if(dynamic&&!combined.aborted&&queue.releaseTail(workerId,indexes.filter(i=>i>=block),performance.now()-requestStarted)){
                        yielded=true;
                        queue.record(workerId,position-start,performance.now()-requestStarted);
                        onProgress({state:'segmentation',type:'tail-reassigned',worker:workerId,start:position,end,blocks:indexes.at(-1)-block+1});
                        // Iterator exit closes the old HTTP response before this worker claims more work.
                        break readRange;
                      }
                    }
                  }
                }
                if(yielded){gate.success();break;}
                if(position!==end+1)throw new Error('Unexpected end of ranged response');
                queue.record(workerId,end-start+1,performance.now()-requestStarted);
                gate.success();
                break;
              } catch (err) {
                if(yielded&&!combined.aborted)break; // tail ownership has already moved; never retry it
                if (err.retryable || ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(err.code))
                  gate.throttle(err.retryAfterMs ?? 200 * (2 ** attempt), { status: err.status });
                if (combined.aborted || attempt === o.retries || err.message.startsWith('SOURCE_CHANGED') ||
                    err.message.startsWith('Invalid Content-Range') || err.status === 401 || err.status === 403 ||
                    err.status === 407 || err.status === 404 || err.status === 410 || err.status === 416) throw err;
                if (!gate.enabled) await delay(Math.min(30_000, err.retryAfterMs ?? 200 * 2 ** attempt), combined);
              } finally {
                if (lease) gate.release();
              }
            }
          } catch (err) {
            if (!firstError) firstError = err;
            controller.abort();
            break;
          } finally { if(dynamic)queue.finish(workerId); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(o.concurrency, chunks) }, (_,id) => worker(id)));
      await checkpointChain;
      if (firstError) throw firstError;
      if (combined.aborted) throw new Error('Canceled');
      if (!manifest.done.every(Boolean)) throw new Error('Some chunks did not complete');
    } else {
      // No range support: retry by restarting only our owned partial file.
      // Never append to unknown partial bytes or replace a user's output file.
      for (let attempt = 0; attempt <= o.retries; attempt++) {
        try {
          await file.truncate(0);
          savedBytes = 0;
          const res = await transport.request(source.finalUrl, { headers: transferHeaders, signal: combined });
          if (res.status !== 200) { res.stream.resume(); throw statusError(res.status, res.headers); }
          if (!['', 'identity'].includes(text(res.headers['content-encoding']))) {
            res.stream.destroy(); throw new Error('UNEXPECTED_CONTENT_ENCODING: server ignored identity encoding');
          }
          if (etag && res.headers.etag && text(res.headers.etag) !== etag) {
            res.stream.destroy(); throw new Error('SOURCE_CHANGED: validator differs on GET');
          }
          let position = 0;
          for await (const buffer of res.stream) {
            if (combined.aborted) throw new Error('Canceled');
            if (position + buffer.length > o.maxBytes) throw new Error('Download exceeds maximum allowed size');
            await limiter.wait(buffer.length, combined);
            if(o.rateLimiter) await o.rateLimiter.consume(buffer.length, combined);
            let offset = 0;
            while (offset < buffer.length) {
              const { bytesWritten } = await file.write(buffer, offset, buffer.length - offset, position + offset);
              if (bytesWritten < 1) throw new Error('Write returned zero bytes');
              offset += bytesWritten;
            }
            position += buffer.length;
            savedBytes = position;
            transferredThisRun += buffer.length;
            emit('progress');
          }
          if (source.size !== null && savedBytes !== source.size) throw new Error('Content-Length mismatch');
          await file.sync();
          break;
        } catch (err) {
          if (combined.aborted || attempt === o.retries || err.message.startsWith('SOURCE_CHANGED') ||
              err.status === 401 || err.status === 403 || err.status === 407 || err.status === 404 || err.status === 410 ||
              err.message.includes('maximum allowed size')) throw err;
          await delay(Math.min(30_000, err.retryAfterMs ?? 200 * 2 ** attempt), combined);
        }
      }
    }
    if (combined.aborted) throw new Error('Canceled');
    await file.close(); file = null;
    if (combined.aborted) throw new Error('Canceled');
    await completeFile(part, o.output, manifestFile, o.expectedSha256);
    emit('completed', { output: o.output, seconds: (Date.now() - started) / 1000 });
    return { output: o.output, bytes: savedBytes, protocol: source.protocol, resumed: existingManifest };
  } catch (err) {
    onProgress({ state: o.signal?.aborted ? 'paused' : 'error', code: err.status ?? null,
      message: err.message });
    throw err;
  } finally {
    if (file) await file.close().catch(() => {});
    await releaseOutputLock(lockPath, ownedLock);
    if (ownTransport) transport.close();
  }
}
