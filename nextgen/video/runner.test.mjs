import { test } from 'node:test';
import assert from 'node:assert/strict';
import {executeBounded} from './runner.mjs';

test('video tool runner invokes an absolute executable without shell',async()=>{
  const result=await executeBounded({exe:process.execPath,args:['-e','process.stdout.write(JSON.stringify(process.argv.slice(1)))','value with spaces','$(touch /tmp/not-executed)']});
  const args=JSON.parse(result.stdout);
  assert.deepEqual(args,['value with spaces','$(touch /tmp/not-executed)']);
});

test('video tool runner propagates program failure safely',async()=>{
  await assert.rejects(executeBounded({exe:process.execPath,args:['-e','process.exit(9)']}),/VIDEO_TOOL_EXIT_9/);
});

test('video worker cancellation terminates spawned child',async()=>{
  const controller=new AbortController();
  const promise=executeBounded({exe:process.execPath,args:['-e','setInterval(()=>{},200)']},{signal:controller.signal});
  setTimeout(()=>controller.abort(),100);
  await assert.rejects(promise,/VIDEO_CANCELED/);
});

test('missing executable and invalid timeout are rejected',async()=>{
  await assert.rejects(executeBounded({exe:'/no/such/exe',args:[]}),/ENOENT/);
  await assert.rejects(executeBounded({exe:process.execPath,args:[]},{timeoutMs:0}),/VIDEO_TIMEOUT_INVALID/);
});

test('video runner progress UI never receives signed URLs or raw diagnostic tokens',async()=>{
 const events=[];
 const script="console.log('[download] 42.6% of 30MiB');console.error('https://example.org/video?token=SECRET');";
 const result=await executeBounded({exe:process.execPath,args:['-e',script]}, {onOutput:e=>events.push(e)});
 assert.ok(events.some(e=>e.state==='download'&&e.percent===42.6));
 assert.ok(events.some(e=>e.state==='tool-diagnostic'));
 assert.doesNotMatch(JSON.stringify(events),/SECRET|token=/);
 // Raw results are retained only in-process for caller inspection; do not log them.
 assert.match(result.stderr,/SECRET/);
});
