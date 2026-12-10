import { captureDecision, RecentCaptureGuard } from './capture-policy.mjs';
import { TakeoverCoordinator } from './takeover.mjs';
import {mediaDescriptor,mergeMedia} from './media-metadata.mjs';
import {MediaBridge} from './media-bridge.mjs';
import {IntegrationMonitor,normalizeHost,trustedExtensionPage} from './integration-monitor.mjs';

const HOST='com.downloadx.host';
const SESSION_HOST='com.downloadx.session';
const defaults={ autoCapture:true,excludedHosts:[],language:'ar',showVideoButton:true,downloadDialog:true,captureAllFiles:true,autoTakeover:true };
const guard=new RecentCaptureGuard({ ttlMs: 120000 });
const takeover=new TakeoverCoordinator(chrome);
const monitor=new IntegrationMonitor(chrome);
const mediaBridge=new MediaBridge(chrome);
chrome.webRequest.onHeadersReceived?.addListener(e=>takeover.observe(e),{urls:['http://*/*','https://*/*']},['responseHeaders']);
if(chrome.alarms){
 chrome.alarms.onAlarm.addListener(a=>{if(a.name==='dx-takeover-recovery')return takeover.recover().catch(()=>{});});
 chrome.alarms.create('dx-takeover-recovery',{periodInMinutes:0.5}).catch(()=>{});
 void takeover.recover().catch(()=>{});
}
const titles={ar:{link:'تنزيل الرابط بواسطة DownloadX',media:'فتح الوسائط في DownloadX',session:'تنزيل بجلسة المتصفح (الحساب الحالي)'},
  en:{link:'Download link using DownloadX',media:'Open media in DownloadX',session:'Download with signed-in browser session'}};
const httpURL=u=>{try{const p=new URL(u);return ['http:','https:'].includes(p.protocol)&&!p.username&&!p.password;}catch{return false;}};

const getSettings=async()=>({ ...defaults,...await chrome.storage.local.get(defaults) });
const sendNative=(message,host=HOST)=>new Promise(resolve=>{
  try{chrome.runtime.sendNativeMessage(host,message,response=>{
    if(chrome.runtime.lastError)resolve({ok:false,message:chrome.runtime.lastError.message});
    else resolve(response??{ok:false,message:'Native host did not respond'});
  });}catch(e){resolve({ok:false,message:String(e)});}
});

async function transmit(url,type='capture',source='manual'){
  if(!httpURL(url)||url.length>16000)return {ok:false,message:'Invalid HTTP(S) URL'};
  const p=new URL(url);
  const settings=await getSettings();
  if(settings.excludedHosts.some(h=>{
    h=String(h).toLowerCase().trim();return h===p.hostname.toLowerCase() || (h.startsWith('.')&&p.hostname.toLowerCase().endsWith(h));
  }))return {ok:false,message:'Website excluded'};
  return sendNative({type,url,source});
}

async function installMenus(){
  const {language}=await getSettings();
  const names=titles[language==='en'?'en':'ar'];
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({id:'downloadx-link',title:names.link,contexts:['link']});
  chrome.contextMenus.create({id:'downloadx-media',title:names.media,contexts:['video','audio']});
  chrome.contextMenus.create({id:'downloadx-session',title:names.session,contexts:['link']});
}

