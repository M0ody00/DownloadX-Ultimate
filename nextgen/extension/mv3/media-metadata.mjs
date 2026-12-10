// Metadata only: observe the response actually received by the browser.
const extPattern=/\.(m3u8|mpd|mp4|webm|mkv|mov|m4a|mp3|wav|flac|aac|ogg|ogv|opus|avi|mpeg|m4v)(?:[?#]|$)/i;
const fragments=/\.(?:ts|m4s|cmfv|cmfa)(?:[?#]|$)/i;
export function mediaDescriptor(event){
 if(!event||!Number.isInteger(event.tabId)||event.tabId<0||event.incognito||event.statusCode>=400||event.method&&event.method!=='GET')return null;
 let u;try{u=new URL(event.url)}catch{return null}
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>16000||fragments.test(u.href))return null;
 const headers=Object.fromEntries((event.responseHeaders||[]).map(h=>[String(h.name).toLowerCase(),String(h.value||'')]));
 const mime=(headers['content-type']||'').split(';')[0].trim().toLowerCase();
 const ext=extPattern.exec(u.href)?.[1]?.toLowerCase()||'';
 const manifest=ext==='m3u8'||/mpegurl/.test(mime)?'HLS':ext==='mpd'||mime==='application/dash+xml'?'DASH':null;
 if(!ext&&!manifest&&!/^(video|audio)\//.test(mime))return null;
 // Reject HTML error/login responses even when the URL has a media extension.
 if(/^(text\/html|application\/xhtml\+xml)$/.test(mime))return null;
 const range=/^bytes \d+-\d+\/(\d+)$/.exec(headers['content-range']||'');
 const length=Number(range?.[1]??(event.statusCode===206?NaN:headers['content-length']));
 return {url:u.href,format:manifest||ext.toUpperCase()||(mime.split('/')[1]||'MEDIA').toUpperCase().slice(0,24),
  kind:manifest?'stream':mime.startsWith('audio/')||/^(mp3|m4a|wav|flac|aac|opus)$/.test(ext)?'audio':'video',
  bytes:Number.isSafeInteger(length)&&length>0?length:null};
}
export function mergeMedia(previous,next,limit=30){
 if(!next)return Array.isArray(previous)?previous.slice(0,limit):[];
 const old=(Array.isArray(previous)?previous:[]).find(x=>x.url===next.url);
 const item={...next,bytes:next.bytes??old?.bytes??null};
 return [item,...(Array.isArray(previous)?previous:[]).filter(x=>x.url!==next.url)].slice(0,limit);
}
