import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SharedBandwidthLimiter} from '../lib/bandwidth.mjs';
import {createBatchPlan,runBatch} from '../../batch/plan.mjs';

test('shared limiter serializes byte budgets for concurrent downloads',async()=>{
 let clock=0;const calls=[];
 const limiter=new SharedBandwidthLimiter(100,{clock:()=>clock,wait:async(ms)=>{calls.push(ms);}});
 await Promise.all([limiter.consume(100),limiter.consume(200),limiter.consume(50)]);
 assert.deepEqual(calls,[1000,3000,3500]);
 assert.equal(limiter.reservedBytes,350);
});
test('global limiter bounds inputs and handles cancellation',async()=>{
 assert.throws(()=>new SharedBandwidthLimiter(0),/INVALID_SHARED/);
 const limiter=new SharedBandwidthLimiter(1024);
 const canceled=new AbortController();canceled.abort();
 await assert.rejects(limiter.consume(1,canceled.signal),/Canceled/);
 await assert.rejects(limiter.consume(128*1024*1024+1),/INVALID_RATE_LIMIT/);
});
test('global speed limit is shared across every batch job',async()=>{
 const root='/tmp/downloadx-bandwidth-tests';
 assert.throws(()=>createBatchPlan([], {root,globalSpeedLimitKBps:-1}),/INVALID_GLOBAL/);
 const plan=createBatchPlan(['https://example.com/one.zip','https://example.com/two.zip'],
   {root,globalSpeedLimitKBps:512,concurrency:2});
 const observed=[];
 const result=await runBatch(plan,{downloader:async({rateLimiter})=>{
   observed.push(rateLimiter);return {bytes:200};
 }});
 assert.equal(result.completed,2);
 assert.ok(observed[0] instanceof SharedBandwidthLimiter);
 assert.equal(observed[0],observed[1]);
 assert.equal(observed[0].rate,512*1024);
});
