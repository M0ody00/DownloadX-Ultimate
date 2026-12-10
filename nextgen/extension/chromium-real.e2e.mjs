// Optional, real isolated Chromium browser test. It never opens a user browser profile.
// Requires an installed Chromium. No native host is installed: original browser file must survive.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';

const delay=ms=>new Promise(r=>setTimeout(r,ms));
const extensionDirectory=path.join(path.dirname(fileURLToPath(import.meta.url)),'mv3');
class CDP {
 constructor(ws){this.ws=ws;this.id=0;this.pending=new Map();ws.addEventListener('message',event=>{
  let msg;try{msg=JSON.parse(String(event.data))}catch{return;}
  if(!msg.id)return;const q=this.pending.get(msg.id);if(!q)return;
  this.pending.delete(msg.id);
  if(msg.error)q.reject(Error(msg.error.message));else q.resolve(msg.result);
 });}
 send(method,params={},sessionId){
  if(this.ws.readyState!==WebSocket.OPEN)return Promise.reject(Error('CHROME_CDP_DISCONNECTED'));
  const id=++this.id;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CHROME_CDP_TIMEOUT '+method))},14000);
   this.pending.set(id,{resolve:result=>{clearTimeout(timer);resolve(result)},reject:error=>{clearTimeout(timer);reject(error)}});
   this.ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));
  });
 }
 close(){for(const wait of this.pending.values())wait.reject(new Error('CDP_DISCONNECTED'));this.pending.clear();this.ws.close();}
}
async function connectBrowser(port,target){
 const ws=new WebSocket(`ws://127.0.0.1:${port}${target}`);
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('CHROME_CDP_CONNECT_TIMEOUT')),10000);
  ws.addEventListener('open',()=>{clearTimeout(timer);resolve()}, {once:true});
  ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CHROME_CDP_CONNECT_ERROR'))},{once:true});
 });
 return new CDP(ws);
}
export async function runRealChromiumTest({chromium=process.env.CHROMIUM_BINARY||'/usr/bin/chromium'}={}){
 if(!fsSync.existsSync(chromium))throw new Error('CHROMIUM_NOT_INSTALLED');
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'downloadx-chromium-real-'));
 const profile=path.join(temp,'profile');const downloads=path.join(temp,'download');
 await fs.mkdir(downloads,{recursive:true});
 const filename='DownloadX-real-browser-QA.zip';
 const content=crypto.randomBytes(512*1024);
 const takeoverContent=Buffer.alloc(2*1024*1024,0x58),takeoverName='DownloadX-takeover-QA.txt';
 const nativeRoot=path.join(temp,'native-project'),staged=path.join(nativeRoot,'Source','NextGen');
 await fs.mkdir(path.join(staged,'integration'),{recursive:true});
 await fs.cp(path.join(extensionDirectory,'..','..','engine'),path.join(staged,'engine'),{recursive:true});
 await fs.copyFile(path.join(extensionDirectory,'..','..','integration','takeover-host.mjs'),path.join(staged,'integration','takeover-host.mjs'));
 await fs.writeFile(path.join(nativeRoot,'portable.flag'),'');
 const sessionName='DownloadX-session-QA.txt',sessionData=Buffer.alloc(512*1024,0x41);
 let sessionAuthorized=0,sessionRejected=0;
 const config=path.join(temp,'config');await fs.mkdir(config,{recursive:true});
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){
   res.writeHead(200,{'content-type':'text/html'});
   res.end('<html><body><video id="video" controls preload="none" src="/sample.mp4" style="display:block;width:480px;height:270px"></video><a id="download" download="'+filename+'" href="/'+filename+'">Download</a></body></html>');return;
  }
  if(req.url==='/embedded-player'){res.writeHead(200,{'content-type':'text/html'});res.end('<html><body><video controls preload="none" src="/embedded.mp4" style="display:block;width:240px;height:130px"></video></body></html>');return;}
  if(req.url==='/fixture-login'){
   res.writeHead(200,{'content-type':'text/html','set-cookie':'dx_fixture=authorized; Path=/; HttpOnly; SameSite=Strict'});
   res.end('<html><body><a id="session-link" download="'+sessionName+'" href="/'+sessionName+'?ticket=fixture">Authenticated fixture</a></body></html>');return;
  }
  if(req.url==='/'+sessionName+'?ticket=fixture'){
   if(!String(req.headers.cookie||'').split(/;\s*/).includes('dx_fixture=authorized')){sessionRejected++;res.writeHead(403,{'content-length':'0'});res.end();return;}
   sessionAuthorized++;
   res.writeHead(200,{'content-type':'text/plain','content-length':sessionData.length,etag:'"dx-session-fixture"','content-disposition':'attachment; filename="'+sessionName+'"'});
   let cursor=0;const paced=setInterval(()=>{if(res.destroyed||cursor>=sessionData.length){clearInterval(paced);if(!res.destroyed)res.end();return;}const stop=Math.min(cursor+8192,sessionData.length);res.write(sessionData.subarray(cursor,stop));cursor=stop;},60);
   res.on('close',()=>clearInterval(paced));return;
  }
  if(req.url==='/'+takeoverName){
   const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
   const start=range?Number(range[1]):0,end=range?Number(range[2]):takeoverContent.length-1;
   const headers={'content-type':'text/plain','content-length':end-start+1,etag:'"dx-takeover-browser-fixture"','accept-ranges':'bytes','content-disposition':'attachment; filename="'+takeoverName+'"'};
   if(range)headers['content-range']='bytes '+start+'-'+end+'/'+takeoverContent.length;
   res.writeHead(range?206:200,headers);
   if(req.method==='HEAD'){res.end();return;}
   if(range){res.end(takeoverContent.subarray(start,end+1));return;}
   let cursor=start;const paced=setInterval(()=>{if(res.destroyed||cursor>end){clearInterval(paced);if(!res.destroyed)res.end();return;}const stop=Math.min(cursor+16384,end+1);res.write(takeoverContent.subarray(cursor,stop));cursor=stop;},50);
   res.on('close',()=>clearInterval(paced));return;
  }
  if(req.url==='/' + filename){res.writeHead(200,{'content-type':'application/zip','content-length':content.length});res.end(content);return;}
  res.writeHead(404);res.end();
 });
 const port=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
 let visits=0;server.on('request',()=>visits++);
 let proc,cdp;
 try{
  proc=spawn(chromium,[
   '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
   '--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,
   '--remote-debugging-port=0',`--disable-extensions-except=${extensionDirectory}`,
   `--load-extension=${extensionDirectory}`,'about:blank'
  ],{stdio:'ignore',env:{...process.env,HOME:temp,XDG_CONFIG_HOME:config,CHROME_CONFIG_HOME:config}});
  const active=path.join(profile,'DevToolsActivePort');let raw;
  for(let tries=0;tries<80;tries++){
   if(proc.exitCode!==null)throw new Error('CHROMIUM_EXITED_EARLY');
   try{raw=await fs.readFile(active,'utf8');break}catch{}
   await delay(100);
  }
  if(!raw)throw new Error('CHROMIUM_DEBUG_PORT_NOT_READY');
  const [cdpPort,wsPath]=raw.trim().split('\n');
  cdp=await connectBrowser(cdpPort,wsPath);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true});
  const tab=await cdp.send('Target.createTarget',{url:`http://127.0.0.1:${port}/`});
  const attached=await cdp.send('Target.attachToTarget',{targetId:tab.targetId,flatten:true});
  const session=attached.sessionId;
  await cdp.send('Runtime.enable',{},session);
  async function until(expression,label,tries=80){
   for(let i=0;i<tries;i++){
    const result=await cdp.send('Runtime.evaluate',{expression,returnByValue:true},session);
    if(result.result?.value===true)return;
    await delay(125);
   }
   throw Error(label);
  }
  await until(`(()=>{const b=document.querySelector('#downloadx-smart-media');return !!b&&b.style.display==='block'&&/الفيديو|video/i.test(b.shadowRoot?.querySelector('#downloadx-media-button')?.textContent||'')})()`,'AUTO_VIDEO_BUTTON_MISSING');
  await cdp.send('Runtime.evaluate',{expression:`(()=>{document.querySelector('#video').remove();const a=document.createElement('audio');a.controls=true;a.preload='none';a.src='/sample.mp3';a.style.cssText='display:block;width:320px;height:54px';document.body.prepend(a);})()`},session);
  await until(`(()=>{const b=document.querySelector('#downloadx-smart-media');return !!b&&b.style.display==='block'&&/الصوت|audio/i.test(b.shadowRoot?.querySelector('#downloadx-media-button')?.textContent||'')})()`,'DYNAMIC_AUDIO_BUTTON_MISSING');
  await cdp.send('Runtime.evaluate',{expression:`(()=>{const f=document.createElement('iframe');f.id='embedded-qa';f.src='/embedded-player';f.style.cssText='width:300px;height:180px';document.body.append(f);})()`},session);
  await until(`(()=>{const b=document.querySelector('#embedded-qa')?.contentDocument?.querySelector('#downloadx-smart-media');return !!b&&b.style.display==='block'})()`,'EMBEDDED_MEDIA_BUTTON_MISSING');
  let clicked=false;let lastResult;
  for(let tries=0;tries<50;tries++){
   const result=await cdp.send('Runtime.evaluate',{expression:`(()=>{const a=document.querySelector('#download');if(a){a.click();return true}return false})()` ,returnByValue:true},session);
   lastResult=result;
   if(result.result?.value===true){clicked=true;break;}
   await delay(150);
  }
  if(!clicked){const doc=await cdp.send('Runtime.evaluate',{expression:'JSON.stringify({url:location.href,html:document.body?.innerText.slice(0,2000)})',returnByValue:true},session);throw new Error('CHROMIUM_DOWNLOAD_LINK_NOT_FOUND '+JSON.stringify(lastResult)+' '+JSON.stringify(doc)+' visits='+visits);}
  const output=path.join(downloads,filename);
  for(let tries=0;tries<90;tries++){
   try{if((await fs.stat(output)).size===content.length)break;}catch{}
   await delay(100);
  }
  const disk=await fs.readFile(output);
  if(!disk.equals(content))throw new Error('ORIGINAL_BROWSER_DOWNLOAD_WAS_LOST');
  let targets,dialog;
  for(let tries=0;tries<80;tries++){
   targets=(await cdp.send('Target.getTargets')).targetInfos;
   dialog=targets.find(t=>/chrome-extension:\/\/[^/]+\/download-dialog\.html\?id=\d+$/.test(t.url));
   if(dialog)break;
   await delay(125);
  }
  if(!dialog)throw Error('AUTOMATIC_DOWNLOAD_FILE_INFO_DIALOG_MISSING');
  const dialogAttached=await cdp.send('Target.attachToTarget',{targetId:dialog.targetId,flatten:true});
  let dialogReady=false;
  for(let tries=0;tries<40;tries++){
   const r=await cdp.send('Runtime.evaluate',{expression:`document.querySelector('#filename')?.textContent.includes(${JSON.stringify(filename)})&&!!document.querySelector('#start')`,returnByValue:true},dialogAttached.sessionId);
   if(r.result?.value===true){dialogReady=true;break;}
   await delay(125);
  }
  if(!dialogReady)throw Error('DOWNLOAD_DIALOG_METADATA_MISSING');
  // New Chromium headless builds vary in MV3 service worker lifecycle.
  // Presence of a chrome-extension target is a useful integration signal, not end-to-end capture proof.
  const extensionTarget=targets.filter(x=>(x.url||'').startsWith('chrome-extension://'));
  const extensionId=new URL(dialog.url).hostname;
  const workerTarget=extensionTarget.find(x=>x.type==='service_worker'&&x.url==='chrome-extension://'+extensionId+'/background.js');
  if(!workerTarget)throw Error('DOWNLOADX_SERVICE_WORKER_MISSING');
  if(process.platform==='linux'){
   const nativeWorker=path.join(staged,'integration','takeover-host.mjs');
   const launcher=path.join(nativeRoot,'launch-native');
   const quote=v=>"'"+v.replace(/'/g,"'\\''")+"'";
   await fs.writeFile(launcher,'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(nativeWorker)+'\n',{mode:0o700});
   const manifest={name:'com.downloadx.takeover',description:'DownloadX isolated QA',path:launcher,type:'stdio',allowed_origins:['chrome-extension://'+extensionId+'/']};
   for(const browser of ['google-chrome-for-testing','google-chrome','chromium']){
    const dir=path.join(config,browser,'NativeMessagingHosts');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'com.downloadx.takeover.json'),JSON.stringify(manifest));
   }
   // DIR_USER_NATIVE_MESSAGING resolves against the actual --user-data-dir.
   const profileHosts=path.join(profile,'NativeMessagingHosts');await fs.mkdir(profileHosts,{recursive:true});
   await fs.writeFile(path.join(profileHosts,'com.downloadx.takeover.json'),JSON.stringify(manifest));
   const attach=await cdp.send('Target.attachToTarget',{targetId:workerTarget.targetId,flatten:true});
   const workerSession=attach.sessionId;
   const probe=await cdp.send('Runtime.evaluate',{expression:'chrome.runtime.getManifest().name',returnByValue:true},workerSession);
   if(!String(probe.result?.value).includes('DownloadX'))throw Error('WRONG_EXTENSION_WORKER');
   const health=await cdp.send('Runtime.evaluate',{expression:`new Promise(resolve=>{const token=crypto.randomUUID();let port;try{port=chrome.runtime.connectNative('com.downloadx.takeover');port.onMessage.addListener(m=>{resolve(m);port.disconnect()});port.onDisconnect.addListener(()=>resolve({error:chrome.runtime.lastError?.message||'disconnected'}));port.postMessage({schema:1,action:'health',token});}catch(e){resolve({error:e.message});}setTimeout(()=>resolve({error:'timeout'}),6000)})`,awaitPromise:true,returnByValue:true},workerSession);
   if(health.result?.value?.state!=='health'||health.result?.value?.ok!==true)throw Error('REAL_NATIVE_HEALTH_FAILED '+JSON.stringify(health.result?.value));
   const popupTarget=await cdp.send('Target.createTarget',{url:'chrome-extension://'+extensionId+'/popup.html'});
   await cdp.send('Target.activateTarget',{targetId:popupTarget.targetId});
   const popupSession=(await cdp.send('Target.attachToTarget',{targetId:popupTarget.targetId,flatten:true})).sessionId;
   let connected=false;
   for(let n=0;n<60;n++){const r=await cdp.send('Runtime.evaluate',{expression:"document.querySelector('#dot')?.dataset.state==='connected'&&!!document.querySelector('#queue')&&!!document.querySelector('#sites')",returnByValue:true},popupSession);if(r.result?.value===true){connected=true;break;}await delay(150);}
   if(!connected)throw Error('INTEGRATION_DASHBOARD_HEALTH_NOT_CONNECTED');
   await cdp.send('Target.closeTarget',{targetId:popupTarget.targetId});
   await cdp.send('Runtime.evaluate',{expression:`(()=>{const a=document.createElement('a');a.download=${JSON.stringify(takeoverName)};a.href=${JSON.stringify('/'+takeoverName)};document.body.append(a);a.click();})()`,returnByValue:true},session);
   let completed=null,observed=null;
   for(let tries=0;tries<180;tries++){
    const r=await cdp.send('Runtime.evaluate',{expression:`(async()=>{const items=await chrome.downloads.search({});const item=items.find(i=>i.url.endsWith(${JSON.stringify('/'+takeoverName)}));if(!item)return null;const key='takeover_status_'+item.id;return {item:{id:item.id,state:item.state,paused:item.paused,danger:item.danger,error:item.error||null,totalBytes:item.totalBytes},record:(await chrome.storage.session.get(key))[key]||null};})()`,awaitPromise:true,returnByValue:true},workerSession);
    observed=r.result?.value||null;if(observed?.record?.state==='complete'){completed=observed;break;}
    if(observed?.record?.state==='browser-fallback'&&observed.item.state==='complete')break;
    await delay(200);
   }
   if(!completed)throw Error('REAL_NATIVE_TAKEOVER_NOT_CONFIRMED '+JSON.stringify(observed));
   // Chrome publishes the final cancellation delta asynchronously. Its paused flag may
   // remain set on an interrupted item; only USER_CANCELED and interrupted prove termination.
   let canceled=null;
   for(let tries=0;tries<50;tries++){
    const result=await cdp.send('Runtime.evaluate',{expression:`(async()=>{const [i]=await chrome.downloads.search({id:${completed.item.id}});return i?{state:i.state,error:i.error||null,paused:i.paused}:null})()`,awaitPromise:true,returnByValue:true},workerSession);
    canceled=result.result?.value;
    if(canceled?.state==='interrupted'&&canceled.error==='USER_CANCELED')break;
    await delay(100);
   }
   if(canceled?.state!=='interrupted'||canceled.error!=='USER_CANCELED')throw Error('BROWSER_ORIGINAL_NOT_CANCELLED_AFTER_VERIFIED_COMPLETION '+JSON.stringify(canceled));
   const nativeBytes=await fs.readFile(completed.record.filename);
   if(!nativeBytes.equals(takeoverContent)||completed.record.sha256!==crypto.createHash('sha256').update(takeoverContent).digest('hex'))throw Error('NATIVE_TAKEOVER_FILE_INTEGRITY');
   if(fsSync.existsSync(path.join(downloads,takeoverName)))throw Error('DUPLICATE_BROWSER_FILE');
   await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/fixture-login'},session);
   await until("!!document.querySelector('#session-link')",'SESSION_FIXTURE_LOGIN_MISSING');
   await cdp.send('Runtime.evaluate',{expression:"document.querySelector('#session-link').click()",userGesture:true},session);
   let sessionDone=false;
   for(let i=0;i<150;i++){
    try{if((await fs.stat(path.join(downloads,sessionName))).size===sessionData.length){sessionDone=true;break;}}catch{}
    await delay(100);
   }
   if(!sessionDone||!(await fs.readFile(path.join(downloads,sessionName))).equals(sessionData)||sessionAuthorized<1||sessionRejected<1)throw Error('AUTHENTICATED_BROWSER_FALLBACK_NOT_VERIFIED '+JSON.stringify({sessionDone,sessionAuthorized,sessionRejected}));
   const state=await cdp.send('Runtime.evaluate',{expression:`(async()=>{const items=await chrome.downloads.search({});const item=items.find(i=>i.url.includes(${JSON.stringify('/'+sessionName+'?')}));if(!item)return null;const k='takeover_status_'+item.id;return {state:item.state,record:(await chrome.storage.session.get(k))[k]||null};})()`,awaitPromise:true,returnByValue:true},workerSession);
   if(state.result?.value?.state!=='complete'||state.result?.value?.record?.state!=='browser-fallback'||JSON.stringify(state.result.value).includes('ticket='))throw Error('SESSION_FALLBACK_STATE_NOT_VERIFIED');

  }
  return {passed:process.platform==='linux'?6:5,downloadPreserved:true,autoVideoButton:true,dynamicAudioButton:true,embeddedVideoButton:true,downloadFileInfoDialog:true,nativeTakeoverVerified:process.platform==='linux',authenticatedBrowserFallbackVerified:process.platform==='linux',integrationDashboardVerified:process.platform==='linux',bytes:disk.length,
   extensionTargets:extensionTarget.map(x=>x.type),
   chromiumBinary:chromium,profilesIsolated:true,
   note:'Real Chrome tested automatic video/audio overlay and file-info popup; original browser download preserved. Native takeover is verified only in the isolated Linux Chrome profile; Windows user profile still requires integration.'};
 }finally{
  cdp?.close();
  if(proc&&!proc.killed)proc.kill('SIGTERM');
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:150});
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 runRealChromiumTest().then(result=>console.log('CHROMIUM_REAL_BROWSER_PASS',JSON.stringify(result)))
  .catch(e=>{console.error('CHROMIUM_REAL_BROWSER_FAILED',e.message);process.exitCode=1});
}
