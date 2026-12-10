const $=id=>document.getElementById(id);
const strings={ar:{title:'معلومات ملف التحميل',filename:'اسم الملف',source:'المصدر',size:'الحجم',state:'الحالة',start:'تحميل باستخدام DownloadX',browser:'متابعة في المتصفح',notice:'يتحقق DownloadX من هوية الملف أولًا. يتوقف تنزيل المتصفح مؤقتًا فقط عند بدء النقل الآمن، ويُستأنف تلقائيًا إذا تعذر النقل.',unknown:'غير معروف',in_progress:'جارٍ التحميل في المتصفح',complete:'اكتمل في المتصفح',interrupted:'توقف تنزيل المتصفح',failed:'تعذر إرسال الطلب. ملف المتصفح محفوظ.',sent:'جارٍ التحقق من الملف بواسطة DownloadX.',invalid:'التنزيل غير متاح.'},en:{title:'Download File Info',filename:'File name',source:'Source',size:'Size',state:'Status',start:'Download with DownloadX',browser:'Continue in browser',notice:'DownloadX first verifies file identity. The browser pauses only for a safe transfer and resumes automatically if takeover fails.',unknown:'Unknown',in_progress:'Downloading in browser',complete:'Completed in browser',interrupted:'Browser transfer interrupted',failed:'Handoff failed. Browser download preserved.',sent:'DownloadX is verifying the file.',invalid:'Download unavailable.'}};
let lang='ar',busy=false,submitted=false,currentState='';
const phase={ar:{checking:'التحقق من هوية الملف…',transferring:'جارٍ التحميل بواسطة DownloadX',complete:'اكتمل التحميل بواسطة DownloadX بنجاح', 'browser-fallback':'يتابع المتصفح التنزيل (المصدر غير قابل للاستحواذ الآمن أو المحرك غير متاح)', 'browser-complete':'اكتمل الملف في المتصفح', 'resume-needed':'يرجى استئناف التنزيل من المتصفح'},en:{checking:'Verifying file identity…',transferring:'Downloading with DownloadX',complete:'DownloadX completed the verified file','browser-fallback':'Browser continues (safe takeover unavailable)','browser-complete':'Browser download completed','resume-needed':'Please resume the browser download'}};
const t=k=>strings[lang][k]??k;
const raw=new URLSearchParams(location.search).get('id');
const id=raw&&/^\d+$/.test(raw)?Number(raw):NaN;
const size=n=>{if(!Number.isFinite(n)||n<0)return t('unknown');const units=['B','KiB','MiB','GiB','TiB'];let i=0;while(n>=1024&&i<4){n/=1024;i++;}return n.toFixed(i?1:0)+' '+units[i];};
async function refresh(){
 if(!Number.isSafeInteger(id)){ $('status').textContent=t('invalid');return;}
 const [item]=await chrome.downloads.search({id});
 if(!item||item.incognito){$('status').textContent=t('invalid');$('start').disabled=true;return;}
 const url=item.finalUrl||item.url;let host='—',name='';
 try{const u=new URL(url);host=u.hostname;name=decodeURIComponent(u.pathname.split('/').pop()||'');}catch{}
 $('filename').textContent=(item.filename||'').split(/[\\/]/).pop()||name||t('unknown');
 $('source').textContent=host;$('size').textContent=size(item.totalBytes>=0?item.totalBytes:item.fileSize);
 const key='takeover_status_'+id;
 const record=(await chrome.storage.session.get(key))[key];
 currentState=record?.state||'';
 $('state').textContent=phase[lang][currentState]||t(item.state);
 if(currentState==='transferring'&&record.totalBytes>0)$('state').textContent+=' — '+Math.floor(record.bytes/record.totalBytes*100)+'%';
 if(currentState==='complete'&&record.filename)$('status').textContent=record.filename;
 $('start').disabled=busy||['checking','transferring','complete'].includes(currentState)||item.state==='complete';
}
(async()=>{
 const settings=await chrome.storage.local.get({language:'ar'});lang=settings.language==='en'?'en':'ar';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';
 for(const el of document.querySelectorAll('[data-text]'))el.textContent=t(el.dataset.text);
 $('notice').textContent=t('notice');
 $('browser').onclick=async()=>{try{const r=await chrome.runtime.sendMessage({type:'download-dialog-browser',id});if(r?.ok)window.close();else $('status').textContent=t('failed');}catch{window.close();}};
 $('start').onclick=async()=>{if(busy||['checking','transferring','complete','browser-complete'].includes(currentState))return;busy=true;$('start').disabled=true;
  try{const r=await chrome.runtime.sendMessage({type:'download-dialog-start',id});submitted=!!r?.ok;$('status').textContent=phase[lang][r?.state]||t(submitted?'sent':'failed');}catch{$('status').textContent=t('failed');}finally{busy=false;await refresh().catch(()=>{});}
 };
 await refresh();chrome.downloads.onChanged.addListener(delta=>{if(delta.id===id)refresh().catch(()=>{});});
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='session'&&changes['takeover_status_'+id])refresh().catch(()=>{});});
})().catch(()=>{$('status').textContent=t('invalid');});
