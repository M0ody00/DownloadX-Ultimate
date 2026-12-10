import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {validatePlan,makeInitialState,finishRun,dueJobs,scheduledFilename} from './plan.mjs';
const input={jobs:[{id:'daily',url:'https://example.org/file.zip',directory:os.tmpdir(),filename:'file.zip',at:'2026-12-12T12:00:00Z',maxRuns:1,retryAttempts:2,retryDelayMinutes:3}]};
test('temporary errors schedule retries without consuming a run',()=>{
 const plan=validatePlan(input), state=makeInitialState(plan);
 const item=plan.jobs[0],first=scheduledFilename(item,new Date(state.jobs.daily.slotAt),0);
 finishRun(item,state,new Date('2026-12-12T12:01:00Z'),{success:false,error:'HTTP 503'});
 assert.equal(state.jobs.daily.runs,0);
 assert.equal(state.jobs.daily.failures,1);
 assert.equal(state.jobs.daily.nextAt,'2026-12-12T12:04:00.000Z');
 assert.equal(scheduledFilename(item,new Date(state.jobs.daily.slotAt),0),first);
 assert.equal(dueJobs(plan,state,new Date('2026-12-12T12:02:00Z')).length,0);
 assert.equal(dueJobs(plan,state,new Date('2026-12-12T12:04:00Z')).length,1);
});
test('retry eventually succeeds without duplicate filename and resets failure counter',()=>{
 const plan=validatePlan(input),state=makeInitialState(plan),job=plan.jobs[0];
 finishRun(job,state,new Date('2026-12-12T12:01:00Z'),{success:false});
 finishRun(job,state,new Date('2026-12-12T12:04:00Z'),{success:true});
 assert.equal(state.jobs.daily.runs,1);assert.equal(state.jobs.daily.failures,0);
 assert.equal(state.jobs.daily.status,'finished');
});
test('exhausted retries count a failed scheduled run only once',()=>{
 const plan=validatePlan(input),state=makeInitialState(plan),job=plan.jobs[0];
 for(let i=0;i<3;i++)finishRun(job,state,new Date(Date.parse('2026-12-12T12:01:00Z')+i*180000),{success:false});
 assert.equal(state.jobs.daily.runs,1);assert.equal(state.jobs.daily.status,'finished');
 assert.equal(state.jobs.daily.lastOk,false);
});
test('retry limits are enforced and defaults preserve previous behavior',()=>{
 assert.throws(()=>validatePlan({jobs:[{...input.jobs[0],retryAttempts:999}]}),/Retry attempts/);
 assert.throws(()=>validatePlan({jobs:[{...input.jobs[0],retryDelayMinutes:0}]}),/Retry delay/);
 const x=validatePlan({jobs:[{...input.jobs[0],retryAttempts:undefined}]}),s=makeInitialState(x);
 finishRun(x.jobs[0],s,new Date('2026-12-12T12:01:00Z'),{success:false});
 assert.equal(s.jobs.daily.runs,1);
});
