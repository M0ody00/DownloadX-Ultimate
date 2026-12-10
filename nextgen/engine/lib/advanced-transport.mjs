// Explicit opt-in advanced transport. Uses a user-selected trusted curl binary;
// no executable is downloaded, no shell is invoked, and secrets travel via stdin.
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable} from 'node:stream';
import path from 'node:path';
const exec=promisify(execFile);
const fail=(message,extra={})=>Object.assign(new Error(message),extra);
const safeValue=v=>{
 const s=String(v);
 if(/[\x00-\x1f\x7f]/.test(s))throw fail('ADVANCED_INVALID_CONTROL_CHARACTER');
 return '"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';
};
const proxyURL=value=>{
 const u=new URL(value);
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||
    (u.pathname!=='/'&&u.pathname!=='')||u.search||u.hash)throw fail('ADVANCED_INVALID_PROXY');
 return u.origin;
};
export function parseCurlFeatures(output){
 const line=String(output).split(/\r?\n/).find(x=>/^Features:/i.test(x))||'';
 return new Set(line.slice(line.indexOf(':')+1).trim().toUpperCase().split(/\s+/));
}
export function buildCurlConfig(url,{method='GET',headers={},mode='http3',proxy=null,auth='none',
 credentials=null,timeoutMs=30000,caFile=null}={}){
 const target=new URL(url);
 if(!['http:','https:'].includes(target.protocol)||target.username||target.password||
    !['GET','HEAD'].includes(method))throw fail('ADVANCED_INVALID_REQUEST');
 if(mode==='http3'&&(target.protocol!=='https:'||proxy))throw fail('HTTP3_REQUIRES_DIRECT_HTTPS');
 const secs=Math.max(1,Math.ceil(timeoutMs/1000));
 const options=['silent','show-error','include','no-buffer','globoff','suppress-connect-headers',
  'proto = '+safeValue('=http,https'),'connect-timeout = '+secs,'speed-limit = 1','speed-time = '+secs,
  'url = '+safeValue(target.href),'noproxy = '+safeValue(''),'proxy = '+safeValue(proxy||'')];
 if(method==='HEAD')options.push('head');
 if(mode==='http3')options.push('http3-only');
 else options.push('http1.1');
 if(proxy){
  // Tunnel even plain HTTP so intermediate proxy auth responses never masquerade as origin bytes.
  options.push('proxytunnel');
  if(auth==='ntlm')options.push('proxy-ntlm');
  if(auth==='negotiate')options.push('proxy-negotiate');
  if(auth!=='none')options.push('proxy-user = '+safeValue(credentials??':'));
 }
 if(caFile)options.push('cacert = '+safeValue(caFile));
 for(const [k,v] of Object.entries(headers)){
  if(!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k))throw fail('ADVANCED_INVALID_HEADER');
  if(/^(proxy-authorization|proxy-connection|host)$/i.test(k))continue;
  options.push('header = '+safeValue(k+': '+String(v)));
 }
 return options.join('\n')+'\n';
}
// Delegate PAC/WPAD resolution to the current user's Windows system proxy API.
// Direct results are accepted only if the caller explicitly permits them.
export async function resolveWindowsProxy(url,{signal,timeoutMs=30000}={}){
 if(process.platform!=='win32')throw fail('WINDOWS_SYSTEM_PROXY_REQUIRED');
 const root=process.env.SystemRoot||'C:\\Windows';
 const ps=path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const script="$ErrorActionPreference='Stop';$u=[Uri][Console]::In.ReadLine();"+
  "$p=[Net.WebRequest]::GetSystemWebProxy();if($null -eq $p){throw 'PROXY_UNAVAILABLE'};"+
  "$r=$p.GetProxy($u);if($null -eq $r){throw 'PROXY_UNAVAILABLE'};"+
  "if($r.Equals($u)){[Console]::WriteLine('DIRECT')}else{[Console]::WriteLine($r.AbsoluteUri)}";
 return new Promise((resolve,reject)=>{
  const child=spawn(ps,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','pipe'],signal});
  let out='',overflow=false;
  const timer=setTimeout(()=>{child.kill();reject(fail('PAC_RESOLUTION_TIMEOUT',{code:'ETIMEDOUT'}))},timeoutMs);
  child.stdout.on('data',b=>{out+=b;if(out.length>4096){overflow=true;child.kill()}});
  child.stderr.resume();child.stdin.on('error',()=>{});
  child.once('error',()=>{clearTimeout(timer);reject(fail(signal?.aborted?'Canceled':'PAC_RESOLUTION_FAILED'))});
  child.once('close',code=>{
   clearTimeout(timer);
   try{if(code!==0||overflow)throw fail('PAC_RESOLUTION_FAILED');
    const result=out.trim();
    resolve(result==='DIRECT'?null:proxyURL(result));
   }catch(e){reject(e)}
  });
  child.stdin.end(new URL(url).href+'\n');
 });
}
function parseHeader(block){
 const [statusLine,...lines]=block.toString('latin1').split(/\r?\n/);
 const m=/^HTTP\/(1\.[01]|2(?:\.0)?|3(?:\.0)?)\s+([1-5]\d\d)(?:\s|$)/.exec(statusLine);
 if(!m)throw fail('ADVANCED_INVALID_HTTP_RESPONSE');
 const headers=Object.create(null);
 for(const line of lines){
  const i=line.indexOf(':');if(i<=0)continue;
  const key=line.slice(0,i).trim().toLowerCase(),value=line.slice(i+1).trim();
  if(key in headers)headers[key]=Array.isArray(headers[key])?[...headers[key],value]:[headers[key],value];
  else headers[key]=value;
 }
 return {status:Number(m[2]),protocol:'HTTP/'+m[1].replace(/^(2|3)\.0$/,'$1'),headers};
}
export class CurlTransferBackend{
 constructor(config,{timeoutMs=30000,resolver=resolveWindowsProxy}={}){
  if(!config||!['http3','enterprise'].includes(config.mode))throw fail('INVALID_ADVANCED_TRANSPORT_MODE');
  if(typeof config.curlPath!=='string'||!path.isAbsolute(config.curlPath))throw fail('TRUSTED_ABSOLUTE_CURL_PATH_REQUIRED');
  if(config.caFile!=null&&(!path.isAbsolute(config.caFile)))throw fail('ABSOLUTE_CA_FILE_REQUIRED');
  this.mode=config.mode;this.curlPath=config.curlPath;this.caFile=config.caFile;
  this.timeoutMs=Math.max(1000,Math.min(300000,Number(timeoutMs)||30000));
  this.resolver=resolver;this.system=config.useSystemProxy===true;
  this.direct=config.allowSystemDirect===true;this.proxy=config.proxyUrl?proxyURL(config.proxyUrl):null;
  this.auth=config.proxyAuth??'none';
  if(!['none','ntlm','negotiate'].includes(this.auth))throw fail('INVALID_PROXY_AUTH_MODE');
  if(this.mode==='http3'&&(this.system||this.proxy||this.auth!=='none'))throw fail('HTTP3_REQUIRES_DIRECT_HTTPS');
  if(this.mode==='enterprise'&&this.system===!!this.proxy)throw fail('SELECT_ONE_SYSTEM_OR_EXPLICIT_PROXY');
  const supplied=config.username!=null||config.password!=null;
  if(supplied&&(this.system||this.auth==='none'||typeof config.username!=='string'||typeof config.password!=='string'||
     config.username.includes(':')))throw fail('EXPLICIT_PROXY_CREDENTIALS_REQUIRE_FIXED_AUTHENTICATED_PROXY');
  if(supplied)this.credentials=config.username+':'+config.password;
  else if(this.auth!=='none'){
   if(config.useDefaultCredentials!==true)throw fail('EXPLICIT_PROXY_AUTH_CONSENT_REQUIRED');
   this.credentials=':';
  }
  this.children=new Set();this.closed=false;this.features=null;
 }
 async capability(){
  if(!this.features)this.features=exec(this.curlPath,['-q','--version'],{windowsHide:true,timeout:10000,maxBuffer:65536})
   .then(({stdout})=>{
    const features=parseCurlFeatures(stdout);
    if(this.mode==='http3'&&!features.has('HTTP3'))throw fail('CURL_HTTP3_UNAVAILABLE');
    if(this.auth==='ntlm'&&!features.has('NTLM'))throw fail('CURL_NTLM_UNAVAILABLE');
    if(this.auth==='negotiate'&&!['SPNEGO','SSPI','GSS-API','GSSAPI'].some(x=>features.has(x)))throw fail('CURL_NEGOTIATE_UNAVAILABLE');
    return features;
   });
  return this.features;
 }
 async request(url,{method='GET',headers={},signal}={}){
  if(this.closed||signal?.aborted)throw fail('Canceled');
  await this.capability();
  let proxy=this.proxy;
  if(this.system){
   proxy=await this.resolver(url,{signal,timeoutMs:this.timeoutMs});
   if(proxy)proxy=proxyURL(proxy);
   else if(!this.direct)throw fail('SYSTEM_PROXY_DIRECT_NOT_AUTHORIZED');
  }
  if(this.closed||signal?.aborted)throw fail('Canceled');
  const config=buildCurlConfig(url,{method,headers,mode:this.mode,proxy,auth:this.auth,
    credentials:this.credentials,timeoutMs:this.timeoutMs,caFile:this.caFile});
  const child=spawn(this.curlPath,['-q','--config','-'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  this.children.add(child);
  let diagnostic='',spawnError=false;
  child.stderr.on('data',b=>{if(diagnostic.length<4096)diagnostic+=b.toString().slice(0,4096-diagnostic.length)});
  child.stdin.on('error',()=>{});
  child.on('error',()=>{spawnError=true});
  const abort=()=>child.kill();
  signal?.addEventListener('abort',abort,{once:true});
  const ended=new Promise(resolve=>child.once('close',code=>{
   this.children.delete(child);signal?.removeEventListener('abort',abort);resolve(code);
  }));
  const check=async()=>{
   const code=await ended;
   if(signal?.aborted||this.closed)throw fail('Canceled');
   if(code!==0||spawnError){
    if(/\b407\b/.test(diagnostic)&&proxy)throw fail('PROXY_AUTH_REQUIRED HTTP 407',{status:407});
    throw fail('ADVANCED_TRANSFER_FAILED_'+(code??'SPAWN'),{code:code===28?'ETIMEDOUT':'ECONNRESET'});
   }
  };
  child.stdin.end(config);
  if(signal?.aborted)abort();
  const iterator=child.stdout[Symbol.asyncIterator]();
  let pending=Buffer.alloc(0),reply;
  try{
   while(!reply){
    const next=await iterator.next();
    if(next.done){await check();throw fail('ADVANCED_MISSING_RESPONSE_HEADERS')}
    pending=Buffer.concat([pending,next.value]);
    for(;;){
     const end=pending.indexOf('\r\n\r\n');
     if(end<0){if(pending.length>65536)throw fail('ADVANCED_HEADERS_TOO_LARGE');break;}
     if(end>65536)throw fail('ADVANCED_HEADERS_TOO_LARGE');
     const parsed=parseHeader(pending.subarray(0,end));
     pending=pending.subarray(end+4);
     if(parsed.status<200)continue;
     reply=parsed;break;
    }
   }
   if(this.mode==='http3'&&reply.protocol!=='HTTP/3')throw fail('HTTP3_NEGOTIATION_NOT_VERIFIED');
   const stream=Readable.from((async function*(){
    if(method!=='HEAD'&&pending.length)yield pending;
    for(;;){const n=await iterator.next();if(n.done)break;if(method!=='HEAD')yield n.value;}
    await check();
   })(),{objectMode:false});
   stream.on('error',()=>{});
   stream.once('close',()=>{if(this.children.has(child))child.kill()});
   return {...reply,stream};
  }catch(error){child.kill();await ended;throw error}
 }
 close(){this.closed=true;for(const child of this.children)child.kill();}
}
