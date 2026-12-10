/* Firefox MV3 event-page candidate. No raw cookies/Authorization or DRM interception. */
(() => {
  'use strict';
  const HOST = 'com.downloadx.host';
  const SESSION_HOST = 'com.downloadx.session';
  const MIME = /^(video\/|audio\/|application\/(?:zip|pdf|octet-stream|x-7z-compressed|x-rar-compressed))/i;
  const EXT = /\.(?:zip|rar|7z|iso|exe|msi|apk|pdf|docx?|xlsx?|pptx?|mp4|mkv|mov|avi|webm|mp3|m4a|flac|m3u8|mpd)(?:[?#]|$)/i;
  const MEDIA = /\.(?:m3u8|mpd|mp4|webm|mkv|mov|ts|m4a|mp3|wav|flac)(?:[?#]|$)/i;
  const titles={ar:{link:'تنزيل الرابط باستخدام DownloadX',video:'تنزيل الفيديو باستخدام DownloadX',session:'تنزيل بجلسة المتصفح (الحساب الحالي)'},
    en:{link:'Download link with DownloadX',video:'Download video with DownloadX',session:'Download with signed-in browser session'}};
  const recent=new Map();
  const mediaByTab=new Map();
  async function settings(){return {...{autoCapture:true,excludedHosts:[],language:'ar'},
    ...await browser.storage.local.get(['autoCapture','excludedHosts','language'])};}
  function valid(url){
    try{const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)&&
      !parsed.username&&!parsed.password&&url.length<=16000;}catch{return false;}
  }
  function excluded(url,list){
    const hostname=new URL(url).hostname.toLowerCase();
    return (Array.isArray(list)?list:[]).some(raw=>{
      const suffix=String(raw).toLowerCase().trim();
      return suffix===hostname || (suffix.startsWith('.')&&hostname.endsWith(suffix));
    });
  }
  async function native(url,type='capture',source='manual'){
    if(!valid(url))return {ok:false,message:'Invalid HTTP(S) link'};
    const opt=await settings();
    if(excluded(url,opt.excludedHosts))return {ok:false,message:'Website excluded'};
    try{return await browser.runtime.sendNativeMessage(HOST,{type,url,source})||{ok:false,message:'No native host response'};}
    catch(e){console.warn('DownloadX Firefox handoff unavailable; browser download preserved.');
      return {ok:false,message:String(e.message).slice(0,150)};}
  }
  async function createMenus(){
    const opt=await settings(),label=titles[opt.language==='en'?'en':'ar'];
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({id:'downloadx-link',title:label.link,contexts:['link']});
    browser.contextMenus.create({id:'downloadx-video',title:label.video,contexts:['video','audio']});
    browser.contextMenus.create({id:'downloadx-session',title:label.session,contexts:['link']});
  }
  browser.runtime.onInstalled.addListener(()=>{createMenus().catch(()=>{});});
  browser.runtime.onStartup?.addListener(()=>{createMenus().catch(()=>{});});
  browser.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||!changes.language)return;
    const label=titles[changes.language.newValue==='en'?'en':'ar'];
    browser.contextMenus.update('downloadx-link',{title:label.link}).catch(()=>{});
    browser.contextMenus.update('downloadx-video',{title:label.video}).catch(()=>{});
    browser.contextMenus.update('downloadx-session',{title:label.session}).catch(()=>{});
  });
  // Keep session credentials in the browser. Refuse private/container identities
  // unless the default browser store is known; no cookies permission is requested.
  async function downloadWithSession(url,tab){
    if(!valid(url)||new URL(url).protocol!=='https:'||tab?.incognito||
       (tab?.cookieStoreId&&tab.cookieStoreId!=='firefox-default'))return;
    const opt=await settings();if(excluded(url,opt.excludedHosts))return;
    const id=await browser.downloads.download({url,saveAs:true,conflictAction:'uniquify'});
    await reportCompletedSession(id);
  }
  async function reportCompletedSession(id){
    if(!Number.isInteger(id)||id<0||!browser.downloads.search||!browser.runtime.id)return;
    const [item]=await browser.downloads.search({id});
    if(!item||item.byExtensionId!==browser.runtime.id||item.incognito||item.state!=='complete'||item.exists===false||
       !item.filename||!item.startTime||!Number.isSafeInteger(item.fileSize)||item.fileSize<0)return;
    try{await browser.runtime.sendNativeMessage(SESSION_HOST,{schema:1,type:'browser-completed',browser:'firefox',
      downloadId:id,bytes:item.fileSize,filename:item.filename,startTime:item.startTime});}catch{}
  }
  browser.downloads.onChanged?.addListener(delta=>{
    if(delta.state?.current==='complete')return reportCompletedSession(delta.id).catch(()=>{});
  });
  browser.contextMenus.onClicked.addListener((info,tab)=>{
    const url=info.linkUrl||info.srcUrl;
    if(info.menuItemId==='downloadx-session')return downloadWithSession(url,tab).catch(()=>console.warn('Browser session download unavailable.'));
    void native(url,info.menuItemId==='downloadx-video'?'video':'capture','firefox-context');
  });
  browser.downloads.onCreated.addListener(async item=>{
    try{
      if(item.byExtensionId&&item.byExtensionId===browser.runtime.id)return;
      const url=item.finalUrl||item.url;
      if(!valid(url)||!(EXT.test(url)||EXT.test(item.filename||'')||MIME.test(item.mime||'')))return;
      const opt=await settings();
      if(opt.autoCapture===false||excluded(url,opt.excludedHosts))return;
      const now=Date.now();
      for(const [id,stamp] of recent)if(now-stamp>60000)recent.delete(id);
      if(recent.has(item.id))return;
      recent.set(item.id,now);if(recent.size>500)recent.delete(recent.keys().next().value);
      await native(url,'capture','firefox-auto');
      // Original browser transfer NEVER canceled upon queue acknowledgement.
    }catch{console.warn('Firefox download preserved; handoff skipped.');}
  });
  browser.webRequest.onCompleted.addListener(evt=>{
    if(evt.tabId<0||!valid(evt.url)||!MEDIA.test(evt.url))return;
    const old=mediaByTab.get(evt.tabId)||[];
    mediaByTab.set(evt.tabId,[evt.url,...old.filter(u=>u!==evt.url)].slice(0,30));
    if(mediaByTab.size>60)mediaByTab.delete(mediaByTab.keys().next().value);
    if(browser.tabs.sendMessage)browser.tabs.sendMessage(evt.tabId,{type:'dx-media-update',urls:mediaByTab.get(evt.tabId)||[]}).catch(()=>{});
  },{urls:['http://*/*','https://*/*']});
  browser.tabs.onRemoved.addListener(tabId=>mediaByTab.delete(tabId));
  browser.tabs.onUpdated?.addListener((id,change)=>{if(change.status==='loading'||change.url)mediaByTab.delete(id);});
  browser.runtime.onMessage.addListener(async (message,sender)=>{
    if(message?.type==='capture'||message?.type==='video')return native(message.url,message.type,'firefox-popup-or-overlay');
    if(message?.type==='media')return {urls:mediaByTab.get(sender?.tab?.id??message.tabId)||[]};
    return {ok:false,message:'Unsupported message'};
  });
})();
