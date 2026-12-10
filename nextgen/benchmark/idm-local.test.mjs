import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pairedResult,runIdmBenchmark} from './idm-local.mjs';
test('paired evidence requires five alternating rounds and verified matching bytes and hashes',()=>{
 const sha='a'.repeat(64),bytes=1048576,rows=[];
 for(let i=1;i<=5;i++)for(const app of i%2?['IDM','DownloadX']:['DownloadX','IDM'])rows.push({round:i,app,bytes,sha256:sha,verified:true,seconds:app==='IDM'?2:1});
 assert.equal(pairedResult(rows,bytes,sha).ratio,2);
 assert.throws(()=>pairedResult(rows.slice(0,4),bytes,sha));
 assert.throws(()=>pairedResult(rows.map((r,i)=>i===0?{...r,verified:false}:r),bytes,sha));
});
test('actual IDM benchmark is never invoked without explicit run flag',async()=>{await assert.rejects(runIdmBenchmark({run:false}),/WINDOWS_EXPLICIT_RUN_REQUIRED/);});
