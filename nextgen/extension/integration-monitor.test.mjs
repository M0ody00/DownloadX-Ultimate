import test from 'node:test';
import assert from 'node:assert/strict';
import {IntegrationMonitor,normalizeHost,trustedExtensionPage} from './mv3/integration-monitor.mjs';
function ev(){const fn=[];return {addListener:f=>fn.push(f),emit:v=>fn.forEach(f=>f(v))}}
function fixture(mode='good'){
 let probes=0,disconnects=0;
 const api={runtime:{lastError:null,getURL:p=>'chrome-extension://dx/'+p,connectNative:()=>{
  probes++;const onMessage=ev(),onDisconnect=ev();
  return {onMessage,onDisconnect,disconnect(){disconnects++},postMessage:m=>{
   assert.deepEqual(Object.keys(m).sort(),['action','schema','token']);assert.equal(m.action,'health');
   if(mode==='good')queueMicrotask(()=>onMessage.emit({state:'health',token:m.token,ok:true,protocol:1,version:'0.5.0',nodeMajor:22}));
   if(mode==='wrong')queueMicrotask(()=>onMessage.emit({state:'health',token:'wrong',ok:true,protocol:1,nodeMajor:22}));
   if(mode==='disconnect')queueMicrotask(()=>onDisconnect.emit());
  }};
 }},downloads:{search:async()=>[
 {id:1,filename:'C:\\Users\\Test\\a.zip',state:'in_progress',bytesReceived:3,totalBytes:9,url:'https://example.org/?secret=1'},
 {id:2,filename:'/tmp/b.zip',state:'interrupted',paused:false,totalBytes:8},
 {id:3,incognito:true,url:'https://private.example'}]},
 storage:{session:{get:async()=>({takeover_status_2:{state:'complete',bytes:8,totalBytes:8,filename:'/tmp/b.zip'}})}}};
 return {api,probes:()=>probes,disconnects:()=>disconnects};
}
test('native health validates nonce and protocol and caches results, force reconnect really probes',async()=>{
 const f=fixture(),m=new IntegrationMonitor(f.api);
 const [a,b]=await Promise.all([m.health(),m.health()]);assert.equal(a.connected,true);assert.deepEqual(a,b);assert.equal(f.probes(),1);
 await m.health();assert.equal(f.probes(),1);
 await m.health(true);assert.equal(f.probes(),2);assert.equal(f.disconnects(),2);
});
test('invalid health response and disconnected host do not report connected',async()=>{
 for(const mode of ['wrong','disconnect','timeout']){const f=fixture(mode),m=new IntegrationMonitor(f.api,{timeoutMs:15});assert.equal((await m.health()).connected,false);}
});
test('dashboard exposes only sanitized nonprivate recent browser and native data',async()=>{
 const f=fixture(),m=new IntegrationMonitor(f.api);const q=await m.queue();
 assert.equal(q.length,2);assert.equal(q[0].name,'a.zip');assert.equal(q[1].owner,'DownloadX');assert.equal(q[1].state,'complete');assert.equal(q[1].bytes,8);
 assert.ok(!JSON.stringify(q).includes('secret'));assert.ok(!JSON.stringify(q).includes('private.example'));
});
test('site policy normalizes domain only and privileged requests require extension page',()=>{
 assert.equal(normalizeHost(' .Example.COM '),'.example.com');assert.equal(normalizeHost('example.com:443'),null);assert.equal(normalizeHost('https://example.com'),null);assert.equal(normalizeHost('a..b'),null);
 const {api}=fixture();assert.ok(trustedExtensionPage(api,{url:'chrome-extension://dx/popup.html'}));assert.equal(trustedExtensionPage(api,{url:'https://example.com'}),false);
});