chrome.runtime.onInstalled.addListener(()=>{installMenus().catch(()=>{});});
chrome.runtime.onStartup?.addListener(()=>{installMenus().catch(()=>{});});
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!changes.language)return;
  const names=titles[changes.language.newValue==='en'?'en':'ar'];
  chrome.contextMenus.update('downloadx-link',{title:names.link},()=>void chrome.runtime.lastError);
  chrome.contextMenus.update('downloadx-media',{title:names.media},()=>void chrome.runtime.lastError);
  chrome.contextMenus.update('downloadx-session',{title:names.session},()=>void chrome.runtime.lastError);
});
// Explicit user click only: browser retains its own session and its own file chooser.
// Never read cookies, send them to the native host, or silently retry with another identity.
async function downloadWithSession(url,tab){
  if(!httpURL(url)||url.length>16000||new URL(url).protocol!=='https:'||tab?.incognito)return;
  const host=new URL(url).hostname.toLowerCase(), settings=await getSettings();
  if(settings.excludedHosts.some(x=>{const h=String(x).trim().toLowerCase();return h===host||(h.startsWith('.')&&host.endsWith(h));}))return;
  const id=await chrome.downloads.download({url,saveAs:true,conflictAction:'uniquify'});
  // Explicit action may finish before the change listener fires; search covers both orders.
  await reportCompletedSession(id);return true;
}
async function reportCompletedSession(id){
  if(!Number.isInteger(id)||id<0||!chrome.downloads.search||!chrome.runtime.id)return;
  const [item]=await chrome.downloads.search({id});
  if(!item||item.byExtensionId!==chrome.runtime.id||item.incognito||item.state!=='complete'||item.exists===false||
     !item.filename||!item.startTime||!Number.isSafeInteger(item.fileSize)||item.fileSize<0)return;
  // No URL, referrer, credentials, or cookies are sent. The host deduplicates receipts.
  await sendNative({schema:1,type:'browser-completed',browser:'chromium',downloadId:id,
    bytes:item.fileSize,filename:item.filename,startTime:item.startTime},SESSION_HOST);
}
chrome.downloads.onChanged?.addListener(delta=>{
  if(delta.state?.current==='complete')return reportCompletedSession(delta.id).catch(()=>{});
});
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  const url=info.linkUrl||info.srcUrl;
  if(info.menuItemId==='downloadx-session')return downloadWithSession(url,tab).catch(()=>console.warn('Browser session download unavailable.'));
  transmit(url,info.menuItemId==='downloadx-media'?'video':'capture','context-menu').then(result=>{
    if(!result.ok)console.warn('DownloadX: download handoff unavailable. Browser download was not canceled.');
  });
});
const excluded=(url,settings)=>{if(!httpURL(url))return true;const host=new URL(url).hostname.toLowerCase();return settings.excludedHosts.some(x=>{const h=String(x).trim().toLowerCase();return h===host||(h.startsWith('.')&&host.endsWith(h));});};
async function showDownloadDialog(item){
 // Only a numeric browser download ID crosses the URL. The trusted extension page reads metadata locally.
 if(!Number.isSafeInteger(item.id)||item.id<0||!chrome.windows?.create||!chrome.runtime.getURL)return false;
 try{
  await chrome.windows.create({url:chrome.runtime.getURL('download-dialog.html?id='+item.id),type:'popup',width:560,height:430,focused:true});
  return true;
 }catch{return false;}
}
chrome.downloads.onCreated.addListener(async item=>{
  try{
    if(item.incognito||(item.byExtensionId&&item.byExtensionId===chrome.runtime.id))return;
    const settings=await getSettings();
    const decision=captureDecision(item,settings);
    const url=item.finalUrl||item.url;
    if(settings.autoCapture===false||excluded(url,settings)||(httpURL(item.referrer)&&excluded(item.referrer,settings))||(!decision.capture&&!settings.captureAllFiles)||!guard.shouldCapture(item.id))return;
    if(settings.downloadDialog!==false&&chrome.windows?.create){
      await showDownloadDialog(item);
      if(settings.autoTakeover!==false&&chrome.runtime.connectNative)await takeover.start(item.id,{waitForIdentity:true});
      return;
    }
    if(settings.autoTakeover!==false&&chrome.runtime.connectNative){await takeover.start(item.id,{waitForIdentity:true});return;}
    // Turning off verified takeover deliberately leaves ownership with the browser.
    return;
  }catch(e){console.warn('DownloadX capture skipped; browser download preserved.');}
});
const mediaQueues=new Map(),generation=new Map();
function updateMedia(event){
 const descriptor=mediaDescriptor(event);if(!descriptor)return;
 const id=event.tabId,epoch=generation.get(id)||0;
 const pending=(mediaQueues.get(id)||Promise.resolve()).catch(()=>{}).then(async()=>{
  const settings=await getSettings();
  if(excluded(event.url,settings)||(httpURL(event.initiator)&&excluded(event.initiator,settings))||(generation.get(id)||0)!==epoch)return;
  const key='media_'+id,saved=await chrome.storage.session.get(key);
  const metadataKey='media_meta_'+id;
  const previous=saved[key]??[],urls=[descriptor.url,...previous.filter(u=>u!==descriptor.url)].slice(0,30);
  const metadata=mergeMedia((await chrome.storage.session.get(metadataKey))[metadataKey],descriptor);
  if(previous.join('\n')===urls.join('\n')&&JSON.stringify((await chrome.storage.session.get(metadataKey))[metadataKey])===JSON.stringify(metadata))return;
  if((generation.get(id)||0)!==epoch)return;
  await chrome.storage.session.set({[key]:urls,[metadataKey]:metadata});
  if(chrome.action?.setBadgeText)await chrome.action.setBadgeText({tabId:id,text:String(urls.length)}).catch(()=>{});
  if(chrome.tabs.sendMessage)await chrome.tabs.sendMessage(id,{type:'dx-media-update',urls,metadata},{frameId:0}).catch(()=>{});
 });
 mediaQueues.set(id,pending);return pending.finally(()=>{if(mediaQueues.get(id)===pending)mediaQueues.delete(id);});
}
chrome.webRequest.onHeadersReceived?.addListener(updateMedia,{urls:['http://*/*','https://*/*']},['responseHeaders']);
chrome.webRequest.onCompleted.addListener(updateMedia,{urls:['http://*/*','https://*/*']},['responseHeaders']);
function clearTab(tabId){
 mediaBridge.clearTab(tabId);
 generation.set(tabId,(generation.get(tabId)||0)+1);
 const clear=(mediaQueues.get(tabId)||Promise.resolve()).catch(()=>{}).then(async()=>{
  await chrome.storage.session.remove('media_'+tabId);await chrome.storage.session.remove('media_meta_'+tabId);
  if(chrome.action?.setBadgeText)await chrome.action.setBadgeText({tabId,text:''}).catch(()=>{});
 });
 mediaQueues.set(tabId,clear);return clear.finally(()=>{if(mediaQueues.get(tabId)===clear)mediaQueues.delete(tabId);});
}
chrome.tabs.onRemoved.addListener(clearTab);
chrome.tabs.onUpdated?.addListener((id,change)=>{if(change.status==='loading'||change.url)return clearTab(id);});
chrome.runtime.onMessage.addListener((message,_sender,respond)=>{
 if(message?.type==='dx-open-media-panel'){
  (async()=>{const tab=_sender?.tab;const settings=await getSettings();if(!tab||tab.incognito||!Number.isInteger(tab.id)||excluded(tab.url,settings)||!httpURL(_sender.url)||excluded(_sender.url,settings))return {ok:false};await chrome.windows.create({url:chrome.runtime.getURL('popup.html?tab='+tab.id),type:'popup',width:440,height:680,focused:true});return {ok:true};})().then(respond).catch(()=>respond({ok:false}));return true;
 }
 if(['dx-media-catalog','dx-media-download','dx-media-cancel','dx-media-status'].includes(message?.type)){
  if(!trustedExtensionPage(chrome,_sender)){respond({ok:false});return false;}
  (async()=>{
   if(message.type==='dx-media-status')return {ok:true,job:(await chrome.storage.session.get('dx_media_job')).dx_media_job||null};
   if(message.type==='dx-media-cancel'){mediaBridge.cancel();return {ok:true};}
   if(!Number.isInteger(message.tabId)||message.tabId<0)return {ok:false};
   const validate=async url=>{
    const tab=await chrome.tabs.get(message.tabId),settings=await getSettings();
    if(!tab||tab.incognito||!httpURL(url)||excluded(url,settings)||excluded(tab.url,settings))return false;
    const key='media_'+message.tabId;
    return url===tab.url||((await chrome.storage.session.get(key))[key]||[]).includes(url);
   };
   if(message.type==='dx-media-catalog')return await validate(message.url)?mediaBridge.catalog(message.url,message.tabId):{ok:false};
   return mediaBridge.download(message.selection,message.formatId,message.tabId,validate);
  })().then(respond).catch(()=>respond({ok:false,code:'MEDIA_REQUEST_FAILED'}));return true;
 }
  if(['dx-health','dx-queue','dx-site-policy','dx-queue-action'].includes(message?.type)){
    if(!trustedExtensionPage(chrome,_sender)){respond({ok:false});return false;}
    (async()=>{
      if(message.type==='dx-health')return {ok:true,...await monitor.health(message.force===true)};
      if(message.type==='dx-queue')return {ok:true,items:await monitor.queue()};
      if(message.type==='dx-site-policy'){
        const host=normalizeHost(message.host);if(!host)return {ok:false};
        const settings=await getSettings();const set=new Set(settings.excludedHosts.map(normalizeHost).filter(Boolean));
        if(message.excluded===true){if(set.size>=200&&!set.has(host))return {ok:false};set.add(host);}else if(message.excluded===false)set.delete(host);else return {ok:false};
        await chrome.storage.local.set({excludedHosts:[...set].sort()});return {ok:true};
      }
      if(!Number.isSafeInteger(message.id)||message.id<0)return {ok:false};
      const [item]=await chrome.downloads.search({id:message.id});if(!item||item.incognito)return {ok:false};
      if(message.action==='browser')return takeover.stop(item.id);
      if(takeover.active.has(item.id)||takeover.busy.has(item.id)||item.state!=='in_progress')return {ok:false};
      if(message.action==='pause'&&!item.paused){await chrome.downloads.pause(item.id);return {ok:true};}
      if(message.action==='resume'&&item.paused){await chrome.downloads.resume(item.id);return {ok:true};}
      return {ok:false};
    })().then(respond).catch(()=>respond({ok:false}));return true;
  }
  if(message?.type==='dx-session-media'){
    (async()=>{const tabId=_sender?.tab?.id??message.tabId;if(!Number.isInteger(tabId)||!httpURL(message.url)||_sender?.tab?.incognito)return {ok:false};
      if(!_sender?.tab&&!trustedExtensionPage(chrome,_sender))return {ok:false};
      const key='media_meta_'+tabId;const entries=(await chrome.storage.session.get(key))[key]??[];
      if(!entries.some(x=>x.url===message.url&&x.kind!=='stream'))return {ok:false};
      const tab=_sender?.tab??await chrome.tabs.get(tabId);if(tab?.incognito)return {ok:false};
      if(excluded(tab.url,await getSettings()))return {ok:false};
      return {ok:await downloadWithSession(message.url,tab)};
    })().then(respond).catch(()=>respond({ok:false}));return true;
  }
  if(message?.type==='capture'||message?.type==='video'){
    (async()=>{const settings=await getSettings();if(_sender?.tab?.incognito||(_sender?.tab?.url&&excluded(_sender.tab.url,settings))||(_sender?.tab&&httpURL(_sender.url)&&excluded(_sender.url,settings)))return {ok:false};return transmit(message.url,message.type,'popup-or-overlay');})().then(respond).catch(()=>respond({ok:false}));return true;
  }
  if(message?.type==='media'){
    if(_sender?.tab&&_sender.frameId>0){respond({urls:[],metadata:[]});return false;}
    const id=_sender?.tab?.id??message.tabId;
    if(!Number.isInteger(id)||id<0){respond({urls:[]});return false;}
    Promise.all([chrome.storage.session.get('media_'+id),chrome.storage.session.get('media_meta_'+id)]).then(([v,m])=>respond({urls:v['media_'+id]??[],metadata:m['media_meta_'+id]??[]})).catch(()=>respond({urls:[],metadata:[]}));return true;
  }
  if(['download-dialog-start','download-dialog-browser'].includes(message?.type)){
    const id=message.id,validSender=Number.isSafeInteger(id)&&_sender?.url===chrome.runtime.getURL('download-dialog.html?id='+id);
    if(!validSender||!Number.isSafeInteger(id)){respond({ok:false});return false;}
    (async()=>{const [item]=await chrome.downloads.search({id});const settings=await getSettings();
      const url=item?.finalUrl||item?.url;
      if(!item||item.incognito)return {ok:false};
      if(message.type==='download-dialog-browser')return takeover.stop(id);
      if(excluded(url,settings)||(httpURL(item.referrer)&&excluded(item.referrer,settings)))return {ok:false};
      return takeover.start(id,{manual:true});
    })().then(respond).catch(()=>respond({ok:false}));return true;
  }
  return false;
});
