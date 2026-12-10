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
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){
   res.writeHead(200,{'content-type':'text/html'});
   res.end('<html><body><video id="video" controls preload="none" src="/sample.mp4" style="display:block;width:480px;height:270px"></video><a id="download" download="'+filename+'" href="/'+filename+'">Download</a></body></html>');return;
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
  ],{stdio:'ignore'});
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
   const r=await cdp.send('Runtime.evaluate',{expression:`document.querySelector('#filename')?.textContent.includes(${JSON.stringify(filename)})&&document.querySelector('#start')?.disabled===false`,returnByValue:true},dialogAttached.sessionId);
   if(r.result?.value===true){dialogReady=true;break;}
   await delay(125);
  }
  if(!dialogReady)throw Error('DOWNLOAD_DIALOG_METADATA_MISSING');
  // New Chromium headless builds vary in MV3 service worker lifecycle.
  // Presence of a chrome-extension target is a useful integration signal, not end-to-end capture proof.
  const extensionTarget=targets.filter(x=>(x.url||'').startsWith('chrome-extension://'));
  return {passed:5,downloadPreserved:true,autoVideoButton:true,dynamicAudioButton:true,downloadFileInfoDialog:true,bytes:disk.length,
   extensionTargets:extensionTarget.map(x=>x.type),
   chromiumBinary:chromium,profilesIsolated:true,
   note:'Real Chrome tested automatic video/audio overlay and file-info popup; original browser download preserved. No Windows user profile or native handoff tested.'};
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
