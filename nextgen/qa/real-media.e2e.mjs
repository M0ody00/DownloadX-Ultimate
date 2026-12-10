// Real tool/transport QA, local generated media only; no external content or user sessions.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {runNativeMedia} from '../integration/native-media.mjs';
const exec=promisify(execFile);
const sha=async f=>crypto.createHash('sha256').update(await fs.readFile(f)).digest('hex');
const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dx-real-media-')));
let server,diagnosticFile;
// The only diagnostics emitted here belong to generated loopback fixtures, never user media.
const shQuote=s=>"'"+s.replaceAll("'","'\"'\"'")+"'";
try{
 const tools=path.join(root,'Tools','TakeoverHost'),media=path.join(root,'Fixture');
 await fs.mkdir(tools,{recursive:true});await fs.mkdir(media);await fs.writeFile(path.join(root,'portable.flag'),'');
 const config={schema:1};
 for(const [key,source,name] of [['ytDlp',process.env.DX_QA_YTDLP,'yt-dlp'],['ffmpeg',process.env.DX_QA_FFMPEG,'ffmpeg'],['ffprobe',process.env.DX_QA_FFPROBE,'ffprobe']]){
  if(!source||!path.isAbsolute(source))throw Error('QA_TOOL_PATH_REQUIRED');
  const target=path.join(tools,name);await fs.copyFile(source,target);await fs.chmod(target,0o755);
  if(key==='ytDlp'){
   const original=target+'-upstream';await fs.rename(target,original);diagnosticFile=path.join(root,'fixture-tool-stderr.log');
   const version=await exec(original,['--version'],{timeout:10000});console.log('MEDIA_TOOL_VERSION',version.stdout.trim());
   await fs.writeFile(target,'#!/bin/sh\nexec '+shQuote(original)+' "$@" 2>>'+shQuote(diagnosticFile)+'\n',{mode:0o755});
  }
  config[key]='Tools/TakeoverHost/'+name;config[key+'Sha256']=await sha(target);
 }
 await fs.writeFile(path.join(tools,'media-tools.json'),JSON.stringify(config));
 const ffmpeg=path.join(tools,'ffmpeg'),ffprobe=path.join(tools,'ffprobe');
 const run=async args=>exec(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',...args],{timeout:30000});
 for(const height of [180,360]){
  const width=height===180?320:640;
  await run(['-f','lavfi','-i','testsrc2=size='+width+'x'+height+':rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-g','25','-c:a','aac','-shortest',path.join(media,height+'.mp4')]);
  await run(['-i',path.join(media,height+'.mp4'),'-c','copy','-f','hls','-hls_time','1','-hls_list_size','0','-hls_segment_filename',path.join(media,height+'-%03d.ts'),path.join(media,height+'.m3u8')]);
 }
 await fs.writeFile(path.join(media,'master.m3u8'),'#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180,CODECS="avc1.64001e,mp4a.40.2"\n180.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2"\n360.m3u8\n');
 await run(['-i',path.join(media,'360.mp4'),'-map','0:v','-map','0:a','-c','copy','-f','dash','-seg_duration','1',path.join(media,'manifest.mpd')]);
 server=http.createServer(async(req,res)=>{
  try{
   const name=new URL(req.url,'http://localhost').pathname.slice(1);
   if(!/^[a-zA-Z0-9_.-]+$/.test(name)||name.includes('..')){res.writeHead(404);res.end();return;}
   const data=await fs.readFile(path.join(media,name));
   const mime=name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':name.endsWith('.mpd')?'application/dash+xml':name.endsWith('.ts')?'video/mp2t':'video/mp4';
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
   const a=range?Number(range[1]):0,b=range&&range[2]?Math.min(data.length-1,Number(range[2])):data.length-1;
   if(a>b||a>=data.length){res.writeHead(416,{'content-range':'bytes */'+data.length});res.end();return;}
   const headers={'content-type':mime,'content-length':b-a+1,'accept-ranges':'bytes'};
   if(range)headers['content-range']='bytes '+a+'-'+b+'/'+data.length;
   res.writeHead(range?206:200,headers);res.end(req.method==='HEAD'?undefined:data.subarray(a,b+1));
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const results=[];
 for(const [name,expectedHeight,kind] of [['master.m3u8',180,'HLS'],['manifest.mpd',360,'DASH'],['360.mp4',360,'MP4']]){
  const url=origin+'/'+name;
  console.log('MEDIA_FIXTURE_STAGE',kind,'catalog');
  const catalog=await runNativeMedia(root,{action:'media-catalog',url,token:crypto.randomUUID()});
  if(kind==='HLS'){assert.ok(catalog.formats.some(f=>f.height===180));assert.ok(catalog.formats.some(f=>f.height===360));}
  const selected=catalog.formats.find(f=>f.height===expectedHeight&&f.kind!=='audio')??(kind==='MP4'?catalog.formats.find(f=>f.kind==='combined'||f.kind==='unknown'):null);
  assert.ok(selected,kind+' selected format unavailable '+JSON.stringify(catalog));
  const token=crypto.randomUUID();
  console.log('MEDIA_FIXTURE_STAGE',kind,'download',selected.id,selected.kind);
  const result=await runNativeMedia(root,{action:'media-download',url,token,formatId:selected.id});
  const file=result.files.find(f=>/\.(mp4|mkv|webm)$/i.test(f.name));assert.ok(file,kind+' output missing');
  const output=path.join(root,'Downloads','Media',token,file.name);
  assert.equal(await sha(output),file.sha256);
  const {stdout}=await exec(ffprobe,['-v','error','-show_streams','-show_format','-of','json',output],{timeout:10000});
  const info=JSON.parse(stdout),video=info.streams.find(s=>s.codec_type==='video'),audio=info.streams.find(s=>s.codec_type==='audio');
  assert.equal(video.height,expectedHeight);assert.ok(audio);assert.ok(Number(info.format.duration)>1);
  results.push({kind,height:video.height,bytes:file.bytes,sha256Verified:true,audio:true});
 }
 console.log('REAL_MEDIA_PIPELINE_PASS',JSON.stringify({results,tools:'verified yt-dlp and ffmpeg; generated local fixtures'}));
}catch(error){
 if(diagnosticFile)console.error('MEDIA_FIXTURE_DIAGNOSTICS', (await fs.readFile(diagnosticFile,'utf8').catch(()=>'' )).slice(-12000));
 throw error;
}finally{
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
 await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
