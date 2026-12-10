// Policy-only module for Chrome / Brave MV3. Does not automatically read cookies,
// inject authorization, or cancel an existing browser download.
const ext = /\.(?:zip|rar|7z|tar|gz|iso|exe|msi|apk|pdf|docx?|xlsx?|pptx?|epub|csv|mp4|mkv|mov|avi|webm|m3u8|mpd|mp3|flac|wav|m4a)(?:[?#]|$)/i;
const mime = /^(?:video\/|audio\/|application\/(?:pdf|zip|octet-stream|x-rar-compressed|x-7z-compressed))/i;

export function captureDecision(item, settings = {}) {
  const u = item?.finalUrl || item?.url;
  let url;
  try { url = new URL(u); } catch { return { capture: false, reason: 'invalid_url' }; }
  if (!['http:', 'https:'].includes(url.protocol)) return { capture: false, reason: 'scheme' };
  if (settings.autoCapture === false) return { capture: false, reason: 'disabled' };
  const domain = url.hostname.toLowerCase();
  const excluded = (settings.excludedHosts ?? []).some(x => {
    const h = x.trim().toLowerCase();
    return !!h && (h === domain || (h.startsWith('.') && domain.endsWith(h)));
  });
  if (excluded) return { capture: false, reason: 'excluded' };
  const recognized = ext.test(url.href) || ext.test(item.filename ?? '') || mime.test(item.mime ?? '');
  if (!recognized) return { capture: false, reason: 'not_a_recognized_download' };
  return { capture: true, url: url.href, keepBrowserCopy: true, reason: 'candidate' };
}

export class RecentCaptureGuard {
  constructor({ ttlMs = 60000, maxItems = 500 } = {}) {
    this.ttlMs = ttlMs; this.maxItems = maxItems; this.entries = new Map();
  }
  shouldCapture(id, timeMs = Date.now()) {
    for (const [key, saved] of this.entries) if (timeMs - saved > this.ttlMs) this.entries.delete(key);
    if (this.entries.has(id)) return false;
    // Use browser download ID rather than storing transient credentialed URLs.
    this.entries.set(id, timeMs);
    while (this.entries.size > this.maxItems) this.entries.delete(this.entries.keys().next().value);
    return true;
  }
}

export function nativeCapturePayload(item, decision, source = 'browser-auto') {
  if (!decision.capture) throw new Error('Cannot capture a rejected browser event');
  // Never put a cookie, authorization or referer into the message without a separate
  // explicit, narrowly-scoped consent flow. Existing DownloadX native host accepts URL only.
  return { type: 'capture', url: decision.url, source,
    browserDownloadId: Number.isInteger(item.id) ? item.id : undefined };
}
