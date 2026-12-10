// Read-only health and download dashboard. Never persist URLs, cookies or authorization headers.
export class IntegrationMonitor{
 constructor(api,{timeoutMs=5000,cacheMs=15000,clock=Date.now}={}){this.api=api;this.timeoutMs=timeoutMs;this.cacheMs=cacheMs;this.clock=clock;this.cached=null;this.pending=null;}
 async health(force=false){
  if(!force&&this.cached&&this.clock()-this.cached.at<this.cacheMs)return this.cached;
  if(this.pending)return this.pending;
  this.pending=this.probe().then(r=>{this.cached={...r,at:this.clock()};return this.cached;}).finally(()=>{this.pending=null;});
  return this.pending;
 }
 probe(){return new Promise(resolve=>{
  let port,settled=false,timer;const token=crypto.randomUUID();
  const done=r=>{if(settled)return;settled=true;clearTimeout(timer);try{port?.disconnect()}catch{}resolve(r);};
  try{port=this.api.runtime.connectNative('com.downloadx.takeover');}
  catch{return done({connected:false,reason:'host-unavailable'});}
  timer=setTimeout(()=>done({connected:false,reason:'timeout'}),this.timeoutMs);
  port.onMessage.addListener(m=>{
   if(m?.token!==token||m?.state!=='health'||m.ok!==true||m.protocol!==1||!Number.isInteger(m.nodeMajor)||m.nodeMajor<22)return done({connected:false,reason:'incompatible-host'});
   done({connected:true,protocol:1,version:String(m.version||'').slice(0,24),engine:'NextGen',nodeMajor:m.nodeMajor});
  });
  port.onDisconnect.addListener(()=>{void this.api.runtime.lastError;done({connected:false,reason:'host-disconnected'});});
  try{port.postMessage({schema:1,action:'health',token});}catch{done({connected:false,reason:'host-unavailable'});}
 });}
 async queue(){
  const [items,records]=await Promise.all([this.api.downloads.search({limit:50,orderBy:['-startTime']}),this.api.storage.session.get(null)]);
  return items.filter(x=>!x.incognito&&Number.isSafeInteger(x.id)).map(x=>{
   const r=records['takeover_status_'+x.id],native=r?.state==='transferring'||r?.state==='complete';
   const n=String(x.filename||'Download').split(/[\\/]/).pop().slice(0,180);
   return {id:x.id,name:n,state:r?.state==='complete'?'complete':native?'native-transfer':x.state,owner:native?'DownloadX':'browser',
    bytes:native?Number(r.bytes)||0:Number(x.bytesReceived)||0,total:native?Number(r.totalBytes)||0:Number(x.totalBytes)||0,
    paused:!!x.paused,canResume:!!x.canResume,checking:r?.state==='checking',reason:r?.reason||null};
  });
 }
}
export function normalizeHost(value){
 const raw=String(value||'').trim().toLowerCase();const suffix=raw.startsWith('.');
 const host=suffix?raw.slice(1):raw;
 if(!host||host.length>253||!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)||host.includes('..')||host.split('.').some(x=>x.length>63||x.startsWith('-')||x.endsWith('-')))return null;
 return (suffix?'.':'')+host;
}
export function trustedExtensionPage(api,sender){
 const u=sender?.url;return typeof u==='string'&&(u===api.runtime.getURL('popup.html')||u===api.runtime.getURL('integration.html')||(u.startsWith(api.runtime.getURL('popup.html')+'?tab=')&&/^\d+$/.test(u.slice((api.runtime.getURL('popup.html')+'?tab=').length))));
}
