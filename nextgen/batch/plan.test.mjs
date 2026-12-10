import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { category,safeFilename,createBatchPlan,runBatch } from './plan.mjs';
const root=path.resolve('/tmp/downloadx-batch-tests');
test('batch categorizes common media, documents, archives and others',()=>{
 assert.equal(category('movie.mp4'),'videos');assert.equal(category('paper.pdf'),'documents');
 assert.equal(category('archive.zip'),'archives');assert.equal(category('x.unknown'),'other');
});
test('batch uses Windows-safe names, never allows path traversal or device filenames',()=>{
 assert.equal(safeFilename('NUL.txt'),'_NUL.txt');
 assert.equal(safeFilename('a<b>.mp4'),'a_b_.mp4');
 assert.throws(()=>safeFilename('..'),/INVALID_FILENAME/);
 const plan=createBatchPlan([{url:'https://example.org/files/test.zip',filename:'../evil.exe'}],{root});
 assert.ok(plan.jobs[0].output.startsWith(root));
 assert.ok(!plan.jobs[0].output.includes('evil.exe/'));
});
test('batch blocks credential URLs, FTP and duplicate output names',()=>{
 assert.throws(()=>createBatchPlan(['ftp://example.org/f.zip'],{root}),/UNSAFE_BATCH_URL/);
 assert.throws(()=>createBatchPlan(['https://user:p@example.org/f.zip'],{root}),/UNSAFE_BATCH_URL/);
 assert.throws(()=>createBatchPlan(['https://a.org/file.zip','https://b.org/file.zip'],{root}),/BATCH_OUTPUT_COLLISION/);
});
test('batch deduplicates same URL and prioritizes higher-priority entries',()=>{
 const plan=createBatchPlan([{url:'https://a.org/one.zip',priority:1},
  {url:'https://a.org/one.zip',priority:3},
  {url:'https://a.org/two.pdf',priority:5}],{root});
 assert.equal(plan.jobs.length,2);
 assert.equal(plan.jobs[0].priority,5);
});
test('batch runs bounded concurrent downloads with injected executor and returns detailed summary',async()=>{
 const jobs=[1,2,3,4,5].map(i=>({url:`https://files.example.org/download-${i}.bin`,priority:3}));
 const plan=createBatchPlan(jobs,{root,concurrency:2});
 let active=0,maximum=0;
 const summary=await runBatch(plan,{downloader:async({url})=>{
  active++;maximum=Math.max(maximum,active);await new Promise(r=>setTimeout(r,5));active--;
  if(url.includes('download-3'))throw Error('simulated failure');
  return {bytes:1024};
 }});
 assert.equal(maximum,2);
 assert.equal(summary.completed,4);assert.equal(summary.failed,1);
 assert.equal(summary.results.length,5);
});
test('batch stops launching pending jobs when canceled',async()=>{
 const ctrl=new AbortController();
 const plan=createBatchPlan(['https://a.org/1.zip','https://a.org/2.zip'],{root,concurrency:1});
 const summary=await runBatch(plan,{signal:ctrl.signal,downloader:async()=>{
   ctrl.abort();return {bytes:100};
 }});
 assert.equal(summary.results.length,1);
});
