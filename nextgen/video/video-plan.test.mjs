import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { planVideoCommand } from './video-plan.mjs';
const base = { url: 'https://example.org/authorized-video?id=42', directory: os.tmpdir(),
  ytDlp: path.join(os.tmpdir(), 'yt-dlp.exe'), ffmpegDirectory: os.tmpdir() };
test('best video/audio chooses safe no-overwrite options', () => {
  const cmd = planVideoCommand(base);
  assert.equal(cmd.args.includes('--no-overwrites'), true);
  assert.equal(cmd.args.includes('--merge-output-format'), true);
  assert.equal(cmd.args.at(-1), base.url);
});
test('choose 720p quality and audio-only modes', () => {
  const v = planVideoCommand({ ...base, quality: '720' });
  assert.ok(v.args.join(' ').includes('height<=720'));
  const a = planVideoCommand({ ...base, quality: 'audio' });
  assert.ok(a.args.includes('--audio-format'));
});
test('format inspection does not request media download', () => {
  const v = planVideoCommand({ ...base, mode: 'analyze' });
  assert.equal(v.args.includes('--list-formats'), true);
  assert.equal(v.args.includes('--merge-output-format'), false);
});
test('rejects URL schemes and unknown presets', () => {
  assert.throws(() => planVideoCommand({ ...base, url: 'file:///secret' }));
  assert.throws(() => planVideoCommand({ ...base, quality: '1' }));
});
