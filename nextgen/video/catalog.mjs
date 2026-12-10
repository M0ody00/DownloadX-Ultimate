// Convert locally produced yt-dlp metadata to bounded UI-safe records.
// Raw URLs, headers, cookies and extractor diagnostics never leave this module.
const idPattern=/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/;
const clean=(v,max=32)=>typeof v==='string'?v.replace(/[^a-zA-Z0-9_.+-]/g,'').slice(0,max):'';
const number=(v,max)=>Number.isFinite(v)&&v>0&&v<=max?v:null;
export function normalizeCatalog(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw._type==='playlist'||raw.has_drm===true)throw Error('MEDIA_CATALOG_UNSUPPORTED');
 if(!Array.isArray(raw.formats))throw Error('MEDIA_FORMATS_MISSING');
 const seen=new Set(),formats=[];
 for(const f of raw.formats.slice(0,2000)){
  if(!f||f.has_drm===true||typeof f.format_id!=='string'||!idPattern.test(f.format_id)||seen.has(f.format_id))continue;
  const video=typeof f.vcodec==='string'&&f.vcodec!=='none',audio=typeof f.acodec==='string'&&f.acodec!=='none';
  const unknown=!video&&!audio&&/^(mp4|webm|mkv|mov|mp3|m4a|aac|opus|ogg|wav|flac)$/.test(clean(f.ext))&&f.vcodec!=='none'&&f.acodec!=='none';
  if(!video&&!audio&&!unknown)continue;
  seen.add(f.format_id);
  formats.push({id:f.format_id,container:clean(f.ext),kind:unknown?'unknown':video?(audio?'combined':'video'):'audio',
   width:video?number(f.width,16384):null,height:video?number(f.height,16384):null,
   fps:video?number(f.fps,1000):null,bitrateKbps:number(f.tbr??f.abr,1000000),
   bytes:number(f.filesize,2**45),estimatedBytes:f.filesize?null:number(f.filesize_approx,2**45),
   videoCodec:video?clean(f.vcodec):null,audioCodec:audio?clean(f.acodec):null});
 }
 formats.sort((a,b)=>(b.height||0)-(a.height||0)||(b.bitrateKbps||0)-(a.bitrateKbps||0)||a.id.localeCompare(b.id));
 return {schema:1,formats:formats.slice(0,200),durationSeconds:number(raw.duration,864000),protectedFormatsExcluded:true};
}
