const $=id=>document.getElementById(id);
const locale={
 ar:{auto:'الالتقاط التلقائي',takeover:'الاستحواذ الآمن التلقائي',video:'فتح الصفحة في أداة الفيديو',scan:'البحث عن وسائط',notice:'يستحوذ DownloadX على الملفات ذات الهوية المؤكدة. يستمر المتصفح عند تعذّر الاستحواذ أو الحاجة إلى جلسة الحساب.',noMedia:'لا توجد روابط وسائط مباشرة مدعومة',invalid:'افتح صفحة HTTP(S) أولًا',send:'إرسال إلى DownloadX',sent:'أُرسل الطلب',failed:'فشل التواصل مع البرنامج'},
 en:{auto:'Automatic capture',takeover:'Automatic verified takeover',video:'Open page in video selector',scan:'Find media',notice:'DownloadX takes over verified downloads; the browser remains the fallback for unsupported or session-dependent files.',noMedia:'No direct media links detected',invalid:'Open an HTTP(S) page first',send:'Send to DownloadX',sent:'Request delivered',failed:'Could not contact DownloadX'}
};
let language='ar',tab=null;
const t=key=>locale[language][key];
const status=text=>$('status').textContent=text;
function render(){document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';for(const e of document.querySelectorAll('[data-text]'))e.textContent=t(e.dataset.text);}
async function send(url,type='capture'){
 status(t('send'));
 const result=await chrome.runtime.sendMessage({type,url});
 status(result?.ok?t('sent'):t('failed'));
}
async function media(){
 $('media').replaceChildren();
 if(!tab){status(t('invalid'));return;}
 const v=await chrome.runtime.sendMessage({type:'media',tabId:tab.id});
 const seen=[...new Set((v?.urls??[]).filter(url=>/^https?:\/\//.test(url)))];
 if(!seen.length){status(t('noMedia'));return;}
 for(const url of seen){const el=document.createElement('div');el.className='media-entry';
   const label=document.createElement('div');label.className='url';label.textContent=url;
   const action=document.createElement('button');action.textContent=t('send');action.addEventListener('click',()=>send(url,'video'));
   el.append(label,action);$('media').append(el);}
}
document.addEventListener('DOMContentLoaded',async()=>{
 tab=(await chrome.tabs.query({active:true,currentWindow:true}))[0]??null;
 const settings=await chrome.storage.local.get({language:'ar',autoCapture:true,autoTakeover:true});language=settings.language==='en'?'en':'ar';render();
 $('language').value=language;$('auto').checked=settings.autoCapture;$('takeover').checked=settings.autoTakeover;
 $('language').onchange=async()=>{language=$('language').value;await chrome.storage.local.set({language});render();await media();};
 $('auto').onchange=()=>chrome.storage.local.set({autoCapture:$('auto').checked});
 $('takeover').onchange=()=>chrome.storage.local.set({autoTakeover:$('takeover').checked});
 $('video').onclick=()=>tab?.url?.startsWith('http')?send(tab.url,'video'):status(t('invalid'));
 $('scan').onclick=media;
 await media();
});
