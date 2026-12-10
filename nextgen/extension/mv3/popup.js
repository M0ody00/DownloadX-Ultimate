const $=id=>document.getElementById(id);
const l={
ar:{updates:'تحديث الإضافة من المتصفح',checkUpdate:'فحص التحديث',updateNone:'الإضافة محدثة وفق المتصفح',updateAvailable:'يوجد تحديث؛ يديره المتصفح',updateUnavailable:'التحديث عبر المتجر غير متاح لهذه النسخة المحلية',settings:'التكامل التلقائي',auto:'الالتقاط التلقائي',takeover:'الاستحواذ الآمن التلقائي',overlay:'زر تنزيل الفيديو والصوت',dialog:'نافذة معلومات التحميل',notice:'تستمر التنزيلات في المتصفح إذا تعذر التحقق من هوية الملف أو احتاجت جلسة الحساب.',reconnect:'إعادة الاتصال',checking:'جارٍ فحص الاتصال…',connected:'متصل بمحرك DownloadX',offline:'الاتصال غير متاح',offlineDetail:'تحقق من تثبيت المضيف الأصلي؛ سيظل تنزيل المتصفح آمنًا.',queue:'قائمة التنزيلات',refresh:'تحديث',empty:'لا توجد تنزيلات حديثة',media:'وسائط الصفحة',scan:'بحث',video:'فتح أداة الفيديو والجودة',noMedia:'لا توجد وسائط مباشرة',session:'تنزيل بجلسة المتصفح',send:'إرسال إلى DownloadX',sent:'أُرسل الطلب',failed:'تعذر تنفيذ الطلب',sites:'إدارة المواقع',excludeCurrent:'استثناء الموقع الحالي',includeCurrent:'إعادة تفعيل الموقع الحالي',add:'إضافة',remove:'إزالة',invalid:'أدخل اسم نطاق صحيحًا',noSites:'لا توجد مواقع مستثناة',pause:'إيقاف مؤقت',resume:'استئناف',browser:'متابعة في المتصفح',in_progress:'جارٍ التحميل',complete:'مكتمل',interrupted:'متوقف','native-transfer':'تحميل DownloadX',paused:'متوقف مؤقتًا',unknown:'حجم غير معروف'},
en:{updates:'Browser-managed updates',checkUpdate:'Check for update',updateNone:'Browser reports no update',updateAvailable:'Update available; managed by browser',updateUnavailable:'Store update unavailable for this local build',settings:'Automatic integration',auto:'Automatic capture',takeover:'Automatic verified takeover',overlay:'Video and audio overlay',dialog:'Download information window',notice:'Browser downloads continue when identity cannot be verified or an account session is required.',reconnect:'Reconnect',checking:'Checking connection…',connected:'DownloadX engine connected',offline:'Connection unavailable',offlineDetail:'Check native host registration; browser downloads remain safe.',queue:'Download queue',refresh:'Refresh',empty:'No recent downloads',media:'Page media',scan:'Scan',video:'Open video and quality selector',noMedia:'No direct media detected',session:'Download with browser session',send:'Send to DownloadX',sent:'Request delivered',failed:'Request failed',sites:'Site manager',excludeCurrent:'Exclude current site',includeCurrent:'Enable current site',add:'Add',remove:'Remove',invalid:'Enter a valid domain',noSites:'No excluded sites',pause:'Pause',resume:'Resume',browser:'Continue in browser',in_progress:'Downloading',complete:'Complete',interrupted:'Interrupted','native-transfer':'DownloadX transfer',paused:'Paused',unknown:'Unknown size'}
};
let language='ar',tab=null,settings={},timer,healthTimer,refreshing=false,checking=false,closed=false;
const t=k=>l[language][k]||k;
const message=async m=>{try{return await chrome.runtime.sendMessage(m)}catch{return {ok:false}}};
const setStatus=k=>{$('status').textContent=t(k);};
const element=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const action=(text,handler)=>{const b=element('button',text,'secondary');b.onclick=async()=>{b.disabled=true;try{await handler()}finally{b.disabled=false}};return b;};
function render(){document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';for(const e of document.querySelectorAll('[data-text]'))e.textContent=t(e.dataset.text);}
function bytes(n){if(!Number.isFinite(n)||n<0)return '—';let i=0;const u=['B','KiB','MiB','GiB','TiB'];while(n>=1024&&i<4){n/=1024;i++;}return n.toFixed(i?1:0)+' '+u[i];}
async function health(force=false){
 if(checking||closed||document.hidden)return;checking=true;$('reconnect').disabled=true;$('host-status').textContent=t('checking');
 try{const r=await message({type:'dx-health',force});const ok=r?.ok&&r.connected;
  $('dot').dataset.state=ok?'connected':'offline';$('host-status').textContent=t(ok?'connected':'offline');
  $('host-detail').textContent=ok?'NextGen · v'+r.version+' · Node '+r.nodeMajor:t('offlineDetail');
 }finally{checking=false;$('reconnect').disabled=false;}
}
async function queue(){
 if(refreshing||closed||document.hidden)return;refreshing=true;
 try{const r=await message({type:'dx-queue'});const container=$('queue');container.replaceChildren();
  if(!r?.ok||!r.items?.length){container.append(element('p',t(r?.ok?'empty':'failed'),'small'));return;}
  for(const x of r.items){const row=element('div','','entry');row.append(element('div',x.name,'filename'));
   const meta=element('div','','meta small');meta.append(element('span',x.owner+' · '+t(x.checking?'checking':x.paused&&x.owner==='browser'?'paused':x.state)),element('span',bytes(x.bytes)+' / '+(x.total>0?bytes(x.total):t('unknown'))));row.append(meta);
   if(x.total>0){const p=document.createElement('progress');p.max=x.total;p.value=Math.min(x.bytes,x.total);row.append(p);}
   const cmd=x.checking||x.owner==='DownloadX'&&x.state==='native-transfer'?'browser':x.owner==='browser'&&x.state==='in_progress'?x.paused?'resume':'pause':null;
   if(cmd)row.append(action(t(cmd),async()=>{const result=await message({type:'dx-queue-action',id:x.id,action:cmd});if(!result?.ok)setStatus('failed');await queue();}));container.append(row);
  }
 }finally{refreshing=false;}
}
async function send(url,type='video'){const r=await message({type,url});setStatus(r?.ok?'sent':'failed');}
async function media(){
 const root=$('media');root.replaceChildren();
 const r=tab?await message({type:'media',tabId:tab.id}):null;
 if(!r?.urls?.length){root.append(element('p',t('noMedia'),'small'));return;}
 for(const url of [...new Set(r.urls)].slice(0,30)){
  let label;try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol))continue;label=u.hostname+' · '+(u.pathname.split('/').pop()||'MEDIA').slice(0,80);}catch{continue;}
  const meta=(r.metadata||[]).find(x=>x.url===url);if(meta)label+=' · '+meta.format+(meta.bytes>0?' · '+bytes(meta.bytes):'');
  const row=element('div','','entry');row.append(element('div',label,'small'),action(t('send'),()=>send(url)));
  if(meta&&meta.kind!=='stream')row.append(action(t('session'),async()=>{const result=await message({type:'dx-session-media',url,tabId:tab.id});setStatus(result?.ok?'sent':'failed');}));
  root.append(row);
 }
}
function currentHost(){try{const u=new URL(tab.url);return ['http:','https:'].includes(u.protocol)?u.hostname:null}catch{return null}}
async function policy(host,excluded){const r=await message({type:'dx-site-policy',host,excluded});if(!r?.ok){setStatus('invalid');return;}await sites();}
async function sites(){const v=await chrome.storage.local.get({excludedHosts:[]});const host=currentHost();const root=$('sites');root.replaceChildren();
 if(!v.excludedHosts.length)root.append(element('p',t('noSites'),'small'));
 for(const h of v.excludedHosts){const row=element('div','','row entry');row.append(element('span',h),action(t('remove'),()=>policy(h,false)));root.append(row);}
 $('current-site').disabled=!host;$('current-site').textContent=t(v.excludedHosts.includes(host)?'includeCurrent':'excludeCurrent');$('current-site').onclick=()=>policy(host,!v.excludedHosts.includes(host));
}
document.addEventListener('DOMContentLoaded',async()=>{
 tab=(await chrome.tabs.query({active:true,currentWindow:true}))[0]??null;
 settings=await chrome.storage.local.get({language:'ar',autoCapture:true,autoTakeover:true,showVideoButton:true,downloadDialog:true});
 language=settings.language==='en'?'en':'ar';render();$('language').value=language;
 $('version').textContent='Integration Module · v'+chrome.runtime.getManifest().version;
 $('update').onclick=async()=>{const b=$('update');b.disabled=true;try{if(!chrome.runtime.requestUpdateCheck){setStatus('updateUnavailable');return;}const r=await chrome.runtime.requestUpdateCheck();setStatus(r?.status==='update_available'?'updateAvailable':r?.status==='no_update'?'updateNone':'updateUnavailable');}catch{setStatus('updateUnavailable');}finally{b.disabled=false;}};
 for(const [id,key] of Object.entries({auto:'autoCapture',takeover:'autoTakeover',overlay:'showVideoButton',dialog:'downloadDialog'})){
  $(id).checked=settings[key]!==false;$(id).onchange=()=>chrome.storage.local.set({[key]:$(id).checked});
 }
 $('language').onchange=async()=>{language=$('language').value;await chrome.storage.local.set({language});render();await Promise.all([health(),queue(),media(),sites()]);};
 $('reconnect').onclick=()=>health(true);$('refresh').onclick=queue;$('scan').onclick=media;$('video').onclick=()=>currentHost()?send(tab.url):setStatus('invalid');
 $('add-site').onclick=async()=>{await policy($('host-input').value,true);$('host-input').value='';};
 await Promise.all([health(true),queue(),media(),sites()]);
 timer=setInterval(queue,2000);healthTimer=setInterval(()=>health(),15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){void queue();void health();}});
 window.addEventListener('pagehide',()=>{closed=true;clearInterval(timer);clearInterval(healthTimer);},{once:true});
});
