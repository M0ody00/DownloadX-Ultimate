import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
const base=path.join(path.dirname(fileURLToPath(import.meta.url)),'firefox');
const manifest=JSON.parse(await fs.readFile(path.join(base,'manifest.json'),'utf8'));
const code=await fs.readFile(path.join(base,'background.js'),'utf8');
function event(){const callbacks=[];return {addListener:f=>callbacks.push(f),trigger:async(...args)=>Promise.all(callbacks.map(f=>f(...args)))};}
function testBrowser(settings={}){
 const e=Object.fromEntries(['downloadChanged','download','installed','startup','messages','context','storage','requests','tabs'].map(k=>[k,event()]));
 const sent=[],sessionDownloads=[],downloadItems=new Map(),state={autoCapture:true,excludedHosts:[],language:'ar',...settings};
 const b={
  runtime:{id:'dx-test',onInstalled:e.installed,onStartup:e.startup,onMessage:e.messages,sendNativeMessage:async(host,message)=>{sent.push({host,message});return {ok:true};}},
  downloads:{onCreated:e.download,onChanged:e.downloadChanged,search:async ({id})=>downloadItems.has(id)?[downloadItems.get(id)]:[],download:async o=>{sessionDownloads.push(o);return 99;},cancel:()=>{throw Error('Browser original download must never be canceled');}},
  contextMenus:{onClicked:e.context,removeAll:async()=>{},create:()=>{},update:async()=>{}},
  storage:{local:{get:async()=>state,set:async changes=>Object.assign(state,changes)},onChanged:e.storage},
  webRequest:{onCompleted:e.requests},tabs:{onRemoved:e.tabs}
 };
 const logs=[];
 vm.runInNewContext(code,{browser:b,URL,Date,console:{warn:s=>logs.push(s)},Map,Set,String,Array,Number}, {timeout:1500});
 return {e,sent,logs,state,sessionDownloads,downloadItems};
}
test('Firefox MV3 has background scripts (not unsupported service_worker), native message permission and unique ID',()=>{
 assert.equal(manifest.manifest_version,3);
 assert.deepEqual(manifest.background.scripts,['background.js']);
 assert.equal(manifest.background.service_worker,undefined);
 assert.ok(manifest.permissions.includes('nativeMessaging'));
 assert.ok(manifest.browser_specific_settings.gecko.id.includes('@'));
 assert.ok(!manifest.permissions.includes('cookies'));
});
test('recognized download is forwarded once and browser download is not canceled',async()=>{
 const b=testBrowser();
 await b.e.download.trigger({id:221,url:'https://files.example.org/file.zip',mime:'application/zip'});
 await b.e.download.trigger({id:221,url:'https://files.example.org/file.zip',mime:'application/zip'});
 assert.equal(b.sent.length,1);
 assert.equal(b.sent[0].message.type,'capture');
});
test('Firefox respects site exclusions, non-HTTP protocols, disabled capture, and blocks embedded credentials',async()=>{
 const b=testBrowser({excludedHosts:['.private.example.org']});
 await b.e.download.trigger({id:1,url:'https://files.private.example.org/private.zip'});
 await b.e.download.trigger({id:2,url:'ftp://example.com/file.zip'});
 await b.e.download.trigger({id:3,url:'https://user:password@example.org/file.zip'});
 assert.equal(b.sent.length,0);
 b.state.autoCapture=false;
 await b.e.download.trigger({id:4,url:'https://public.example.org/file.zip'});
 assert.equal(b.sent.length,0);
});
test('Firefox media observation is bounded to 30 links and respects tab removal',async()=>{
 const b=testBrowser();
 for(let i=0;i<45;i++)await b.e.requests.trigger({tabId:5,url:`https://public.example.org/${i}.mp4`});
 const result=await b.e.messages.trigger({type:'media',tabId:5});
 assert.equal(result[0].urls.length,30);
 assert.equal(result[0].urls[0],'https://public.example.org/44.mp4');
 await b.e.tabs.trigger(5);
 const missing=await b.e.messages.trigger({type:'media',tabId:5});
 assert.equal(missing[0].urls.length,0);
});
test('manual context capture sends a native request without canceling the browser download',async()=>{
 const b=testBrowser();
 await b.e.context.trigger({menuItemId:'downloadx-link',linkUrl:'https://files.example.org/app.exe'});
 await new Promise(resolve=>setImmediate(resolve));
 // Native host handoff is user-initiated, no cancel path exists.
 assert.equal(b.sent.length,1);
 assert.equal(b.sent[0].message.source,'firefox-context');
});

test('Firefox explicit session download stays in browser and rejects private or non-default containers',async()=>{
 const b=testBrowser();
 const item={menuItemId:'downloadx-session',linkUrl:'https://files.example.org/private.zip'};
 await b.e.context.trigger(item,{cookieStoreId:'firefox-default'});
 await b.e.context.trigger(item,{cookieStoreId:'firefox-container-1'});
 await b.e.context.trigger(item,{incognito:true});
 await b.e.download.trigger({id:99,url:item.linkUrl,byExtensionId:'dx-test'});
 assert.equal(b.sessionDownloads.length,1);
 assert.equal(b.sessionDownloads[0].url,item.linkUrl);
 assert.equal(b.sessionDownloads[0].saveAs,true);
 assert.equal(b.sent.length,0);
});

test('Firefox completed session sends only local receipt fields to separate native host',async()=>{
 const b=testBrowser();
 b.downloadItems.set(99,{id:99,byExtensionId:'dx-test',state:'complete',fileSize:10,filename:'C:\\Downloads\\file.zip',
   startTime:'2026-01-01T00:00:00Z',url:'https://example.org/file?secret=private'});
 await b.e.downloadChanged.trigger({id:99,state:{current:'complete'}});
 assert.equal(b.sent.length,1);
 assert.equal(b.sent[0].host,'com.downloadx.session');
 assert.equal(b.sent[0].message.browser,'firefox');
 assert.equal(b.sent[0].message.bytes,10);
 assert.equal(b.sent[0].message.url,undefined);
});
