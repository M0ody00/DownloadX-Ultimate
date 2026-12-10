import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBatchPlan,runBatch} from './plan.mjs';

test('signed URLs and credentials never appear in batch error summaries',async()=>{
 const url='https://example.org/file.zip?token=VERYPRIVATE';
 const plan=createBatchPlan([url],{root:'/tmp/dx-v6-secret-batch'});
 const result=await runBatch(plan,{downloader:async()=>{
  throw new Error(`403 for ${url}, Authorization: Bearer SECRET`);
 }});
 assert.equal(result.failed,1);
 const raw=JSON.stringify(result);
 assert.ok(raw.includes('[URL_REDACTED]'));
 assert.doesNotMatch(raw,/VERYPRIVATE|Bearer SECRET/);
});
