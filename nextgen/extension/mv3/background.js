import { captureDecision, RecentCaptureGuard, nativeCapturePayload } from './capture-policy.mjs';

const HOST='com.downloadx.host';
const SESSION_HOST='com.downloadx.session';
const defaults={ autoCapture:true,excludedHosts:[],language:'ar',showVideoButton:true };
const guard=new RecentCaptureGuard({ ttlMs: 120000 });
const videoRegex=/\.(?:m3u8|mpd|mp4|webm|mkv|mov|ts|m4a|mp3|wav|flac)(?:[?#]|$)/i;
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
  await reportCompletedSession(id);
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
chrome.downloads.onCreated.addListener(async item=>{
  try{
    if(item.byExtensionId&&item.byExtensionId===chrome.runtime.id)return;
    const settings=await getSettings();
    const decision=captureDecision(item,settings);
    if(!decision.capture||!guard.shouldCapture(item.id))return;
    const result=await sendNative(nativeCapturePayload(item,decision));
    if(!result.ok)console.warn('DownloadX: native handoff failed, preserving browser download.');
    // Never cancel the original: queue acknowledgement is not download completion.
  }catch(e){console.warn('DownloadX capture skipped; browser download preserved.');}
});
chrome.webRequest.onCompleted.addListener(async event=>{
  if(event.tabId<0||!httpURL(event.url)||!videoRegex.test(event.url))return;
  const key='media_'+event.tabId;
  const saved=await chrome.storage.session.get(key);
  const previous=saved[key]??[];
  await chrome.storage.session.set({[key]:[event.url,...previous.filter(u=>u!==event.url)].slice(0,30)});
},{urls:['http://*/*','https://*/*']});
chrome.tabs.onRemoved.addListener(tabId=>chrome.storage.session.remove('media_'+tabId));
chrome.runtime.onMessage.addListener((message,_sender,respond)=>{
  if(message?.type==='capture'||message?.type==='video'){
    transmit(message.url,message.type,'popup-or-overlay').then(respond);return true;
  }
  if(message?.type==='media'){
    chrome.storage.session.get('media_'+message.tabId).then(v=>respond({urls:v['media_'+message.tabId]??[]}));return true;
  }
  return false;
});
