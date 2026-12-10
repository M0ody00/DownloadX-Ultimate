import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import {saveSchedulerState,loadSchedulerState,validateSchedulerState} from './state-store.mjs';
import {makeInitialState,validatePlan} from './plan.mjs';
const cfg={jobs:[{id:'test',url:'https://example.org/abc.zip',directory:os.tmpdir(),filename:'abc.zip',at:'2026-12-12T09:00:00Z'}]};
const plan=validatePlan(cfg);
const directory=()=>fs.mkdtemp(path.join(os.tmpdir(),'dx-state-v7-'));

test('atomic state file can be written repeatedly despite old leftover .swap-PID file',async()=>{
 const dir=await directory();const file=path.join(dir,'sched.state.json');
 try{
  await fs.writeFile(file+'.swap-'+process.pid,'leftover from crash');
  const state=makeInitialState(plan);
  await saveSchedulerState(file,state);
  const updated=makeInitialState(plan);updated.jobs.test.runs=1;updated.jobs.test.status='finished';
  updated.jobs.test.nextAt=null;updated.jobs.test.slotAt=null;
  await saveSchedulerState(file,updated);
  assert.equal((await loadSchedulerState(file,plan,makeInitialState)).jobs.test.runs,1);
  assert.equal(await fs.readFile(file+'.swap-'+process.pid,'utf8'),'leftover from crash');
  assert.equal((await fs.readdir(dir)).length,2);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('malformed scheduler state fails closed without replacing or deleting its content',async()=>{
 const dir=await directory();const file=path.join(dir,'sched.state.json');
 try{
  await fs.writeFile(file,'{"not":"a valid state"}');
  await assert.rejects(loadSchedulerState(file,plan,makeInitialState),/STATE_INVALID/);
  assert.equal(await fs.readFile(file,'utf8'),'{"not":"a valid state"}');
  const broken=makeInitialState(plan);broken.jobs.test.runs=-999;
  await fs.writeFile(file,JSON.stringify(broken));
  await assert.rejects(loadSchedulerState(file,plan,makeInitialState),/STATE_CORRUPT/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('missing scheduler state initializes cleanly and checks prior interrupted running jobs',async()=>{
 const dir=await directory();const file=path.join(dir,'fresh.json');
 try{
  const initial=await loadSchedulerState(file,plan,makeInitialState);
  assert.equal(initial.jobs.test.status,'scheduled');
  initial.jobs.test.status='running';
  validateSchedulerState(plan,initial);
  await saveSchedulerState(file,initial);
  assert.equal((await loadSchedulerState(file,plan,makeInitialState)).jobs.test.status,'running');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
