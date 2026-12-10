const $=id=>document.getElementById(id);
const locale={
 ar:{auto:'الالتقاط التلقائي',video:'فتح الصفحة في أداة الفيديو',scan:'البحث عن وسائط',
  notice:'يحتفظ DownloadX بتنزيل المتصفح الأصلي. قد تظهر نسختان من الملف.',
  noMedia:'لا توجد روابط وسائط مباشرة مدعومة',invalid:'افتح صفحة HTTP(S) أولًا',
  send:'إرسال إلى DownloadX',sent:'أُرسل الطلب',failed:'تعذّر التواصل مع البرنامج'},
 en:{auto:'Automatic capture',video:'Open page in video selector',scan:'Find media',
  notice:'DownloadX keeps the original browser download as a backup; duplicates may occur.',
  noMedia:'No direct media links detected',invalid:'Open an HTTP(S) page first',
  send:'Send to DownloadX',sent:'Request delivered',failed:'Could not contact DownloadX'}
};
let lang='ar',tab=null;
const t=k=>locale[lang][k];
const status=text=>$('status').textContent=text;
function render(){document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';
 for(const e of document.querySelectorAll('[data-text]'))e.textContent=t(e.dataset.text);}
async function send(url,type='capture'){
 status(t('send'));
 try{const r=await browser.runtime.sendMessage({type,url});status(r?.ok?t('sent'):t('failed'));}
 catch{status(t('failed'));}
}
async function media(){
 $('media').replaceChildren();if(!tab){status(t('invalid'));return;}
 const result=await browser.runtime.sendMessage({type:'media',tabId:tab.id});
 const seen=[...new Set((result?.urls||[]).filter(u=>/^https?:\/\//.test(u)))];
 if(!seen.length){status(t('noMedia'));return;}
 for(const url of seen){const box=document.createElement('div');box.className='media-entry';
  const label=document.createElement('div');label.className='url';label.textContent=url;
  const button=document.createElement('button');button.textContent=t('send');
  button.addEventListener('click',()=>send(url,'video'));box.append(label,button);$('media').append(box);}
}
document.addEventListener('DOMContentLoaded',async()=>{
 tab=(await browser.tabs.query({active:true,currentWindow:true}))[0]||null;
 const cfg=await browser.storage.local.get({language:'ar',autoCapture:true});
 lang=cfg.language==='en'?'en':'ar';render();$('language').value=lang;$('auto').checked=cfg.autoCapture;
 $('language').onchange=async()=>{lang=$('language').value;await browser.storage.local.set({language:lang});render();await media();};
 $('auto').onchange=()=>browser.storage.local.set({autoCapture:$('auto').checked});
 $('video').onclick=()=>tab?.url?.startsWith('http')?send(tab.url,'video'):status(t('invalid'));
 $('scan').onclick=media;await media();
});
