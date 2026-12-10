const $=id=>document.getElementById(id);
const strings={ar:{title:'معلومات ملف التحميل',filename:'اسم الملف',source:'المصدر',size:'الحجم',state:'الحالة',start:'تحميل باستخدام DownloadX',browser:'متابعة في المتصفح',notice:'التنزيل الأصلي مستمر في المتصفح لضمان عدم فقدان الملف. اختيار DownloadX يرسل طلبًا إضافيًا وقد ينتج نسخة ثانية.',unknown:'غير معروف',in_progress:'جارٍ التحميل في المتصفح',complete:'اكتمل في المتصفح',interrupted:'توقف تنزيل المتصفح',failed:'تعذر إرسال الطلب. ملف المتصفح محفوظ.',sent:'تم إرسال الطلب إلى DownloadX. لم يتم إلغاء تنزيل المتصفح.',invalid:'التنزيل غير متاح.'},en:{title:'Download File Info',filename:'File name',source:'Source',size:'Size',state:'Status',start:'Download with DownloadX',browser:'Continue in browser',notice:'The original browser transfer continues to prevent file loss. Choosing DownloadX sends another request and may produce a second copy.',unknown:'Unknown',in_progress:'Downloading in browser',complete:'Completed in browser',interrupted:'Browser transfer interrupted',failed:'Handoff failed. Browser download preserved.',sent:'Request sent to DownloadX. Browser download was not canceled.',invalid:'Download unavailable.'}};
let lang='ar',busy=false,submitted=false;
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
 $('state').textContent=t(item.state);$('start').disabled=busy||submitted;
}
(async()=>{
 const settings=await chrome.storage.local.get({language:'ar'});lang=settings.language==='en'?'en':'ar';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';
 for(const el of document.querySelectorAll('[data-text]'))el.textContent=t(el.dataset.text);
 $('notice').textContent=t('notice');
 $('browser').onclick=()=>window.close();
 $('start').onclick=async()=>{if(busy||submitted)return;busy=true;$('start').disabled=true;
  try{const r=await chrome.runtime.sendMessage({type:'download-dialog-start',id});submitted=!!r?.ok;$('status').textContent=t(submitted?'sent':'failed');}catch{$('status').textContent=t('failed');}finally{busy=false;$('start').disabled=submitted;}
 };
 await refresh();chrome.downloads.onChanged.addListener(delta=>{if(delta.id===id)refresh().catch(()=>{});});
})().catch(()=>{$('status').textContent=t('invalid');});
