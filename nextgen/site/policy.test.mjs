import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySiteLink, safeOfflineFilename, robotsDisallows } from './policy.mjs';

test('keeps only same-origin pages and assets', () => {
  assert.equal(classifySiteLink('https://example.org/', '/image.png').type, 'asset');
  assert.equal(classifySiteLink('https://example.org/', '/guide.html').type, 'page');
  assert.equal(classifySiteLink('https://example.org/', 'https://other.org/file.png').allowed, false);
});
test('prevents dangerous schemes and embedded credentials', () => {
  assert.equal(classifySiteLink('https://example.org/', 'javascript:alert(1)').allowed, false);
  assert.equal(classifySiteLink('https://example.org/', 'https://a:b@example.org/secret.pdf').allowed, false);
});
test('honors maximum depth and filters', () => {
  assert.equal(classifySiteLink('https://example.org/', '/x.html', { depth: 5, maxDepth: 2 }).allowed, false);
  assert.equal(classifySiteLink('https://example.org/', '/x.html', { assetsOnly: true }).allowed, false);
});
test('safe output paths cannot escape root', () => {
  const a = safeOfflineFilename('https://example.org/../../secret.png', 'asset');
  assert.match(a, /^assets\/[a-f\d]{24}\.png$/);
});
test('robots path exclusions recognized for generic group', () => {
  assert.equal(robotsDisallows('User-agent: *\nDisallow: /private', 'https://example.org/private/key'), true);
  assert.equal(robotsDisallows('User-agent: *\nDisallow: /private', 'https://example.org/public'), false);
});
