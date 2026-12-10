import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { planVideoCommand } from './video-plan.mjs';
import { normalizeCatalog } from './catalog.mjs';

/** Execute a validated video plan without invoking a command interpreter. */
export async function executeBounded({ exe, args }, { signal, onOutput = () => {}, timeoutMs=3600000, captureJson=false } = {}) {
  if (!Array.isArray(args) || args.some(x=>typeof x!=='string')) throw new Error('VIDEO_ARGUMENTS_INVALID');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 24*3600000) throw new Error('VIDEO_TIMEOUT_INVALID');
  await fs.access(exe);
  return await new Promise((resolve, reject) => {
    const child=spawn(exe,args,{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let settled=false, stdout='', stderr='', interrupted=false, overflow=false, jsonBytes=0;const jsonChunks=[];
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      if(error)reject(error);else resolve(value);};
    const cancel=()=>{interrupted=true;child.kill();};
    const timer=setTimeout(()=>{interrupted=true;child.kill();},timeoutMs);
    if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
    child.once('error',error=>finish(error));
    child.stdout.on('data',buffer=>{
      if(captureJson){jsonBytes+=buffer.length;if(jsonBytes>2*1024*1024){overflow=true;child.kill();return;}jsonChunks.push(buffer);return;}
      const str=buffer.toString('utf8');stdout=(stdout+str).slice(-100000);
      // Binary tools may print signed URLs, cookies, or local paths (sometimes
      // split across stdout chunks). Never forward untrusted text to GUI logs.
      const progress = /\[download\]\s+(\d{1,3}(?:\.\d+)?)%/.exec(str);
      if(progress)onOutput({stream:'stdout',state:'download',percent:Math.min(100,Number(progress[1]))});
      else onOutput({stream:'stdout',state:'tool-output'});
    });
    child.stderr.on('data',buffer=>{
      const str=buffer.toString('utf8');stderr=(stderr+str).slice(-30000);
      onOutput({stream:'stderr',state:'tool-diagnostic'});
    });
    child.once('close',(code,_signal)=>{
      if(overflow)finish(new Error('VIDEO_CATALOG_TOO_LARGE'));
      else if(interrupted)finish(new Error(signal?.aborted?'VIDEO_CANCELED':'VIDEO_TIMEOUT'));
      else if(code!==0)finish(new Error(`VIDEO_TOOL_EXIT_${code}`));
      else if(captureJson){try{finish(null,normalizeCatalog(JSON.parse(Buffer.concat(jsonChunks).toString('utf8'))));}catch{finish(new Error('VIDEO_CATALOG_INVALID'));}}
      else finish(null,{exitCode:code,stdout,stderr});
    });
  });
}

export async function executeVideo(input,opts={}) {
  const plan=planVideoCommand(input);
  await fs.access(input.ffmpegDirectory);
  if(input.mode!=='catalog'&&input.mode!=='analyze')await fs.mkdir(input.directory,{recursive:true});
  return executeBounded(plan,{...opts,captureJson:input.mode==='catalog'});
}
