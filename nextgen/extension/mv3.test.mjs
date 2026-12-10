import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),'mv3');
function event(){const listeners=[];return {addListener:f=>listeners.push(f),trigger:(...args)=>Promise.all(listeners.map(f=>f(...args)))};}
function stubChrome(initial={}){
 const listeners={};for(const key of ['downloadChanged','downloads','onInstalled','onStartup','onMessage','context','storage','requests','tabs'])listeners[key]=event();
 const sent=[],sessionDownloads=[],downloadItems=new Map();const saved={autoCapture:true,excludedHosts:[],language:'ar',...initial};
 const session=new Map();let canceled=0;
 globalThis.chrome={
  runtime:{id:'dx-test',onInstalled:listeners.onInstalled,onStartup:listeners.onStartup,onMessage:listeners.onMessage,lastError:null,
   sendNativeMessage:(host,message,cb)=>{sent.push({host,message});cb({ok:true});}},
  downloads:{onCreated:listeners.downloads,onChanged:listeners.downloadChanged,search:async ({id})=>downloadItems.has(id)?[downloadItems.get(id)]:[],download:async o=>{sessionDownloads.push(o);return 99;},cancel:()=>{canceled++}},
  contextMenus:{onClicked:listeners.context,removeAll:async()=>{},create:()=>{},update:(_id,_data,cb)=>cb?.()},
  storage:{local:{get:async d=>({...d,...saved}),set:async v=>Object.assign(saved,v)},
    session:{get:async key=>({[key]:session.get(key)}),set:async data=>{for(const [k,v] of Object.entries(data))session.set(k,v);},remove:async key=>session.delete(key)},
    onChanged:listeners.storage},
  webRequest:{onCompleted:listeners.requests},
  tabs:{onRemoved:listeners.tabs},
 };
 return {listeners,sent,saved,session,sessionDownloads,downloadItems,getCanceled:()=>canceled};
}

const manifest=JSON.parse(await fs.readFile(path.join(dir,'manifest.json'),'utf8'));
test('extension candidate is self-contained MV3, uses local module, and has no cookie permission',async()=>{
 assert.equal(manifest.manifest_version,3);
 assert.equal(manifest.background.service_worker,'background.js');
 assert.ok(!manifest.permissions.includes('cookies'));
 const source=await fs.readFile(path.join(dir,'background.js'),'utf8');
 assert.match(source,/from '\.\/capture-policy\.mjs'/);
 assert.ok((await fs.stat(path.join(dir,'capture-policy.mjs'))).isFile());
});

test('recognized download is handed to DownloadX and original browser download remains',async()=>{
 const stub=stubChrome();await import(pathToFileURL(path.join(dir,'background.js')).href+'?test1');
 await stub.listeners.downloads.trigger({id:701,url:'https://files.example.net/test.zip',mime:'application/zip'});
 assert.equal(stub.sent.length,1);
 assert.equal(stub.sent[0].message.type,'capture');
 assert.equal(stub.getCanceled(),0);
 await stub.listeners.downloads.trigger({id:701,url:'https://files.example.net/test.zip',mime:'application/zip'});
 assert.equal(stub.sent.length,1,'duplicate browser event must not duplicate capture');
});

test('blocked host and non-HTTP data URLs cannot be captured',async()=>{
 const stub=stubChrome({excludedHosts:['.secure.example.org']});
 await import(pathToFileURL(path.join(dir,'background.js')).href+'?test2');
 await stub.listeners.downloads.trigger({id:732,url:'https://my.secure.example.org/backup.zip'});
 await stub.listeners.downloads.trigger({id:733,url:'data:application/octet-stream;base64,AA=='});
 assert.equal(stub.sent.length,0);
});

test('browser media observation stores only direct URLs, bounded per tab',async()=>{
 const stub=stubChrome();await import(pathToFileURL(path.join(dir,'background.js')).href+'?test3');
 await stub.listeners.requests.trigger({tabId:5,url:'https://example.net/asset.mp4'});
 assert.deepEqual(stub.session.get('media_5'),['https://example.net/asset.mp4']);
 await stub.listeners.requests.trigger({tabId:5,url:'blob:https://example.net/asset'});
 assert.equal(stub.session.get('media_5').length,1);
 await stub.listeners.tabs.trigger(5);
 assert.equal(stub.session.has('media_5'),false);
});

test('explicit signed-in session uses browser-owned HTTPS download and does not recapture itself',async()=>{
 const stub=stubChrome({excludedHosts:['.blocked.example']});
 await import(pathToFileURL(path.join(dir,'background.js')).href+'?session');
 await stub.listeners.context.trigger({menuItemId:'downloadx-session',linkUrl:'https://files.example/a.zip'},{incognito:false});
 assert.deepEqual(stub.sessionDownloads,[{url:'https://files.example/a.zip',saveAs:true,conflictAction:'uniquify'}]);
 await stub.listeners.context.trigger({menuItemId:'downloadx-session',linkUrl:'http://files.example/a.zip'},{});
 await stub.listeners.context.trigger({menuItemId:'downloadx-session',linkUrl:'https://files.example/a.zip'},{incognito:true});
 await stub.listeners.context.trigger({menuItemId:'downloadx-session',linkUrl:'https://x.blocked.example/a.zip'},{});
 await stub.listeners.downloads.trigger({id:99,url:'https://files.example/a.zip',byExtensionId:'dx-test'});
 assert.equal(stub.sessionDownloads.length,1);assert.equal(stub.sent.length,0);assert.equal(stub.getCanceled(),0);
});

test('native session receipt is sent only for completed own downloads and contains no URL or session secrets',async()=>{
 const stub=stubChrome();
 await import(pathToFileURL(path.join(dir,'background.js')).href+'?receipt');
 const item={id:99,byExtensionId:'dx-test',state:'complete',exists:true,fileSize:7,filename:'C:\\Downloads\\file.zip',
   startTime:'2026-01-01T00:00:00Z',url:'https://example.org/file?secret=private'};
 stub.downloadItems.set(99,{...item,state:'in_progress'});
 await stub.listeners.downloadChanged.trigger({id:99,state:{current:'complete'}});
 assert.equal(stub.sent.length,0);
 stub.downloadItems.set(99,item);
 await stub.listeners.downloadChanged.trigger({id:99,state:{current:'complete'}});
 assert.equal(stub.sent.length,1);assert.equal(stub.sent[0].host,'com.downloadx.session');
 assert.deepEqual(Object.keys(stub.sent[0].message).sort(),['browser','bytes','downloadId','filename','schema','startTime','type']);
 stub.downloadItems.set(100,{...item,id:100,byExtensionId:'different'});
 await stub.listeners.downloadChanged.trigger({id:100,state:{current:'complete'}});
 assert.equal(stub.sent.length,1);
});
