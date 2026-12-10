import fs from 'node:fs/promises';
import path from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { verifyMirror } from './verify-mirror.mjs';
import { createHash } from 'node:crypto';
import { classifySiteLink, safeOfflineFilename, robotsDisallows } from './policy.mjs';
import { cssDependencies, rewriteCss } from './css-assets.mjs';

const wait = ms => new Promise(ok => setTimeout(ok, ms));
// Read-only validation of a previous archive before using any of its bytes.
// A 304 only authorizes reuse of *verified* binary assets. HTML/CSS is fetched
// again so link discovery and CSS dependency graphs cannot become stale.
async function preparePrevious(previousDirectory, expectedReportSha256, root, outputDirectory) {
  if (previousDirectory == null) return null;
  if (typeof previousDirectory !== 'string' || !path.isAbsolute(previousDirectory))
    throw new Error('ABSOLUTE_PREVIOUS_DIRECTORY_REQUIRED');
  if (path.resolve(previousDirectory) === path.resolve(outputDirectory))
    throw new Error('CANNOT_REUSE_OUTPUT_DIRECTORY');
  const result = await verifyMirror(previousDirectory, { expectedReportSha256 });
  if (!result.ok) throw new Error('UNVERIFIED_PREVIOUS_MIRROR');
  const report = JSON.parse(await fs.readFile(path.join(previousDirectory, 'mirror-report.json'), 'utf8'));
  if (report.schema !== 2 || report.root !== root.href)
    throw new Error('PREVIOUS_MIRROR_ROOT_MISMATCH');
  const assets = new Map();
  for (const item of report.assets) {
    if (assets.has(item.url)) throw new Error('PREVIOUS_MIRROR_DUPLICATE_ASSET_URL');
    if (new URL(item.url).origin !== root.origin) throw new Error('PREVIOUS_MIRROR_CROSS_ORIGIN');
    assets.set(item.url, item);
  }
  return { directory: previousDirectory, assets };
}
function safeValidator(value) {
  return typeof value === 'string' && value.length >= 3 && value.length <= 256 &&
    !/[\r\n\x00-\x1f]/.test(value) ? value : null;
}

