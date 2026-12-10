import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureDecision, RecentCaptureGuard, nativeCapturePayload } from './capture-policy.mjs';

test('recognizes signed temporary download from mime and filename', () => {
  const decision = captureDecision({ id: 21, url: 'https://example.org/get?id=abc', filename: 'file.zip', mime: 'application/octet-stream' });
  assert.equal(decision.capture, true);
  assert.equal(decision.keepBrowserCopy, true);
});
test('rejects unsafe schemes and invalid URLs', () => {
  assert.equal(captureDecision({ url: 'file:///secret.zip' }).capture, false);
  assert.equal(captureDecision({ url: 'not-a-url' }).capture, false);
});
test('per-host exclusion cannot exclude unrelated hosts', () => {
  const settings = { excludedHosts: ['.example.com'] };
  assert.equal(captureDecision({ url: 'https://private.example.com/file.zip' }, settings).capture, false);
  assert.equal(captureDecision({ url: 'https://fakeexample.com/file.zip' }, settings).capture, true);
});
test('auto capture is opt-out and does not intercept unrecognized webpages', () => {
  assert.equal(captureDecision({ url: 'https://example.org/index.html' }).capture, false);
  assert.equal(captureDecision({ url: 'https://example.org/a.pdf' }, { autoCapture: false }).capture, false);
});
test('deduplicates per browser download event, never persisted URL', () => {
  const guard = new RecentCaptureGuard({ ttlMs: 1000, maxItems: 3 });
  assert.equal(guard.shouldCapture(100, 0), true);
  assert.equal(guard.shouldCapture(100, 100), false);
  assert.equal(guard.shouldCapture(100, 1200), true);
});
test('capture payload never silently includes session secrets', () => {
  const item = { id: 5, url: 'https://example.org/a.zip', cookie: 'SECRET', authorization: 'SECRET' };
  const payload = nativeCapturePayload(item, captureDecision(item));
  assert.deepEqual(Object.keys(payload).sort(), ['browserDownloadId', 'source', 'type', 'url']);
});
