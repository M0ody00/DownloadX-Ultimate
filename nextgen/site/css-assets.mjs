// Offline CSS handling for authorized, bounded same-origin archives.
// Rewrites only URL references that were fetched into the mirror. Scripts are never evaluated.
import path from 'node:path';
const URLS = /url\(\s*(["']?)([^'"()]+)\1\s*\)/gi;
const IMPORTS = /@import\s*(["'])([^"']+)\1/gi;
const ALLOWED = /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|woff2?|ttf|otf|css)(?:$|\?)/i;
function resolveCss(current, raw, origin) {
  if (!raw || /^(?:data:|blob:|javascript:|#)/i.test(raw.trim())) return null;
  try {
    const target = new URL(raw.trim(), current);
    if (target.origin !== origin || !['http:', 'https:'].includes(target.protocol) ||
      target.username || target.password || !ALLOWED.test(target.pathname)) return null;
    target.hash = '';
    return target.href;
  } catch { return null; }
}
export function cssDependencies(css, current, origin = new URL(current).origin) {
  const urls = new Set();
  for (const regex of [URLS, IMPORTS]) {
    regex.lastIndex = 0;
    for (const match of css.matchAll(regex)) {
      const url = resolveCss(current, match[2], origin);
      if (url) urls.add(url);
    }
  }
  return [...urls];
}
export function rewriteCss(css, current, filename, saved, origin = new URL(current).origin) {
  const replacement = (full, quote, raw, isImport) => {
    const target = resolveCss(current, raw, origin);
    const local = target && saved.get(target);
    if (!local) return full;
    const relative = path.posix.relative(path.posix.dirname(filename), local);
    if (isImport) return '@import ' + quote + relative + quote;
    return 'url(' + quote + relative + quote + ')';
  };
  return css.replace(URLS, (full, quote, raw) => replacement(full, quote, raw, false))
    .replace(IMPORTS, (full, quote, raw) => replacement(full, quote, raw, true));
}
