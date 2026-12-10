// Read-only transfer capability scan. Sends HEAD and bytes=0-0 only.
// Does not write the user's data, cache tokens, or attempt authentication bypass.
import { TransferTransport } from './transport.mjs';
const getHeader=(headers,key)=>{
  const value=headers[key];return Array.isArray(value)?value[0]:String(value??'');
};
export async function inspectDownload(url,{proxy=null,timeoutMs=15000,transport=null}={}){
 const parsed=new URL(url);
 if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)
  throw new Error('PREFLIGHT_REQUIRES_SAFE_HTTP_URL');
 const own=!transport;
 const client=transport||new TransferTransport({proxy,timeoutMs,concurrency:1});
 try{
  let head;
  try{
   head=await client.request(url,{method:'HEAD'});
   head.stream.resume();
   if ([401,403].includes(head.status)) throw new Error(`AUTH_REQUIRED HTTP ${head.status}`);
   if (head.status === 407) throw new Error('PROXY_AUTH_REQUIRED HTTP 407');
  }catch(err){if(/AUTH_REQUIRED|401|403|407/.test(err.message))throw err;}
  const result=await client.request(url,{headers:{range:'bytes=0-0'}});
  const {status,headers,protocol,finalUrl}=result;
  if(status===200)result.stream.destroy();
  else result.stream.resume();
  if(status===401||status===403)throw new Error(`AUTH_REQUIRED HTTP ${status}`);
  if(status===407)throw new Error('PROXY_AUTH_REQUIRED HTTP 407');
  const empty=status===416&&/^bytes\s+\*\/0$/i.test(getHeader(headers,'content-range'));
  if(status!==200&&status!==206&&!empty)throw new Error(`PREFLIGHT_HTTP_${status}`);
  if((status===200||status===206)&&!['','identity'].includes(getHeader(headers,'content-encoding').toLowerCase()))
   throw new Error('UNEXPECTED_CONTENT_ENCODING');
  let totalBytes=empty?0:null;
  let resumable=false;
  if(status===206){
   const m=/^bytes\s+0-0\/(\d+)$/i.exec(getHeader(headers,'content-range'));
   if(!m)throw new Error('INVALID_RANGE_PROBE');
   const n=Number(m[1]);
   if(!Number.isSafeInteger(n)||n<1)throw new Error('INVALID_TOTAL_SIZE');
   totalBytes=n;resumable=true;
  }else if(!empty){
   const length=getHeader(headers,'content-length')||
     (head?.status===200&&head.finalUrl===finalUrl?getHeader(head.headers,'content-length'):'');
   if(/^\d+$/.test(length)&&Number.isSafeInteger(Number(length)))totalBytes=Number(length);
  }
  const compatibleHead=head?.status===200&&head.finalUrl===finalUrl?head.headers:{};
  const etag=getHeader(headers,'etag')||getHeader(compatibleHead,'etag');
  const modified=getHeader(headers,'last-modified')||getHeader(compatibleHead,'last-modified');
  // Recommend conservative connection use: small or unresumable sources 1 stream.
  const suggestedConnections=!resumable||!totalBytes||totalBytes<2*1024*1024?1:
    totalBytes<16*1024*1024?4:6;
  return {protocol,status,finalHost:new URL(finalUrl).hostname,sizeBytes:totalBytes,
    resumable,strongValidator:!!(etag&&!/^W\//i.test(etag))||!!modified,
    suggestedConnections};
 }finally{if(own)client.close();}
}
