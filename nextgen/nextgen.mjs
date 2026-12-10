// Offline NextGen orchestrator. One bounded JSON command from stdin, no shell invocation.
// The Windows v0.9 executable is NOT modified by invoking this tool.
import { downloadFile } from './engine/lib/downloader.mjs';
import { safeDiagnostic } from './security/diagnostics.mjs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { inspectDownload } from './engine/lib/preflight.mjs';
import { createBatchPlan, runBatch } from './batch/plan.mjs';
import { mirrorWebsite } from './site/mirror.mjs';
import { planVideoCommand } from './video/video-plan.mjs';
import {executeVideo} from './video/runner.mjs';

export async function processRequest(command,{signal,onEvent=()=>{},downloader=downloadFile,inspect=inspectDownload,mirror=mirrorWebsite,video=executeVideo}={}){
 if(!command || Array.isArray(command) || typeof command!=='object' || command.schema!==1)
  throw new Error('INVALID_REQUEST_SCHEMA');
 switch(command.action){
  case 'download': {
   const {schema,action,...options}=command;
   const result=await downloader({...options,signal},onEvent);
   return {action:'download',bytes:result.bytes,protocol:result.protocol};
  }
  case 'inspect':{
   if(typeof command.url!=='string')throw new Error('URL_REQUIRED');
   return {action:'inspect',...(await inspect(command.url,{proxy:command.proxy??null,timeoutMs:command.timeoutMs??15000}))};
  }
  case 'batch':{
   const plan=createBatchPlan(command.urls,command.settings);
   return {action:'batch',...await runBatch(plan,{signal,onEvent,downloader})};
  }
  case 'mirror':{
   const options=command.options;
   if(!options||typeof options!=='object')throw new Error('MIRROR_OPTIONS_REQUIRED');
   return {action:'mirror',...await mirror(options)};
  }
  case 'video-catalog':{
   if(!command.options||typeof command.options!=='object')throw Error('VIDEO_OPTIONS_REQUIRED');
   return {action:'video-catalog',...await video({...command.options,mode:'catalog'},{signal,onOutput:onEvent,timeoutMs:45000})};
  }
  case 'video-plan':{
   const options=command.options;
   const plan=planVideoCommand(options);
   // The planner only returns validated command metadata, it NEVER runs yt-dlp.
   return {action:'video-plan',tool:plan.exe,args:plan.args.map(value=>value===options.url||value===new URL(options.url).href?'[URL_REDACTED]':value)};
  }
  default:throw new Error('UNSUPPORTED_REQUEST_ACTION');
 }
}

async function main(){
 const max=512*1024;
 let total=0;const chunks=[];
 for await(const chunk of process.stdin){
  total+=chunk.length;if(total>max)throw new Error('REQUEST_TOO_LARGE');chunks.push(chunk);
 }
 if(!total)throw new Error('REQUEST_MISSING');
 const req=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const abort=new AbortController();
 for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>abort.abort());
 const result=await processRequest(req,{signal:abort.signal,
   onEvent:event=>process.stdout.write(JSON.stringify({event:{...event, message:event.message?safeDiagnostic(event.message):undefined}})+'\n')});
 // Do not log request URLs, cookies, or query-string tokens.
 process.stdout.write(JSON.stringify({ok:true,result})+'\n');
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(err=>{process.stdout.write(JSON.stringify({ok:false,error:safeDiagnostic(err,300)})+'\n');process.exitCode=1;});
}
