import test from 'node:test';
import assert from 'node:assert/strict';
import { localBenchmark, median, compareWithIdm } from './measure.mjs';

test('median deterministic for odd and even measurements', () => {
  assert.equal(median([3,2,5]),3);assert.equal(median([5,1,2,4]),3);
  assert.throws(()=>median([]));assert.throws(()=>median([-1,1]));
});
test('comparative claims require matching file SHA256, byte size and measured rounds', () => {
  const h='f'.repeat(64);
  const ours={bytes:2048,sourceSha256:h,rounds:[{mibps:20},{mibps:18}]};
  const idm={bytes:2048,sourceSha256:h,rounds:[{mibps:10},{mibps:11}]};
  assert.equal(compareWithIdm(ours,idm).ratio,Number((19/10.5).toFixed(3)));
  assert.throws(()=>compareWithIdm(ours,{...idm,bytes:2049}),/NOT_COMPARABLE/);
  assert.throws(()=>compareWithIdm(ours,{...idm,sourceSha256:'e'.repeat(64)}),/NOT_COMPARABLE/);
});
test('local benchmark runs fixed and adaptive engine safely and checks both outputs', async () => {
  const report=await localBenchmark({bytes:320*1024,rounds:1,concurrency:3});
  assert.equal(report.method,'local-loopback-fixture');
  assert.equal(report.variants.fixed.rounds.length,1);
  assert.equal(report.variants.adaptive.rounds.length,1);
  assert.ok(report.variants.fixed.rounds[0].sha256Verified);
  assert.ok(report.variants.adaptive.rounds[0].sha256Verified);
  assert.ok(report.protocols.every(x=>x==='HTTP/1.1'));
});

test('benchmark alternates variants and reports process resources with verified hashes', async () => {
 const report=await localBenchmark({bytes:320*1024,rounds:2,concurrency:3});
 assert.deepEqual(report.executionOrder,['fixed','adaptive','adaptive','fixed']);
 for(const variant of Object.values(report.variants)){
  assert.equal(variant.rounds.length,2);
  for(const r of variant.rounds){
   assert.ok(r.sha256Verified);
   assert.ok(Number.isFinite(r.processCpuMs)&&r.processCpuMs>=0);
   assert.ok(r.processRssBytesAfterTransfer>0);
  }
 }
});
