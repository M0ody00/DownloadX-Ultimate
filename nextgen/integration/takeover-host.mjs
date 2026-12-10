// Native messaging engine: strict two-phase prepare/start, no session credential export.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {TransferTransport} from '../engine/lib/transport.mjs';
import {downloadFile} from '../engine/lib/downloader.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const controller=new AbortController();
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
let request=null,phase='idle',transport=null,buffer=Buffer.alloc(0),lastProgress=0,ended=false;
const send=(state,extra={})=>{
 if(ended)return;
 const raw=Buffer.from(JSON.stringify({schema:1,token:request?.token??null,state,...extra}));
 const length=Buffer.alloc(4);length.writeUInt32LE(raw.length);process.stdout.write(Buffer.concat([length,raw]));
};
const error=code=>Object.assign(new Error(code),{code});
const val=x=>Array.isArray(x)?String(x[0]??''):String(x??'');
const mime=x=>val(x).split(';')[0].trim().toLowerCase();
function validate(m){
 if(m?.schema!==1||m.action!=='prepare'||Object.keys(m).length!==8||!UUID.test(m.token||''))throw error('INVALID_MESSAGE');
 const url=new URL(m.url);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>16000)throw error('INVALID_URL');
 if(!Number.isSafeInteger(m.bytes)||m.bytes<=0||m.bytes>2**42||
  typeof m.etag!=='string'||!/^"[^"\r\n]{1,512}"$/.test(m.etag)||
  typeof m.mime!=='string'||!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(m.mime)||
  /^(text\/html|application\/xhtml\+xml)$/i.test(m.mime))throw error('INVALID_IDENTITY');
 if(typeof m.filename!=='string'||m.filename.length<1||m.filename.length>180||
  /[<>:"/\\|?*\x00-\x1f]/.test(m.filename)||/[. ]$/.test(m.filename)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(m.filename))throw error('INVALID_FILENAME');
 return {...m,url:url.href,mime:m.mime.toLowerCase()};
}
class VerifiedTransport extends TransferTransport{
 constructor(expected){super({timeoutMs:15000,concurrency:6,allowHttp2:true});this.expected=expected;}
 async request(url,options={}){
  const r=await super.request(url,options);
  if(r.status===200||r.status===206){
   const h=r.headers,e=this.expected;
   // A strong ETag and content type must match the browser's actual attachment.
   const range=/^bytes \d+-\d+\/(\d+)$/i.exec(val(h['content-range']));
   const length=r.status===206?Number(range?.[1]):Number(val(h['content-length']));
   if(r.finalUrl!==e.url||r.crossedOrigin||val(h.etag)!==e.etag||mime(h['content-type'])!==e.mime||
      length!==e.bytes||!['','identity'].includes(val(h['content-encoding']).toLowerCase())){
    r.stream.destroy();throw error('SOURCE_CHANGED_TAKEOVER_IDENTITY');
   }
  }
  return r;
 }
}
async function directory(parent,name){
 const target=path.join(parent,name);
 await fs.mkdir(target,{recursive:false}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const st=await fs.lstat(target);
 if(!st.isDirectory()||st.isSymbolicLink())throw error('UNSAFE_OUTPUT_DIRECTORY');
 const resolved=await fs.realpath(target);
 if(path.resolve(resolved).toLowerCase()!==path.resolve(target).toLowerCase())throw error('UNSAFE_OUTPUT_DIRECTORY');
 return target;
}
async function prepare(m){
 request=validate(m);phase='preparing';
 const marker=await fs.lstat(path.join(root,'portable.flag'));
 if(!marker.isFile()||marker.isSymbolicLink()||path.resolve(await fs.realpath(root)).toLowerCase()!==root.toLowerCase())throw error('CANONICAL_ROOT_REQUIRED');
 transport=new VerifiedTransport(request);
 const result=await transport.request(request.url,{headers:{range:'bytes=0-0'},signal:controller.signal});
 if(result.status!==206&&result.status!==200){result.stream.destroy();throw error('BROWSER_SESSION_REQUIRED');}
 if(result.status===206){
  if(val(result.headers['content-range'])!=='bytes 0-0/'+request.bytes){result.stream.destroy();throw error('SOURCE_CHANGED_TAKEOVER_RANGE');}
  let n=0;for await(const b of result.stream)n+=b.length;
  if(n!==1)throw error('SOURCE_CHANGED_TAKEOVER_RANGE');
 }else result.stream.destroy();
 if(controller.signal.aborted)throw error('CANCELED');
 phase='ready';send('ready',{bytes:request.bytes,etag:request.etag});
}
async function download(){
 phase='transferring';
 const folder=await directory(await directory(root,'Downloads'),'Takeover');
 const owned=path.join(folder,request.token);
 await fs.mkdir(owned,{recursive:false}); // exclusive, never overwrite a pre-existing user file
 const output=path.join(owned,request.filename);
 const result=await downloadFile({url:request.url,output,transport,signal:controller.signal,
  maxBytes:request.bytes,concurrency:6,adaptiveConcurrency:true,autoChunking:true,dynamicSegmentation:true,retries:3},event=>{
   if(event.state==='progress'||event.state==='started'||event.state==='adaptive'){
    const now=Date.now();
    if(now-lastProgress>=500){lastProgress=now;send('progress',{bytes:Math.max(0,Math.min(request.bytes,event.bytes??0))});}
   }
 });
 if(controller.signal.aborted||result.bytes!==request.bytes)throw error('INCOMPLETE_TRANSFER');
 // The native file is not executed; preserve Windows Internet zone marking.
 if(process.platform==='win32')await fs.writeFile(output+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\n',{flag:'wx'});
 const h=crypto.createHash('sha256');let length=0;
 for await(const piece of fsSync.createReadStream(output)){if(controller.signal.aborted)throw error('CANCELED');length+=piece.length;h.update(piece);}
 if(length!==request.bytes||(await fs.stat(output)).size!==length)throw error('INCOMPLETE_FILE');
 const sha256=h.digest('hex');
 const receipts=await directory(await directory(root,'State'),'TakeoverReceipts');
 const receipt=path.join(receipts,request.token+'.json');
 const handle=await fs.open(receipt,'wx',0o600);
 try{await handle.writeFile(JSON.stringify({schema:1,type:'takeover-completed',filename:output,bytes:length,sha256,completedUtc:new Date().toISOString()}));await handle.sync();}finally{await handle.close();}
 phase='complete';send('complete',{verified:true,bytes:length,etag:request.etag,sha256,filename:output});
 transport.close();
}
function fail(e){if(phase==='failed'||phase==='complete')return;phase='failed';controller.abort();transport?.close();send('error',{code:typeof e?.code==='string'&&/^[A-Z_0-9]+$/.test(e.code)?e.code:'TAKEOVER_FAILED'});}
function receive(m){
 if(phase==='idle'&&m?.schema===1&&['media-catalog','media-download'].includes(m.action)&&UUID.test(m.token||'')&&typeof m.url==='string'&&m.url.length<=16000&&Object.keys(m).length===(m.action==='media-catalog'?4:5)&&(m.action==='media-catalog'||typeof m.formatId==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/.test(m.formatId))){
  request={token:m.token};phase='media';
  void import('./native-media.mjs').then(({runNativeMedia})=>runNativeMedia(root,m,{signal:controller.signal,onProgress:percent=>send('media-progress',{percent})})).then(result=>{if(controller.signal.aborted)return;phase='complete';send(m.action==='media-catalog'?'media-catalog':'media-complete',{result});}).catch(fail);return;
 }
 if(phase==='idle'&&m?.schema===1&&m.action==='health'&&Object.keys(m).length===3&&UUID.test(m.token||'')){
  request={token:m.token};phase='health';
  void (async()=>{const marker=await fs.lstat(path.join(root,'portable.flag'));if(!marker.isFile()||marker.isSymbolicLink())throw error('CANONICAL_ROOT_REQUIRED');send('health',{ok:true,protocol:1,version:'0.5.0',engine:'NextGen',nodeMajor:Number(process.versions.node.split('.')[0])});phase='complete';})().catch(fail);return;
 }
 if(phase==='idle'){if(m?.action!=='prepare'){fail(error('INVALID_MESSAGE'));return;}void prepare(m).catch(fail);return;}
 if(m?.schema!==1||m.token!==request?.token){fail(error('INVALID_MESSAGE'));return;}
 if(m.action==='abort'){fail(error('CANCELED'));return;}
 if(m.action==='start'&&phase==='ready'){void download().catch(fail);return;}
 fail(error('INVALID_STATE'));
}
process.stdin.on('data',piece=>{
 if(ended)return;
 buffer=Buffer.concat([buffer,piece]);
 while(buffer.length>=4){
  const n=buffer.readUInt32LE(0);
  if(n<2||n>65536){fail(error('INVALID_FRAME'));process.stdin.pause();return;}
  if(buffer.length<n+4)return;
  const raw=buffer.subarray(4,n+4);buffer=buffer.subarray(n+4);
  try{receive(JSON.parse(raw.toString('utf8')));}catch(e){fail(e);}
 }
});
process.stdin.on('end',()=>{ended=true;controller.abort();transport?.close();});
process.stdin.on('error',()=>{ended=true;controller.abort();transport?.close();});
process.stdout.on('error',()=>{ended=true;controller.abort();transport?.close();process.stdin.pause();});
