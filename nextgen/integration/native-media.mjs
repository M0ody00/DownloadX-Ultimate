import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {executeVideo} from '../video/runner.mjs';
const fail=code=>Object.assign(Error(code),{code});
const hash=async file=>{const h=crypto.createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex')};
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function trustedFile(root,relative,sha){
 if(typeof relative!=='string'||!/^[A-Za-z0-9_. /-]+$/.test(relative)||relative.includes('..')||!relative.startsWith('Tools/'))throw fail('MEDIA_TOOL_PATH_INVALID');
 const file=path.resolve(root,relative);
 const st=await fs.lstat(file);
 if(!st.isFile()||st.isSymbolicLink()||!same(await fs.realpath(file),file)||!/^[a-f0-9]{64}$/.test(sha)||await hash(file)!==sha)throw fail('MEDIA_TOOL_INTEGRITY');
 return file;
}
export async function mediaOptions(root,url){
 const marker=await fs.lstat(path.join(root,'portable.flag'));
 if(!marker.isFile()||marker.isSymbolicLink()||!same(await fs.realpath(root),root))throw fail('CANONICAL_ROOT_REQUIRED');
 const u=new URL(url);
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>16000)throw fail('INVALID_URL');
 const config=path.join(root,'Tools','TakeoverHost','media-tools.json');
 const st=await fs.lstat(config).catch(()=>null);
 if(!st?.isFile()||st.isSymbolicLink()||st.size>4096||!same(await fs.realpath(config),config))throw fail('MEDIA_TOOLS_NOT_CONFIGURED');
 const c=JSON.parse(await fs.readFile(config,'utf8'));
 if(c.schema!==1)throw fail('MEDIA_TOOLS_NOT_CONFIGURED');
 const ytDlp=await trustedFile(root,c.ytDlp,c.ytDlpSha256);
 const ffmpeg=await trustedFile(root,c.ffmpeg,c.ffmpegSha256);
 const ffprobe=await trustedFile(root,c.ffprobe,c.ffprobeSha256);
 if(path.dirname(ffmpeg)!==path.dirname(ffprobe))throw fail('MEDIA_TOOL_PATH_INVALID');
 return {url:u.href,ytDlp,ffmpegDirectory:path.dirname(ffmpeg),directory:path.join(root,'Downloads','Media')};
}
export async function runNativeMedia(root,message,{signal,onProgress=()=>{}}={}){
 const options=await mediaOptions(root,message.url);
 if(message.action==='media-catalog')return executeVideo({...options,mode:'catalog'},{signal,timeoutMs:45000});
 // Reanalyze and refuse selection that is absent or marked as protected. No arbitrary extractor args.
 const catalog=await executeVideo({...options,mode:'catalog'},{signal,timeoutMs:45000});
 const selected=catalog.formats.find(f=>f.id===message.formatId);
 if(!selected)throw fail('MEDIA_FORMAT_NOT_AVAILABLE');
 const parent=path.dirname(options.directory);
 for(const dir of [parent,options.directory]){
  await fs.mkdir(dir).catch(e=>{if(e.code!=='EEXIST')throw e});
  const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw fail('UNSAFE_MEDIA_DIRECTORY');
 }
 const output=path.join(options.directory,message.token);await fs.mkdir(output);
 await executeVideo({...options,directory:output,formatId:message.formatId,formatKind:selected.kind},{signal,timeoutMs:3600000,onOutput:e=>{if(e.state==='download')onProgress(e.percent)}});
 const entries=await fs.readdir(output,{withFileTypes:true});const files=[];
 for(const e of entries){if(!e.isFile()||e.name.endsWith('.part')||e.name.endsWith('.ytdl'))continue;
  const file=path.join(output,e.name),st=await fs.lstat(file);
  if(st.isSymbolicLink()||!st.isFile()||st.size<=0)continue;
  if(process.platform==='win32')await fs.writeFile(file+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\n',{flag:'wx'});
  files.push({name:e.name,bytes:st.size,sha256:await hash(file)});
 }
 if(!files.length)throw fail('MEDIA_OUTPUT_MISSING');
 return {files};
}
