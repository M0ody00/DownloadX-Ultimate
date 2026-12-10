// No video-page script injection, decryption or cookie access.
(()=>{
 let button=null,video=null,language='ar',allowed=true;
 const msg={ar:'↓ تنزيل باستخدام DownloadX',en:'↓ Download using DownloadX'};
 const valid=url=>/^https?:\/\//i.test(url||'');
 const mediaURL=e=>[e?.currentSrc,e?.src,...(e?.querySelectorAll('source')??[])].map(x=>typeof x==='string'?x:x.src).find(valid);
 const hide=()=>{if(button)button.style.display='none';video=null;};
 function place(){
  if(!video||!button)return;
  const r=video.getBoundingClientRect();
  if(r.width<180||r.height<100||r.bottom<=0||r.top>=window.innerHeight){hide();return;}
  button.style.top=Math.max(8,r.top+12)+'px';button.style.left=Math.max(8,r.right-Math.min(r.width,238))+'px';
 }
 function show(target){
  if(!allowed||!valid(mediaURL(target)))return;
  if(!button){button=document.createElement('button');button.textContent=msg[language];button.type='button';
    Object.assign(button.style,{position:'fixed',zIndex:'2147483647',background:'#1764ac',color:'#fff',border:'1px solid #fff',borderRadius:'7px',padding:'8px 10px',font:'600 13px system-ui',cursor:'pointer',maxWidth:'230px'});
    button.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();const u=mediaURL(video);if(!valid(u))return;
      button.disabled=true;try{await browser.runtime.sendMessage({type:'video',url:u});}catch{}finally{button.disabled=false;}});
    document.documentElement.appendChild(button);
  }
  video=target;button.textContent=msg[language];button.style.display='block';place();
 }
 document.addEventListener('pointerover',e=>{let v=e.target?.closest?.('video');if(v)show(v);},true);
 document.addEventListener('pointerout',e=>{if(video===e.target)hide();},true);
 window.addEventListener('scroll',place,true);window.addEventListener('resize',place);
 browser.storage.local.get({language:'ar',showVideoButton:true}).then(v=>{language=v.language==='en'?'en':'ar';allowed=!!v.showVideoButton;}).catch(()=>{});
 browser.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;
  if(changes.language)language=changes.language.newValue==='en'?'en':'ar';
  if(changes.showVideoButton)allowed=!!changes.showVideoButton.newValue;
  if(button)button.textContent=msg[language];if(!allowed)hide();
 });
})();