const ATTR = /\b(href|src)\s*=\s*(["'])([^"']+)\2/gi;
const validHttp = value => ['http:', 'https:'].includes(new URL(value).protocol);
const boundedInt = (value, fallback, max) => Number.isInteger(value) && value >= 0 && value <= max ? value : fallback;
const identity = text => createHash('sha256').update(text).digest('hex');
function sanitize(html) {
  // CSP protects archived pages even when a scripted attribute escapes a regex sanitizer.
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'">`;
  const clean = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(["']).*?\1/gi, '');
  return /<head\b[^>]*>/i.test(clean) ? clean.replace(/<head\b[^>]*>/i, match => match + csp)
    : '<head>' + csp + '</head>' + clean;
}
async function safeFetch(url, origin, maxBytes, timeoutMs = 12000, redirects = 0, conditionalHeaders = {}) {
  const current = new URL(url);
  if (current.origin !== origin || !validHttp(current.href) || current.username || current.password)
    throw new Error('CROSS_ORIGIN_BLOCKED');
  const res = await fetch(current, { headers: { 'user-agent': 'DownloadX-NextGen OfflineMirror/0.3', ...conditionalHeaders },
    redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    if (redirects >= 5) throw new Error('REDIRECT_LIMIT');
    const target = new URL(res.headers.get('location') || '', current);
    await res.body?.cancel();
    return safeFetch(target.href, origin, maxBytes, timeoutMs, redirects + 1, conditionalHeaders);
  }
  if (res.status === 304 && Object.keys(conditionalHeaders).length) {
    await res.body?.cancel();
    return { notModified: true, url: current.href, bytes: Buffer.alloc(0),
      contentType: res.headers.get('content-type') || '', etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified') };
  }
  if (!res.ok) { await res.body?.cancel(); throw new Error('HTTP_' + res.status); }
  const size = Number(res.headers.get('content-length'));
  if (size > maxBytes) { await res.body?.cancel(); throw new Error('FILE_SIZE_LIMIT'); }
  let total = 0;
  const parts = [];
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error('FILE_SIZE_LIMIT');
    }
    parts.push(chunk);
  }
  return { bytes: Buffer.concat(parts), contentType: res.headers.get('content-type') || '', url: current.href,
    etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}
function links(html, current, rootUrl, depth, maxDepth) {
  const parsed = [];
  for (const match of html.matchAll(ATTR)) {
    const raw = match[3].replace(/&amp;/gi, '&');
    const decision = classifySiteLink(current, raw, { depth, maxDepth });
    if (decision.allowed && new URL(decision.url).origin === rootUrl.origin)
      parsed.push({ ...decision, attribute: match[1].toLowerCase(), raw });
  }
  return parsed;
}
const sitePath = (url,kind) => safeOfflineFilename(url,kind);
function rel(from,to){
  return path.posix.relative(path.posix.dirname(from),to);
}
function rewrite(html, url, name, saved) {
  return sanitize(html).replace(ATTR, (full,attribute,quote,raw) => {
    try {
      const u = new URL(raw.replace(/&amp;/gi,'&'),url);
      u.hash = '';
      const to = saved.get(u.href);
      if (!to) return full;
      return `${attribute}=${quote}${rel(name,to)}${quote}`;
    } catch { return full; }
  });
}

/**
 * Mirror a bounded subset of a site the caller is authorized to archive.
 * No browser session cookies, login capture or cross-origin resource download.
 * Only writes to a NEW directory (never overwrites user data).
 */
export async function mirrorWebsite({url, outputDirectory, maxPages=20, maxAssets=100,
  maxDepth=2, maxResourceBytes=10*1024*1024, maxTotalBytes=100*1024*1024,
  politeDelayMs=80, allowRobotsFailure=false, previousDirectory=null,
  trustedPreviousReportSha256}={}) {
  const root=new URL(url);
  if(!validHttp(root.href) || root.username || root.password) throw new Error('INVALID_WEBSITE_URL');
  if(!path.isAbsolute(outputDirectory||'')) throw new Error('ABSOLUTE_OUTPUT_DIRECTORY_REQUIRED');
  maxPages=boundedInt(maxPages,20,50);maxAssets=boundedInt(maxAssets,100,200);
  maxDepth=boundedInt(maxDepth,2,5);politeDelayMs=boundedInt(politeDelayMs,80,5000);
  if(maxPages<1||maxTotalBytes<1024||maxTotalBytes>500*1024*1024||maxResourceBytes>20*1024*1024)
    throw new Error('INVALID_ARCHIVE_LIMITS');
  // Validate the previous archive FIRST. Never create a new archive from damaged data.
  const previous = await preparePrevious(previousDirectory, trustedPreviousReportSha256, root, outputDirectory);
  // Reservation before any network call ensures output cannot overwrite user files.
  await fs.mkdir(outputDirectory,{recursive:false});
  const report={schema:2,root:root.href,pages:[],assets:[],skipped:[],bytes:0,
    reusedBytes:0,notModifiedAssets:0,robotsPolicy:'unknown'};
  const pages=new Map();const assets=new Map();const visited=new Set();
  const queue=[{url:root.href,depth:0}];
  let robots='';
  try {
    const response=await safeFetch(new URL('/robots.txt',root).href,root.origin,512*1024);
    robots=response.bytes.toString('utf8');report.robotsPolicy='loaded';
  }catch(error){
    if(!allowRobotsFailure && !['HTTP_404','HTTP_410'].includes(error.message))
      throw new Error('ROBOTS_UNAVAILABLE: inspect site permissions before retrying');
    report.robotsPolicy='not_provided';
  }
  const deny=u=>robotsDisallows(robots,u);
  const request = async (u, limit, extraHeaders={}) => {
    if(deny(u))throw new Error('ROBOTS_DISALLOW');
    await wait(politeDelayMs);
    const resource=await safeFetch(u,root.origin,Math.min(limit,maxTotalBytes-report.bytes-report.reusedBytes),12000,0,extraHeaders);
    report.bytes+=resource.bytes.length;
    return resource;
  };
  while(queue.length && pages.size<maxPages){
    const item=queue.shift();
    const loc=new URL(item.url);loc.hash='';
    if(visited.has(loc.href))continue;
    visited.add(loc.href);
    if(deny(loc.href)){report.skipped.push({url:loc.href,reason:'robots'});continue;}
    try{
      const res=await request(loc.href,Math.min(maxResourceBytes,1.5*1024*1024));
      if(!res.contentType.toLowerCase().includes('text/html'))throw new Error('NOT_HTML');
      const html=res.bytes.toString('utf8');
      pages.set(loc.href,{name:sitePath(loc.href,'page'),html});
      for(const link of links(html,loc.href,root,item.depth+1,maxDepth)){
        if(deny(link.url))continue;
        if(link.type==='page' && link.attribute==='href' && item.depth<maxDepth && !visited.has(link.url))
          queue.push({url:link.url,depth:item.depth+1});
        if(link.type==='asset' && assets.size<maxAssets && !assets.has(link.url))assets.set(link.url,null);
      }
    }catch(error){report.skipped.push({url:loc.href,reason:error.message});}
    if(report.bytes>=maxTotalBytes)break;
  }
  // Process bounded CSS dependency trees (fonts, nested images, imported CSS), not scripts.
  // Both the dependency queue and downloaded set are capped. No cross-origin or robots bypass.
  const usableAssets=new Map();
  const cssSources=new Map();
  const assetQueue=[...assets.keys()];
  const scheduled=new Set(assetQueue);
  for(let i=0;i<assetQueue.length && usableAssets.size<maxAssets &&
    report.bytes+report.reusedBytes<maxTotalBytes;i++){
    const u=assetQueue[i];
    try{
      const prior = previous?.assets.get(u);
      const priorBinary = prior && !String(prior.contentType || '').toLowerCase().includes('text/css');
      const validators = {};
      if (priorBinary && safeValidator(prior.etag)) validators['if-none-match'] = prior.etag;
      else if (priorBinary && safeValidator(prior.lastModified)) validators['if-modified-since'] = prior.lastModified;
      const res=await request(u,maxResourceBytes,validators);
      if (res.notModified) {
        if (!prior || !Object.keys(validators).length) throw new Error('UNEXPECTED_NOT_MODIFIED');
        if (prior.bytes > maxResourceBytes || prior.bytes + report.reusedBytes + report.bytes > maxTotalBytes)
          throw new Error('REUSED_RESOURCE_LIMIT');
        // Only reuse byte-verified old content; copy, do not hard-link to the
        // previous archive because future user edits must not affect it.
        const name=sitePath(u,'asset');
        const dest=path.join(outputDirectory,name);
        await fs.mkdir(path.dirname(dest),{recursive:true});
        await fs.copyFile(path.join(previous.directory,prior.name),dest,fsConstants.COPYFILE_EXCL);
        usableAssets.set(u,name);
        report.assets.push({url:u,name,bytes:prior.bytes,sha256:prior.sha256,
          contentType:prior.contentType,etag:prior.etag,lastModified:prior.lastModified});
        report.reusedBytes+=prior.bytes;report.notModifiedAssets++;
        continue;
      }
      const type=res.contentType.toLowerCase();
      if(!/^(?:image\/|text\/css|font\/|application\/(?:font|octet-stream|pdf))/.test(type))
        throw new Error('ASSET_TYPE_NOT_ALLOWED');
      const name=sitePath(u,'asset');const dest=path.join(outputDirectory,name);
      await fs.mkdir(path.dirname(dest),{recursive:true});
      await fs.writeFile(dest,res.bytes,{flag:'wx'});
      usableAssets.set(u,name);report.assets.push({url:u,name,bytes:res.bytes.length,sha256:identity(res.bytes),
        contentType:res.contentType,etag:res.etag,lastModified:res.lastModified});
      if(type.startsWith('text/css')) {
        const content=res.bytes.toString('utf8');cssSources.set(u,{name,content});
        for(const child of cssDependencies(content,u,root.origin)){
          if(!scheduled.has(child) && !deny(child) && scheduled.size<maxAssets){
            scheduled.add(child);assetQueue.push(child);
          }
        }
      }
    }catch(error){report.skipped.push({url:u,reason:error.message});}
  }
  // Replace CSS references only after we know which referenced resources were saved.
  for(const [u,css] of cssSources){
    const body=rewriteCss(css.content,u,css.name,usableAssets,root.origin);
    await fs.writeFile(path.join(outputDirectory,css.name),body,{flag:'w'});
    const index=report.assets.findIndex(a=>a.url===u);
    if(index!==-1){report.assets[index].sha256=identity(body);report.assets[index].bytes=Buffer.byteLength(body);}
  }
  const saved=new Map([...pages].map(([u,page])=>[u,page.name]).concat([...usableAssets]));
  for(const [u,page] of pages){
    const body=rewrite(page.html,u,page.name,saved);const dest=path.join(outputDirectory,page.name);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,body,{flag:'wx'});
    report.pages.push({url:u,name:page.name,sha256:identity(body)});
  }
  if(pages.has(root.href)){
    const landing=`<!doctype html><meta charset="utf-8"><title>DownloadX offline mirror</title><a href="${pages.get(root.href).name}">Open saved home page</a>`;
    await fs.writeFile(path.join(outputDirectory,'index.html'),landing,{flag:'wx'});
    report.indexSha256=identity(landing);
  }
  await fs.writeFile(path.join(outputDirectory,'mirror-report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
}
