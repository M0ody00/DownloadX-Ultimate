// DownloadX Smart Media Grabber. Isolated content script; no cookie or DRM access.
(()=>{
 const api=typeof browser!=='undefined'?browser:chrome;
 const extensionRoot=api.runtime.id;
 if(!extensionRoot)return;
 const labels={ar:{video:'تنزيل هذا الفيديو',audio:'تنزيل هذا الصوت',media:'تنزيل الوسائط',close:'إخفاء',pick:'اختر الملف أو الجودة المتاحة',send:'إرسال إلى DownloadX',sent:'تم إرسال الطلب',failed:'تعذر الاتصال بالبرنامج',page:'وسائط الصفحة'},en:{video:'Download this video',audio:'Download this audio',media:'Download media',close:'Hide',pick:'Select available file or format',send:'Send to DownloadX',sent:'Request sent',failed:'DownloadX unavailable',page:'Page media'}};
 let lang='ar',enabled=true,hidden=false,network=[],lastKey='',encrypted=false,active=null,panelOpen=false;
 let host,shadow,button,menu,close,status;
 const blocked=new WeakSet();
 const text=k=>labels[lang][k];
 const valid=raw=>{if(typeof raw!=='string'||!raw.trim())return null;try{const u=new URL(raw,location.href);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&u.href.length<=16000?u.href:null;}catch{return null;}};
 const format=raw=>{try{const ext=/\.([a-z0-9]{2,5})$/i.exec(new URL(raw).pathname)?.[1];return ext?ext.toUpperCase():'MEDIA';}catch{return 'MEDIA';}};
 const direct=e=>[e.currentSrc,e.getAttribute('src'),...Array.from(e.querySelectorAll('source'),x=>x.src)].map(valid).filter(Boolean);
 const protectedMedia=e=>blocked.has(e)||!!e.mediaKeys;
 const visible=e=>{const r=e.getBoundingClientRect();return r.width>=60&&r.height>=12&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';};
 function sources(e){
  const found=new Map();
  for(const u of e&&!protectedMedia(e)?direct(e):[])found.set(u,{url:u,label:format(u)});
  if(!encrypted&&!protectedMediaSafe(e)){
   for(const u of network){if(!found.has(u))found.set(u,{url:u,label:format(u)});}
  }
  return [...found.values()].slice(0,30);
 }
 function protectedMediaSafe(e){return e?protectedMedia(e):false;}
 function create(){
  host=document.createElement('div');host.id='downloadx-smart-media';host.style.cssText='position:fixed;z-index:2147483647;display:none;top:12px;right:12px;pointer-events:auto;';
  shadow=host.attachShadow({mode:'open'});
  const style=document.createElement('style');style.textContent=':host{all:initial} .bar{display:flex;align-items:center;gap:2px;padding:3px;border:1px solid #a8c9df;background:#eff8ff;border-radius:8px;box-shadow:0 3px 12px #0005;font:600 13px system-ui;color:#133c58} button{font:inherit;border:0;border-radius:5px;cursor:pointer;padding:7px 9px;background:#0c6bad;color:white;white-space:nowrap} button:focus-visible{outline:2px solid #f1b84c} .x{background:transparent;color:#164f75;padding:5px 8px} .menu{box-sizing:border-box;background:#fff;color:#183448;border:1px solid #a8c9df;border-radius:8px;margin-top:4px;padding:8px;width:255px;max-height:240px;overflow:auto;box-shadow:0 4px 14px #0005;font:12px system-ui} .menu button{display:block;width:100%;margin-top:5px;text-align:start;background:#eef5fa;color:#133c58} .status{font:12px system-ui;padding:4px;color:#0a527f} [hidden]{display:none!important}';
  const bar=document.createElement('div');bar.className='bar';
  button=document.createElement('button');button.id='downloadx-media-button';button.type='button';button.setAttribute('aria-expanded','false');
  close=document.createElement('button');close.className='x';close.textContent='×';close.type='button';
  menu=document.createElement('div');menu.className='menu';menu.hidden=true;menu.setAttribute('role','group');
  status=document.createElement('div');status.className='status';status.setAttribute('role','status');status.hidden=true;
  bar.append(button,close);shadow.append(style,bar,menu,status);document.documentElement.append(host);
  close.onclick=e=>{if(!e.isTrusted)return;hidden=true;host.style.display='none';};
  button.onclick=e=>{if(!e.isTrusted)return;panelOpen=!panelOpen;renderMenu();place();};
 }
 function renderMenu(){
  if(!menu)return;
  menu.hidden=!panelOpen;button.setAttribute('aria-expanded',String(panelOpen));menu.replaceChildren();
  if(!panelOpen)return;
  const heading=document.createElement('div');heading.textContent=text('pick');menu.append(heading);
  const options=sources(active);
  for(const [index,option] of options.entries()){
   const entry=document.createElement('button');entry.type='button';entry.textContent=option.label+' · '+(index+1)+' — '+text('send');
   entry.onclick=async e=>{if(!e.isTrusted||!enabled)return;
    if(!sources(active).some(x=>x.url===option.url))return;
    entry.disabled=true;status.hidden=false;status.textContent=text('send');
    try{const r=await api.runtime.sendMessage({type:'video',url:option.url});status.textContent=r?.ok?text('sent'):text('failed');}
    catch{status.textContent=text('failed');}finally{entry.disabled=false;}
   };menu.append(entry);
  }
 }
 function place(){
  if(!host||host.style.display==='none')return;
  let top=12,left=Math.max(8,innerWidth-host.offsetWidth-12);
  if(active&&visible(active)){const r=active.getBoundingClientRect();top=Math.max(8,Math.min(innerHeight-42,r.top+8));left=Math.max(8,Math.min(innerWidth-host.offsetWidth-8,r.right-host.offsetWidth-8));}
  host.style.top=top+'px';host.style.left=left+'px';host.style.right='auto';
 }
 function update(){
  if(!enabled||hidden){if(host)host.style.display='none';return;}
  const candidates=Array.from(document.querySelectorAll('video,audio')).filter(e=>!protectedMedia(e)&&visible(e)&&(direct(e).length||(!encrypted&&network.length)));
  active=candidates.find(e=>!e.paused)||candidates[0]||null;
  const options=sources(active);
  if(!options.length){if(host)host.style.display='none';return;}
  if(!host)create();
  host.style.display='block';
  const key=active?.tagName==='VIDEO'?'video':active?.tagName==='AUDIO'?'audio':'media';
  button.textContent='↓ '+text(key)+(options.length>1?' ('+options.length+')':'');close.title=text('close');close.setAttribute('aria-label',text('close'));
  const signature=lang+'|'+key+'|'+options.map(x=>x.url).join('\n');
  if(signature!==lastKey){lastKey=signature;if(panelOpen)renderMenu();}
  place();
 }
 let scheduled=false;
 function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;update();});}
 document.addEventListener('encrypted',e=>{if(e.target instanceof HTMLMediaElement){blocked.add(e.target);encrypted=true;network=[];schedule();}},true);
 for(const event of ['loadedmetadata','loadstart','play','pause','durationchange','emptied'])document.addEventListener(event,schedule,true);
 document.addEventListener('pointerover',schedule,true);
 window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);
 new MutationObserver(records=>{if(records.some(r=>r.target!==host&&!host?.contains(r.target)))schedule();}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','style','class','hidden']});
 api.runtime.onMessage.addListener(message=>{if(message?.type==='dx-media-update'&&Array.isArray(message.urls)){network=message.urls.map(valid).filter(Boolean).slice(0,30);schedule();}});
 api.storage.local.get({language:'ar',showVideoButton:true,excludedHosts:[]}).then(v=>{lang=v.language==='en'?'en':'ar';enabled=v.showVideoButton!==false&&!isExcluded(v.excludedHosts);schedule();}).catch(()=>{});
 function isExcluded(list){const h=location.hostname.toLowerCase();return (Array.isArray(list)?list:[]).some(x=>{const t=String(x).trim().toLowerCase();return t===h||(t.startsWith('.')&&h.endsWith(t));});}
 api.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;
  if(changes.language)lang=changes.language.newValue==='en'?'en':'ar';
  if(changes.showVideoButton||changes.excludedHosts)api.storage.local.get({showVideoButton:true,excludedHosts:[]}).then(v=>{enabled=v.showVideoButton!==false&&!isExcluded(v.excludedHosts);hidden=false;schedule();}).catch(()=>{});
  schedule();
 });
 api.runtime.sendMessage({type:'media'}).then(r=>{if(Array.isArray(r?.urls)){network=r.urls.map(valid).filter(Boolean).slice(0,30);schedule();}}).catch(()=>{});
 schedule();
})();
