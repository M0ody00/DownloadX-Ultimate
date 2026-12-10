// Keep native port open independently of the popup, with bounded jobs and no stored URLs.
export class MediaBridge{
 constructor(api){this.api=api;this.catalogs=new Map();this.jobs=new Map();this.pending=0;}
 async catalog(url,tabId){
  if(this.pending>=2)return {ok:false,code:'MEDIA_BUSY'};
  this.pending++;
  try{
   const token=crypto.randomUUID();
   const reply=await new Promise(resolve=>{
    let port,done=false,timer;
    const finish=r=>{if(done)return;done=true;clearTimeout(timer);try{port?.disconnect()}catch{}resolve(r)};
    try{port=this.api.runtime.connectNative('com.downloadx.takeover');}catch{return finish({ok:false,code:'MEDIA_HOST_UNAVAILABLE'})}
    timer=setTimeout(()=>finish({ok:false,code:'MEDIA_TIMEOUT'}),50000);
    port.onDisconnect.addListener(()=>{void this.api.runtime.lastError;finish({ok:false,code:'MEDIA_HOST_DISCONNECTED'})});
    port.onMessage.addListener(m=>{
     if(m?.token!==token)return finish({ok:false,code:'MEDIA_PROTOCOL_ERROR'});
     if(m.state==='error')return finish({ok:false,code:String(m.code||'MEDIA_ERROR').slice(0,80)});
     if(m.state!=='media-catalog'||!Array.isArray(m.result?.formats))return finish({ok:false,code:'MEDIA_PROTOCOL_ERROR'});
     const formats=m.result.formats.filter(x=>typeof x.id==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/.test(x.id)).slice(0,200);
     finish({ok:true,formats,selection:token});
    });
    try{port.postMessage({schema:1,action:'media-catalog',token,url})}catch{finish({ok:false,code:'MEDIA_HOST_UNAVAILABLE'})}
   });
   if(reply.ok){const now=Date.now();for(const [k,v] of this.catalogs)if(now-v.at>300000)this.catalogs.delete(k);
    while(this.catalogs.size>=20)this.catalogs.delete(this.catalogs.keys().next().value);
    this.catalogs.set(token,{url,tabId,ids:new Set(reply.formats.map(x=>x.id)),at:now});}
   return reply;
  }finally{this.pending--;}
 }
 async download(selection,formatId,tabId,validate){
  const c=this.catalogs.get(selection);
  if(!c||c.tabId!==tabId||Date.now()-c.at>300000||!c.ids.has(formatId)||this.jobs.size>=1||!await validate(c.url))return {ok:false,code:'MEDIA_SELECTION_EXPIRED_OR_BUSY'};
  if(this.jobs.size>=1||!this.catalogs.has(selection))return {ok:false,code:'MEDIA_BUSY'};
  this.catalogs.delete(selection);
  let port;try{port=this.api.runtime.connectNative('com.downloadx.takeover')}catch{return {ok:false,code:'MEDIA_HOST_UNAVAILABLE'}}
  const token=crypto.randomUUID(),job={port,token,state:'starting',percent:0,at:Date.now()};this.jobs.set(token,job);
  const publish=async()=>{try{await this.api.storage.session.set({dx_media_job:{state:job.state,percent:job.percent,code:job.code||null,at:job.at}})}catch{}};
  const finish=(state,code)=>{if(!this.jobs.has(token))return;clearTimeout(job.timer);job.state=state;job.code=code;this.jobs.delete(token);void publish();try{port.disconnect()}catch{}};
  job.timer=setTimeout(()=>finish('error','MEDIA_TIMEOUT'),3600000);
  port.onDisconnect.addListener(()=>{void this.api.runtime.lastError;finish('error','MEDIA_HOST_DISCONNECTED')});
  port.onMessage.addListener(m=>{
   if(m?.token!==token)return finish('error','MEDIA_PROTOCOL_ERROR');
   if(m.state==='media-progress'){job.state='downloading';job.percent=Math.max(0,Math.min(100,Number(m.percent)||0));void publish();}
   else if(m.state==='media-complete'&&Array.isArray(m.result?.files)&&m.result.files.length){job.percent=100;finish('complete');}
   else if(m.state==='error')finish('error',String(m.code||'MEDIA_ERROR').slice(0,80));
   else finish('error','MEDIA_PROTOCOL_ERROR');
  });
  try{port.postMessage({schema:1,action:'media-download',token,url:c.url,formatId});await publish();return {ok:true,state:'starting'}}catch{finish('error','MEDIA_HOST_UNAVAILABLE');return {ok:false}}
 }
 cancel(){for(const [token,j] of this.jobs){try{j.port.postMessage({schema:1,action:'abort',token})}catch{}try{j.port.disconnect()}catch{}}}
 clearTab(id){for(const [key,c] of this.catalogs)if(c.tabId===id)this.catalogs.delete(key);}
}
