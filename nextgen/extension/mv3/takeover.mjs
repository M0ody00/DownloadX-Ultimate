// Safe takeover coordinator for Chromium. Native proof must arrive before pause;
// browser cancellation is allowed only after a verified completed native file.
export const TAKEOVER_HOST='com.downloadx.takeover';
const TTL=120000;
const binaryFile=/^(?:application\/(?:octet-stream|zip|x-zip-compressed|pdf|x-7z-compressed|x-rar-compressed|vnd\.rar|gzip|x-tar|x-msdownload|vnd\.android\.package-archive)|(?:audio|video|image)\/[a-z0-9.+-]+)$/i;
const directFile=/\.(?:zip|7z|rar|tar|gz|pdf|exe|msi|apk|mp4|webm|mkv|mp3|wav|flac|m4a|png|jpe?g|webp)(?:[?#]|$)/i;
const validTag=x=>typeof x==='string'&&/^"[^"\r\n]{1,512}"$/.test(x);
const type=x=>String(x||'').split(';')[0].trim().toLowerCase();
const validURL=x=>{try{const u=new URL(x);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&u.href.length<=16000}catch{return false}};
const safeName=x=>String(x||'download.bin').split(/[\\/]/).pop().replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,180)||'download.bin';
export function observedIdentity(event,now=Date.now()){
 if(event.method!=='GET'||event.statusCode!==200||event.incognito||!validURL(event.url))return null;
 const h=Object.fromEntries((event.responseHeaders||[]).map(x=>[x.name.toLowerCase(),x.value]));
 if(!validTag(h.etag)||!/^\d+$/.test(h['content-length']||'')||!['','identity'].includes(String(h['content-encoding']||'').toLowerCase()))return null;
 const bytes=Number(h['content-length']),mime=type(h['content-type']);
 if(!Number.isSafeInteger(bytes)||bytes<=0||!mime||/^(text\/html|application\/xhtml\+xml)$/.test(mime))return null;
 // Only attachment responses. Do not replay navigations, POST or session-only requests.
 if(!/^attachment(?:;|$)/i.test(String(h['content-disposition']||''))&&!(binaryFile.test(mime)&&directFile.test(event.url)))return null;
 return {url:event.url,bytes,etag:h.etag,mime,at:now};
}
export function matchIdentity(item,observations,now=Date.now()){
 if(!item||item.incognito||item.state!=='in_progress'||item.paused||item.danger!=='safe'||
  !Number.isSafeInteger(item.totalBytes)||item.totalBytes<=0)return null;
 const url=item.finalUrl||item.url;
 if(!validURL(url))return null;
 const matches=observations.filter(x=>x.url===url&&now-x.at>=0&&now-x.at<=TTL&&x.bytes===item.totalBytes&&(!item.mime||type(item.mime)===x.mime));
 if(!matches.length||matches.some(x=>x.etag!==matches[0].etag||x.mime!==matches[0].mime))return null;
 return {...matches[0],filename:safeName(item.filename||new URL(url).pathname)};
}
export class TakeoverCoordinator {
 constructor(api,{readyTimeoutMs=12000,progressTimeoutMs=90000,maxActive=3}={}){
  this.api=api;this.readyTimeoutMs=readyTimeoutMs;this.progressTimeoutMs=progressTimeoutMs;this.maxActive=Math.max(1,Math.min(6,maxActive));
  this.active=new Map();this.observed=[];this.busy=new Set();this.optedOut=new Set();this.waiting=new Set();
 }
 observe(event){const now=Date.now(),v=observedIdentity(event,now);this.observed=this.observed.filter(x=>now-x.at<TTL).slice(-199);if(event?.method&&event.method!=='GET'){this.observed=this.observed.filter(x=>x.url!==event.url);return;}if(v)this.observed.push(v);}
 async publish(id,state,extra={}){
  try{await this.api.storage.session.set({['takeover_status_'+id]:{state,...extra,at:Date.now()}})}catch{}
 }
 async lookup(id){const [item]=await this.api.downloads.search({id});return item;}
 async resume(id,startTime){
  try{const item=await this.lookup(id);if(!item||item.startTime!==startTime)return true;
    if(item.state==='in_progress'&&item.paused)await this.api.downloads.resume(id);return true;}catch{return false;}
 }
 async recover(){
  const all=await this.api.storage.local.get(null);
  for(const [key,record] of Object.entries(all)){
   if(!/^takeover_lease_\d+$/.test(key)||!record||!Number.isSafeInteger(record.id)||this.active.has(record.id)||this.busy.has(record.id))continue;
   // A dead worker must never leave a download paused. No URL or credentials persisted.
   if(await this.resume(record.id,record.startTime)){await this.api.storage.local.remove(key);await this.publish(record.id,'browser-fallback');}
  }
 }
 async start(id,{manual=false,waitForIdentity=false}={}){
  if(manual)this.optedOut.delete(id);
  if(this.optedOut.has(id))return {ok:false,state:'browser-fallback'};
  if(this.active.has(id)||this.busy.has(id))return {ok:true,state:'pending'};
  if(this.active.size+this.busy.size>=this.maxActive){await this.publish(id,'browser-fallback',{reason:'native-capacity'});return {ok:false,state:'browser-fallback'};}
  this.busy.add(id);
  try{
   const item=await this.lookup(id);
   if(item?.state==='complete'){await this.publish(id,'browser-complete');return {ok:true,state:'browser-complete'};}
   if(this.optedOut.has(id))return {ok:false,state:'browser-fallback'};
   let identity=matchIdentity(item,this.observed);
   // Chrome can emit onCreated before its MIME, length, filename and danger verdict settle.
   // Bounded retry never pauses the browser while metadata is incomplete.
   let current=item;
   if(waitForIdentity&&!identity&&current?.state==='in_progress'&&!current.paused&&!current.incognito){
    for(let i=0;i<25&&!identity;i++){
     if(this.optedOut.has(id))return {ok:false,state:'browser-fallback'};
     await new Promise(r=>setTimeout(r,120));current=await this.lookup(id);
     if(current?.state!=='in_progress'||current.paused)break;
     identity=matchIdentity(current,this.observed);
    }
   }
   if(this.optedOut.has(id))return {ok:false,state:'browser-fallback'};
   if(current?.state==='complete'){await this.publish(id,'browser-complete');return {ok:true,state:'browser-complete'};}
   if(!identity||!this.api.runtime.connectNative){await this.publish(id,'browser-fallback',{reason:!identity?'identity-unavailable':'host-unavailable'});return {ok:false,state:'browser-fallback'};}
   const token=crypto.randomUUID();
   let port;
   try{port=this.api.runtime.connectNative(TAKEOVER_HOST);}catch{await this.publish(id,'browser-fallback');return {ok:false,state:'browser-fallback'};}
   const record={id,token,identity,startTime:current.startTime,port,phase:'checking',timer:null,chain:Promise.resolve(),stopRequested:false};
   this.active.set(id,record);
   const enqueue=fn=>{record.chain=record.chain.then(fn).catch(()=>this.fail(record));return record.chain;};
   port.onMessage.addListener(msg=>enqueue(()=>this.message(record,msg)));
   port.onDisconnect.addListener(()=>{void this.api.runtime.lastError;return enqueue(()=>this.fail(record,'host-disconnected'));});
   this.arm(record,this.readyTimeoutMs);
   await this.publish(id,'checking');
   try{port.postMessage({schema:1,action:'prepare',token,url:identity.url,filename:identity.filename,bytes:identity.bytes,etag:identity.etag,mime:identity.mime});}
   catch{await this.fail(record);return {ok:false,state:'browser-fallback'};}
   return {ok:true,state:'checking'};
  }finally{this.busy.delete(id);}
 }
 arm(r,ms){clearTimeout(r.timer);r.timer=setTimeout(()=>{r.chain=r.chain.then(()=>this.fail(r)).catch(()=>{});},ms);}
 async message(r,m){
  if(this.active.get(r.id)!==r||r.stopRequested)return;
  if(!m||m.token!==r.token)return this.fail(r);
  if(m.state==='ready'&&r.phase==='checking'){
   if(m.bytes!==r.identity.bytes||m.etag!==r.identity.etag)return this.fail(r);
   const item=await this.lookup(r.id);
   if(!matchIdentity(item,[r.identity])||item.startTime!==r.startTime||item.state!=='in_progress'||item.paused)return this.fail(r);
   // Record recovery obligation BEFORE touching browser pause state.
   await this.api.storage.local.set({['takeover_lease_'+r.id]:{id:r.id,startTime:r.startTime,at:Date.now()}});
   r.phase='pausing';
   if(r.stopRequested)return this.fail(r);
   await this.api.downloads.pause(r.id);
   const paused=await this.lookup(r.id);
   if(!paused||paused.startTime!==r.startTime||paused.state!=='in_progress'||!paused.paused||paused.danger!=='safe'||r.stopRequested)return this.fail(r);
   r.phase='transferring';this.arm(r,this.progressTimeoutMs);
   await this.publish(r.id,'transferring',{bytes:0,totalBytes:r.identity.bytes});
   r.port.postMessage({schema:1,action:'start',token:r.token});return;
  }
  if(m.state==='progress'&&r.phase==='transferring'){
   if(!Number.isSafeInteger(m.bytes)||m.bytes<0||m.bytes>r.identity.bytes)return this.fail(r);
   this.arm(r,this.progressTimeoutMs);
   await this.publish(r.id,'transferring',{bytes:m.bytes,totalBytes:r.identity.bytes});return;
  }
  if(m.state==='complete'&&r.phase==='transferring'){
   if(m.verified!==true||m.bytes!==r.identity.bytes||m.etag!==r.identity.etag||
     !/^[a-f0-9]{64}$/.test(m.sha256||'')||typeof m.filename!=='string'||!m.filename||r.stopRequested)return this.fail(r);
   const item=await this.lookup(r.id);
   if(!item||item.startTime!==r.startTime||item.state!=='in_progress'||!item.paused||item.danger!=='safe'||r.stopRequested)return this.fail(r);
   // The native target is a distinct path. No completed browser file is removed.
   await this.api.downloads.cancel(r.id);
   await this.publish(r.id,'complete',{bytes:m.bytes,totalBytes:m.bytes,filename:m.filename,sha256:m.sha256});
   await this.finish(r,true);return;
  }
  if(m.state==='error')return this.fail(r,typeof m.code==='string'&&/^[A-Z_0-9]{1,80}$/.test(m.code)?m.code:'host-error');
  return this.fail(r);
 }
 async finish(r,cleared){
  clearTimeout(r.timer);this.active.delete(r.id);
  try{r.port.disconnect()}catch{}
  if(cleared)await this.api.storage.local.remove('takeover_lease_'+r.id).catch(()=>{});
 }
 async fail(r,reason='transfer-rejected'){
  if(this.active.get(r.id)!==r)return;
  clearTimeout(r.timer);
  try{r.port.postMessage({schema:1,action:'abort',token:r.token})}catch{}
  const wasPaused=['pausing','transferring'].includes(r.phase);
  const recovered=!wasPaused||await this.resume(r.id,r.startTime);
  await this.publish(r.id,recovered?'browser-fallback':'resume-needed',{reason});
  await this.finish(r,recovered);
 }
 async stop(id){
  this.optedOut.add(id);
  if(this.optedOut.size>1000)this.optedOut.delete(this.optedOut.values().next().value);
  const r=this.active.get(id);
  if(r){r.stopRequested=true;r.chain=r.chain.then(()=>this.fail(r));await r.chain;}
  else if(this.busy.has(id))return {ok:true,state:'browser-fallback'};
  return {ok:true,state:'browser-fallback'};
 }
}
