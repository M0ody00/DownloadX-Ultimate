// DownloadX NextGen v6: one bounded JSON request over stdin; optional later
// {"schema":1,"action":"cancel"} line pauses gracefully without SIGKILL.
// Legacy single JSON messages closed by EOF remain compatible.
import { StringDecoder } from 'node:string_decoder';
import { downloadFile } from './lib/downloader.mjs';
import { safeDiagnostic } from '../security/diagnostics.mjs';

const MAX_BYTES = 256 * 1024;
const controller = new AbortController();
for (const event of ['SIGINT','SIGTERM']) process.once(event,()=>controller.abort());
const publish=value=>process.stdout.write(JSON.stringify(value)+'\n');
function receiveRequestAndControl() {
 const utf8=new StringDecoder('utf8');
 let buffer='',accepted=false,done=false;
 let firstResolve,firstReject;
 const result=new Promise((resolve,reject)=>{firstResolve=resolve;firstReject=reject});
 function finishError(error){
  if(!accepted&&!done){done=true;firstReject(error);}
  else controller.abort();
 }
 function handleLine(raw){
  // Legacy Windows StreamWriter may emit a UTF-8 BOM before the first JSON frame.
  if(!accepted && raw.charCodeAt(0)===0xFEFF)raw=raw.slice(1);
  if(!raw.trim())return;
  if(Buffer.byteLength(raw,'utf8')>MAX_BYTES){finishError(new Error('REQUEST_TOO_LARGE'));return;}
  let message;
  try{message=JSON.parse(raw)}catch{finishError(new Error('REQUEST_INVALID_JSON'));return;}
  if(!accepted){
   if(!message||Array.isArray(message)||typeof message!=='object'||message.schema!==1){
    finishError(new Error('UNSUPPORTED_REQUEST_SCHEMA'));return;
   }
   if(message.action!=='download'){finishError(new Error('UNSUPPORTED_ACTION'));return;}
   accepted=true;
   const {schema,action,...options}=message;
   firstResolve(options);
  } else if(message?.schema===1&&message?.action==='cancel')controller.abort();
  else finishError(new Error('INVALID_CONTROL_MESSAGE'));
 }
 function data(chunk){
  buffer+=utf8.write(chunk);
  if(Buffer.byteLength(buffer,'utf8')>MAX_BYTES){finishError(new Error('REQUEST_TOO_LARGE'));cleanup();return;}
  let idx;
  while((idx=buffer.indexOf('\n'))!==-1){
   const line=buffer.slice(0,idx);buffer=buffer.slice(idx+1);
   handleLine(line);
   if(done)break;
  }
 }
 function end(){buffer+=utf8.end();if(buffer.trim())handleLine(buffer);
  if(!accepted&&!done)finishError(new Error('REQUEST_MISSING'));
 }
 function cleanup(){process.stdin.off('data',data);process.stdin.off('end',end);process.stdin.pause();}
 process.stdin.on('data',data);process.stdin.once('end',end);
 process.stdin.resume();
 return {result,cleanup};
}
const channel=receiveRequestAndControl();
try {
 const request=await channel.result;
 const output=await downloadFile({...request,signal:controller.signal},event=>{
  // Nothing containing signed URLs/cookies/headers is forwarded to the WinForms UI.
  const {state,bytes,totalBytes,speedBytesPerSec,etaSeconds,protocol,resumed,mode,code,workers,chunkBytes,type,cooldownMs,status}=event;
  publish({state,bytes,totalBytes,speedBytesPerSec,etaSeconds,protocol,resumed,mode,code,workers,chunkBytes,type,cooldownMs,status});
 });
 publish({state:'success',bytes:output.bytes,protocol:output.protocol});
} catch (err) {
 publish({state:controller.signal.aborted?'canceled':'failed',reasonCode:err.status??null,
  message:safeDiagnostic(err,500)});
 process.exitCode=controller.signal.aborted?130:1;
} finally {channel.cleanup();}
