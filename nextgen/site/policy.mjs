import path from 'node:path';
import crypto from 'node:crypto';
const DOCUMENTS = /\.(?:html?|aspx?|php|jsp|json|xml)(?:$|\?)/i;
const FILES = /\.(?:png|jpe?g|webp|svg|gif|bmp|ico|css|js|woff2?|ttf|otf|pdf|zip|mp3|mp4)(?:$|\?)/i;

export function classifySiteLink(base, href, options = {}) {
  let original, link;
  try { original = new URL(base); link = new URL(href, original); }
  catch { return { allowed: false, reason: 'malformed' }; }
  if (!['http:', 'https:'].includes(original.protocol) || !['http:', 'https:'].includes(link.protocol))
    return { allowed: false, reason: 'scheme' };
  if (original.origin !== link.origin) return { allowed: false, reason: 'cross_origin' };
  if (link.username || link.password) return { allowed: false, reason: 'embedded_credentials' };
  if ((options.depth ?? 0) > (options.maxDepth ?? 3)) return { allowed: false, reason: 'depth_limit' };
  link.hash = '';
  const isAsset = FILES.test(link.pathname);
  const isPage = !isAsset && (DOCUMENTS.test(link.pathname) || !path.extname(link.pathname));
  if (options.assetsOnly && !isAsset) return { allowed: false, reason: 'asset_only' };
  if (options.pagesOnly && !isPage) return { allowed: false, reason: 'page_only' };
  if (!isPage && !isAsset) return { allowed: false, reason: 'unsupported_extension' };
  return { allowed: true, url: link.href, type: isAsset ? 'asset' : 'page' };
}

export function safeOfflineFilename(url, kind = 'page') {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only HTTP(S) URLs');
  const id = crypto.createHash('sha256').update(u.href).digest('hex').slice(0, 24);
  const ext = kind === 'page' ? '.html' : (path.extname(u.pathname).toLowerCase().match(/^\.[a-z0-9]{1,6}$/)?.[0] || '.bin');
  return path.posix.join(kind === 'page' ? 'pages' : 'assets', id + ext);
}

export function robotsDisallows(robotsText, candidate, userAgent = 'DownloadX') {
  const pathname = new URL(candidate).pathname;
  let groupMatches = false;
  let matched = false;
  const agent = userAgent.toLowerCase();
  for (const raw of robotsText.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const ix = line.indexOf(':');
    if (ix < 0) continue;
    const key = line.slice(0, ix).trim().toLowerCase();
    const val = line.slice(ix + 1).trim();
    if (key === 'user-agent') groupMatches = val === '*' || val.toLowerCase() === agent;
    else if (groupMatches && key === 'disallow' && val && pathname.startsWith(val)) matched = true;
  }
  return matched;
}
