// Safe repeatable website snapshots: new output folder, prior snapshot untouched.
// This does not claim server-side incremental HTTP 304 reuse; it provides an audited delta.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyMirror } from './verify-mirror.mjs';
import { mirrorWebsite } from './mirror.mjs';

const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function configDirectory(directory){
 if(typeof directory!=='string'||!path.isAbsolute(directory))throw new Error('ABSOLUTE_SNAPSHOT_DIRECTORY_REQUIRED');
 return path.resolve(directory);
}
async function loadVerified(directory,{trustedReportSha256}={}){
 const dir=configDirectory(directory);
 const verified=await verifyMirror(dir,{expectedReportSha256:trustedReportSha256});
 if(!verified.ok)throw new Error('UNTRUSTED_SNAPSHOT: previous mirror integrity check failed');
 const report=JSON.parse(await fsp.readFile(path.join(dir,'mirror-report.json'),'utf8'));
 if(report.schema!==2||typeof report.root!=='string')throw new Error('UNSUPPORTED_SNAPSHOT_REPORT');
 return {report,verified};
}
function indexes(report){
 const all=[...report.pages.map(v=>({...v,type:'page'})),...report.assets.map(v=>({...v,type:'asset'}))];
 const map=new Map();
 for(const item of all){
  if(typeof item.url!=='string'||!/^[a-f\d]{64}$/i.test(item.sha256||''))throw new Error('INVALID_SNAPSHOT_ITEM');
  if(map.has(item.url))throw new Error('DUPLICATE_SNAPSHOT_URL');
  map.set(item.url,item);
 }
 return map;
}
export function compareReports(previous,current){
 if(previous.root!==current.root)throw new Error('SNAPSHOT_ORIGIN_OR_START_URL_CHANGED');
 const before=indexes(previous),after=indexes(current);
 const added=[],removed=[],changed=[],unchanged=[];
 for(const [url,next] of after){
  const key=hash(url);
  if(!before.has(url))added.push({id:key,type:next.type});
  else if(before.get(url).sha256!==next.sha256||before.get(url).type!==next.type)
   changed.push({id:key,type:next.type});
  else unchanged.push({id:key,type:next.type});
 }
 for(const [url,old] of before)if(!after.has(url))removed.push({id:hash(url),type:old.type});
 for(const list of [added,removed,changed,unchanged])list.sort((a,b)=>a.id.localeCompare(b.id));
 return {schema:1,rootId:hash(previous.root),added,removed,changed,unchanged,
  summary:{added:added.length,removed:removed.length,changed:changed.length,unchanged:unchanged.length},
  note:'New snapshot is stored separately; no existing archive or source website was altered. URLs are hashed in this report.'};
}
export async function diffSnapshots(previousDirectory,currentDirectory,options={}){
 const a=configDirectory(previousDirectory),b=configDirectory(currentDirectory);
 if(a===b)throw new Error('SNAPSHOT_PATHS_MUST_DIFFER');
 const [old,newer]=await Promise.all([
  loadVerified(a,{trustedReportSha256:options.trustedPreviousReportSha256}),
  loadVerified(b,{trustedReportSha256:options.trustedCurrentReportSha256})
 ]);
 return compareReports(old.report,newer.report);
}
export async function snapshotAndCompare({previousDirectory,outputDirectory, trustedPreviousReportSha256,
 url,...options}={}){
 const old=await loadVerified(previousDirectory,{trustedReportSha256:trustedPreviousReportSha256});
 const dir=configDirectory(outputDirectory);
 if(dir===configDirectory(previousDirectory))throw new Error('CANNOT_WRITE_OVER_PREVIOUS_SNAPSHOT');
 if(new URL(url).href!==old.report.root)throw new Error('SNAPSHOT_START_URL_CHANGED');
 const fresh=await mirrorWebsite({url,outputDirectory:dir,previousDirectory,
   trustedPreviousReportSha256,...options});
 const newCheck=await loadVerified(dir);
 const delta=compareReports(old.report,newCheck.report);
 return {archiveDirectory:dir,archivedPages:fresh.pages.length,archivedAssets:fresh.assets.length,
  downloadedBytes:fresh.bytes,reusedBytes:fresh.reusedBytes,notModifiedAssets:fresh.notModifiedAssets,
  delta};
}
