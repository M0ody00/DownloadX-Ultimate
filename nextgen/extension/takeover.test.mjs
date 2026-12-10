import test from 'node:test';
import assert from 'node:assert/strict';
import {TakeoverCoordinator,matchIdentity,observedIdentity} from './mv3/takeover.mjs';
const url='https://files.example.test/archive.zip';
const headers={etag:'"fixture-v1"','content-length':'524288','content-type':'application/zip','content-disposition':'attachment; filename="archive.zip"'};
const event={method:'GET',statusCode:200,url,responseHeaders:Object.entries(headers).map(([name,value])=>({name,value}))};
function hook(){const callbacks=[];return {addListener:f=>callbacks.push(f),fire:async(...args)=>{for(const f of callbacks)await f(...args)}};}
function fixture(){
 const item={id:17,url,totalBytes:524288,state:'in_progress',paused:false,danger:'safe',mime:'application/zip',filename:'C:\\Downloads\\archive.zip',startTime:'2026-01-01T00:00:00Z'};
 const events=[],local={},session={},posted=[],port={onMessage:hook(),onDisconnect:hook(),postMessage:m=>posted.push(m),disconnect:()=>events.push('disconnect')};
 const storage=map=>({get:async k=>k===null?{...map}:{[k]:map[k]},set:async v=>Object.assign(map,v),remove:async k=>delete map[k]});
 const api={runtime:{connectNative:()=>port,lastError:null},downloads:{search:async()=>[{...item}],pause:async()=>{events.push('pause');item.paused=true},resume:async()=>{events.push('resume');item.paused=false},cancel:async()=>{events.push('cancel');item.state='interrupted';item.paused=false}},storage:{local:storage(local),session:storage(session)}};
 const c=new TakeoverCoordinator(api,{readyTimeoutMs:1000,progressTimeoutMs:1000});c.observe(event);
 return {c,item,port,events,local,session,posted,api};
}
async function ready(f){await f.c.start(17);const token=f.posted[0].token;
 await f.port.onMessage.fire({state:'ready',token,bytes:524288,etag:'"fixture-v1"'});return token;}
test('takeover identity rejects POST, weak validators, encoded response, unsafe downloads and ambiguous matches',()=>{
 const v=observedIdentity(event);assert.ok(v);
 for(const e of [{...event,method:'POST'},{...event,responseHeaders:event.responseHeaders.map(h=>h.name==='etag'?{...h,value:'W/"x"'}:h)},{...event,responseHeaders:[...event.responseHeaders,{name:'content-encoding',value:'gzip'}]}])assert.equal(observedIdentity(e),null);
 const f=fixture();assert.ok(matchIdentity(f.item,[v]));
 assert.equal(matchIdentity({...f.item,danger:'dangerous'},[v]),null);
 assert.equal(matchIdentity(f.item,[v,{...v,etag:'"other"'}]),null);
});
test('verified completion alone cancels paused browser; lease is saved before pause and cleared',async()=>{
 const f=fixture();const token=await ready(f);
 assert.deepEqual(f.events,['pause']);assert.equal(f.posted.at(-1).action,'start');
 assert.equal(f.local.takeover_lease_17.startTime,f.item.startTime);
 await f.port.onMessage.fire({state:'progress',token,bytes:131072});
 assert.equal(f.session.takeover_status_17.bytes,131072);assert.deepEqual(f.events,['pause']);
 await f.port.onMessage.fire({state:'complete',token,verified:true,bytes:524288,etag:'"fixture-v1"',sha256:'a'.repeat(64),filename:'C:\\DownloadX\\archive.zip'});
 assert.deepEqual(f.events,['pause','cancel','disconnect']);assert.equal(f.local.takeover_lease_17,undefined);
 assert.equal(f.session.takeover_status_17.state,'complete');
});
test('unverified result, native disconnect and explicit browser choice resume original transfer',async()=>{
 for(const how of ['bad-proof','disconnect','stop']){
  const f=fixture(),token=await ready(f);
  if(how==='bad-proof')await f.port.onMessage.fire({state:'complete',token,verified:false,bytes:524288,etag:'"fixture-v1"'});
  else if(how==='disconnect')await f.port.onDisconnect.fire();
  else await f.c.stop(17);
  assert.deepEqual(f.events,['pause','resume','disconnect']);
  assert.equal(f.local.takeover_lease_17,undefined);assert.equal(f.session.takeover_status_17.state,'browser-fallback');
 }
});
test('host missing and unknown identity do not pause, cancel, or replay download',async()=>{
 const f=fixture();delete f.api.runtime.connectNative;
 const r=await f.c.start(17);assert.equal(r.state,'browser-fallback');assert.deepEqual(f.events,[]);
});
test('crash recovery resumes only the same original browser download',async()=>{
 const f=fixture();f.item.paused=true;f.local.takeover_lease_17={id:17,startTime:f.item.startTime,at:0};
 await f.c.recover();assert.deepEqual(f.events,['resume']);assert.equal(f.local.takeover_lease_17,undefined);
 f.item.paused=true;f.local.takeover_lease_17={id:17,startTime:'other',at:0};
 await f.c.recover();assert.deepEqual(f.events,['resume']);assert.equal(f.item.paused,true);
});

test('direct file without Content-Disposition is eligible only with strong identity and recognized file type',()=>{
 const h=event.responseHeaders.filter(x=>x.name!=='content-disposition');
 assert.ok(observedIdentity({...event,responseHeaders:h}));
 assert.equal(observedIdentity({...event,url:'https://example.test/navigation',responseHeaders:h}),null);
 const f=fixture();f.c.observe({...event,method:'POST'});assert.equal(matchIdentity(f.item,f.c.observed),null);
});
test('native concurrency limit preserves additional browser downloads without pausing',async()=>{
 const f=fixture();f.c.maxActive=1;f.c.active.set(99,{});const r=await f.c.start(17);
 assert.equal(r.state,'browser-fallback');assert.equal(f.session.takeover_status_17.reason,'native-capacity');assert.deepEqual(f.events,[]);
});
