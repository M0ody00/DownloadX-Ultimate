import test from 'node:test';
import assert from 'node:assert/strict';
import {MediaBridge} from './mv3/media-bridge.mjs';
function fixture(){
 const messages=[],session={},ports=[];
 const event=()=>{const f=[];return {addListener:fn=>f.push(fn),emit:value=>f.forEach(fn=>fn(value))}};
 const api={runtime:{lastError:null,connectNative:()=>{
  const port={onMessage:event(),onDisconnect:event(),postMessage(m){messages.push(m);if(m.action==='media-catalog')queueMicrotask(()=>port.onMessage.emit({token:m.token,state:'media-catalog',result:{formats:[{id:'720',height:720,kind:'combined'}]}}));},disconnect(){port.onDisconnect.emit();}};
  ports.push(port);return port;
 }},storage:{session:{set:async data=>Object.assign(session,data)}}};
 return {bridge:new MediaBridge(api),messages,session,ports};
}
test('media selection binds to tab, catalog and exact format; native completion updates status',async()=>{
 const f=fixture(),r=await f.bridge.catalog('https://example.test/video',7);
 assert.equal(r.ok,true);
 assert.equal((await f.bridge.download(r.selection,'1080',7,async()=>true)).ok,false);
 assert.equal((await f.bridge.download(r.selection,'720',8,async()=>true)).ok,false);
 assert.equal((await f.bridge.download(r.selection,'720',7,async()=>false)).ok,false);
 const d=await f.bridge.download(r.selection,'720',7,async()=>true);assert.equal(d.ok,true);
 const sent=f.messages.at(-1);assert.equal(sent.action,'media-download');assert.equal(sent.formatId,'720');
 f.ports.at(-1).onMessage.emit({token:sent.token,state:'media-progress',percent:63});assert.equal(f.session.dx_media_job.percent,63);
 f.ports.at(-1).onMessage.emit({token:sent.token,state:'media-complete',result:{files:[{name:'video.mp4',bytes:4}]}});
 assert.equal(f.session.dx_media_job.state,'complete');assert.equal(f.session.dx_media_job.percent,100);
 assert.ok(!JSON.stringify(f.session).includes('example.test'));assert.equal(f.bridge.jobs.size,0);
});
test('navigation invalidates catalog',async()=>{
 const f=fixture(),r=await f.bridge.catalog('https://example.test/video',7);
 f.bridge.clearTab(7);assert.equal((await f.bridge.download(r.selection,'720',7,async()=>true)).ok,false);
});
