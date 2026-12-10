// Read-only audit of DownloadX saved websites. Never executes archived scripts or edits user files.
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const HEX = /^[0-9a-f]{64}$/i;
const ALLOWED = /^[a-zA-Z0-9_.\-\/]+$/;
const unique = entries => new Set(entries).size === entries.length;
function safeRelative(name) {
  if (typeof name !== 'string' || !name || name.length > 320 ||
    !ALLOWED.test(name) || name.includes('\\') || name.startsWith('/') ||
    name.split('/').some(p => p === '..' || p === '.' || !p) || name.includes(':'))
    throw new Error('MIRROR_PATH_INVALID');
  return name;
}
async function validatedPath(root, name) {
  const segments=safeRelative(name).split('/');
  let next=root;
  for (const part of segments) {
    next=path.join(next,part);
    const st=await fsp.lstat(next);
    if (st.isSymbolicLink()) throw new Error('MIRROR_SYMLINK_REFUSED');
  }
  return next;
}
export async function verifyMirror(directory,{expectedReportSha256,maxFiles=600,maxFileBytes=500*1024*1024}={}) {
  if (!path.isAbsolute(directory??'')) throw new Error('ABSOLUTE_MIRROR_DIRECTORY_REQUIRED');
  if (expectedReportSha256!=null && !HEX.test(expectedReportSha256)) throw new Error('INVALID_REPORT_SHA256');
  const reportFile=await validatedPath(directory,'mirror-report.json');
  const raw=await fsp.readFile(reportFile);
  if (raw.length>2*1024*1024) throw new Error('MIRROR_REPORT_TOO_LARGE');
  const reportHash=sha256(raw);
  if (expectedReportSha256 && reportHash!==expectedReportSha256.toLowerCase())
    throw new Error('MIRROR_REPORT_CHANGED');
  const report=JSON.parse(raw.toString('utf8'));
  if (!report || !Array.isArray(report.pages) || !Array.isArray(report.assets))
    throw new Error('MIRROR_REPORT_INVALID');
  const items=[...report.pages,...report.assets];
  if (items.length>maxFiles) throw new Error('MIRROR_TOO_MANY_FILES');
  if (report.indexSha256) items.push({name:'index.html',sha256:report.indexSha256});
  if (!unique(items.map(x=>x.name))) throw new Error('MIRROR_DUPLICATE_PATH');
  let verified=0,totalBytes=0;
  const failures=[];
  for (const item of items) {
    try {
      if (!HEX.test(item.sha256??'')) throw new Error('INVALID_SHA256');
      const file=await validatedPath(directory,item.name);
      const stat=await fsp.stat(file);
      if (!stat.isFile() || stat.size>maxFileBytes) throw new Error('MIRROR_FILE_INVALID_SIZE');
      const hash=crypto.createHash('sha256');
      for await (const chunk of fs.createReadStream(file))hash.update(chunk);
      if (hash.digest('hex') !== item.sha256.toLowerCase()) throw new Error('SHA256_MISMATCH');
      verified++;totalBytes+=stat.size;
    } catch(error) { failures.push({file:String(item.name).slice(0,200),error:error.code||error.message}); }
  }
  return {ok:failures.length===0,verified,reported:items.length,totalBytes,reportSha256:reportHash,failures};
}
