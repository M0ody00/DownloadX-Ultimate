import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import { CurlTransferBackend } from './advanced-transport.mjs';
import { HttpConnectAgent, parseProxy, usesProxy } from './proxy.mjs';
import { Socks5HttpAgent, Socks5HttpsAgent } from './socks5.mjs';

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const SENSITIVE = /^(?:authorization|proxy-authorization|cookie|cookie2|referer|x-.*(?:auth|token|key|secret|session|csrf))$/i;

export function stripOriginCredentials(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !SENSITIVE.test(name)));
}
const timeoutError = () => Object.assign(new Error('Download request timed out'), { code: 'ETIMEDOUT' });

export class TransferTransport {
  constructor({ timeoutMs = 30000, concurrency = 6, allowHttp2 = true, tlsOptions = {}, proxy = null, advancedTransport = null } = {}) {
    if (advancedTransport && (proxy || Object.keys(tlsOptions).length)) throw new Error('ADVANCED_TRANSPORT_REQUIRES_EXPLICIT_PROXY_AND_CA_OPTIONS');
    this.advanced = advancedTransport ? new CurlTransferBackend(advancedTransport, { timeoutMs }) : null;
    this.timeoutMs = timeoutMs;
    this.allowHttp2 = allowHttp2;
    this.tlsOptions = tlsOptions;
    this.proxy = parseProxy(proxy);
    this.proxyAgent = this.proxy?.url.protocol === 'http:' ? new HttpConnectAgent({ proxy: this.proxy.url, authHeader: this.proxy.authHeader, timeoutMs, concurrency, tlsOptions }) : null;
    this.socksHttpAgent = this.proxy?.url.protocol === 'socks5:' ? new Socks5HttpAgent({ proxy: this.proxy, timeoutMs, concurrency }) : null;
    this.socksHttpsAgent = this.proxy?.url.protocol === 'socks5:' ? new Socks5HttpsAgent({ proxy: this.proxy, timeoutMs, concurrency, tlsOptions }) : null;
    this.httpAgent = new http.Agent({ keepAlive: true, maxSockets: concurrency + 2 });
    this.httpsAgent = new https.Agent({ keepAlive: true, maxSockets: concurrency + 2 });
    this.sessions = new Map();
    this.negotiations = new Map();
    this.connectingSessions = new Set();
    this.disabledH2 = new Set();
    this.closed = false;
  }

  async getH2(origin, target = new URL(origin)) {
    // An explicit proxy MUST NOT be bypassed by a direct HTTP/2 connection.
    if (usesProxy(this.proxy, target)) return null;
    if (this.closed || !this.allowHttp2 || !origin.startsWith('https:') || this.disabledH2.has(origin)) return null;
    const previous = this.sessions.get(origin);
    if (previous && !previous.destroyed && !previous.closed) return previous;
    if (this.negotiations.has(origin)) return this.negotiations.get(origin);
    const pending = this.negotiateH2(origin);
    this.negotiations.set(origin, pending);
    try { return await pending; }
    finally { if (this.negotiations.get(origin) === pending) this.negotiations.delete(origin); }
  }

  async negotiateH2(origin) {
    let session;
    try {
      session = http2.connect(origin, {
        ...this.tlsOptions,
        settings: { enablePush: false },
      });
      // Network failures must never throw from an unhandled session 'error' event.
      session.on('error', () => {});
      this.connectingSessions.add(session);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(timeoutError()), this.timeoutMs);
        function finish(err) {
          clearTimeout(timer);
          session.removeListener('connect', connected);
          session.removeListener('error', failed);
          session.removeListener('close', closed);
          if (err) reject(err); else resolve();
        }
        const connected = () => finish(null);
        const failed = err => finish(err);
        session.once('connect', connected);
        const closed = () => finish(new Error('HTTP/2 negotiation closed'));
        session.once('error', failed);
        session.once('close', closed);
      });
      if (this.closed || session.destroyed || session.closed) { session.destroy(); return null; }
      if (session.socket?.alpnProtocol !== 'h2') {
        this.disabledH2.add(origin);
        session.destroy();
        return null;
      }
      session.on('close', () => { if (this.sessions.get(origin) === session) this.sessions.delete(origin); });
      this.sessions.set(origin, session);
      return session;
    } catch {
      try { session?.destroy(); } catch {}
      return null;
    } finally {
      this.connectingSessions.delete(session);
    }
  }

  async oneHttp1(url, { method, headers, signal }) {
    const target = new URL(url);
    const viaProxy = usesProxy(this.proxy, target);
    const handler = target.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const socks = viaProxy && this.proxy?.url.protocol === 'socks5:';
      const forward = viaProxy && target.protocol === 'http:' && !socks;
      const reqHeaders = { ...headers };
      if (forward) {
        reqHeaders.host = target.host;
        if (this.proxy.authHeader) reqHeaders['proxy-authorization'] = this.proxy.authHeader;
      }
      const endpoint = forward ? this.proxy.url : target;
      const req = handler.request(endpoint, {
        method,
        path: forward ? target.href : target.pathname + target.search,
        headers: reqHeaders,
        agent: target.protocol === 'https:' ? (socks ? this.socksHttpsAgent : viaProxy ? this.proxyAgent : this.httpsAgent) :
          socks ? this.socksHttpAgent : this.httpAgent,
        timeout: this.timeoutMs,
        ...(target.protocol === 'https:' ? this.tlsOptions : {}),
      }, res => {
        res.on('error', () => {});
        resolve({ status: res.statusCode, headers: res.headers, stream: res, protocol: `HTTP/${res.httpVersion}` });
      });
      req.once('error', reject);
      req.once('timeout', () => req.destroy(timeoutError()));
      if (signal) {
        if (signal.aborted) req.destroy(signal.reason instanceof Error ? signal.reason : new Error('Canceled'));
        else {
          const abort = () => req.destroy(new Error('Canceled'));
          signal.addEventListener('abort', abort, { once: true });
          req.once('close', () => signal.removeEventListener('abort', abort));
        }
      }
      req.end();
    });
  }

  async oneHttp2(session, url, { method, headers, signal }) {
    const target = new URL(url);
    const h = { ':method': method, ':path': target.pathname + target.search, ':authority': target.host,
      ':scheme': target.protocol.slice(0, -1) };
    for (const [key, value] of Object.entries(headers)) {
      if (!key.startsWith(':')) h[key.toLowerCase()] = value;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let stream;
      try { stream = session.request(h, { endStream: true }); }
      catch (err) { reject(err); return; }
      stream.on('error', err => { if (!settled) { settled = true; reject(err); } });
      // Bound stalled streams independently, without terminating healthy siblings.
      stream.setTimeout(this.timeoutMs, () => stream.destroy(timeoutError()));
      stream.once('response', responseHeaders => {
        if (settled) return;
        settled = true;
        const headersOut = {};
        for (const [k, v] of Object.entries(responseHeaders)) {
          if (!k.startsWith(':')) headersOut[k.toLowerCase()] = v;
        }
        resolve({ status: responseHeaders[':status'], headers: headersOut, stream, protocol: 'HTTP/2' });
      });
      stream.once('close', () => { if (!settled) { settled = true; reject(new Error('HTTP/2 stream closed before response')); } });
      if (signal) {
        const abort = () => stream.destroy(new Error('Canceled'), http2.constants.NGHTTP2_CANCEL);
        if (signal.aborted) abort();
        else {
          signal.addEventListener('abort', abort, { once: true });
          stream.once('close', () => signal.removeEventListener('abort', abort));
        }
      }
    });
  }

  async request(rawUrl, { method = 'GET', headers = {}, signal, maxRedirects = 6 } = {}) {
    if (this.closed) throw new Error('Transport closed');
    let current = new URL(rawUrl);
    if (!['http:', 'https:'].includes(current.protocol)) throw new Error('Unsupported URL scheme');
    if (current.username || current.password) throw new Error('Credentials embedded in URL are not supported');
    let fields = { ...headers, 'accept-encoding': 'identity', 'user-agent': 'DownloadX-NextGen/0.1' };
    let crossedOrigin = false;
    for (let hops = 0; hops <= maxRedirects; hops++) {
      if (signal?.aborted) throw new Error('Canceled');
      const origin = current.origin;
      let reply;
      const session = this.advanced ? null : await this.getH2(origin, current);
      if (this.closed) throw new Error('Transport closed');
      if (signal?.aborted) throw new Error('Canceled');
      if (session) {
        try { reply = await this.oneHttp2(session, current.href, { method, headers: fields, signal }); }
        catch (err) {
          // Re-negotiate and use HTTP/1.1 only if the connection failed before a response.
          // Cancellation or a single failed stream must not kill healthy siblings.
          if (signal?.aborted) throw err;
          if (session.destroyed || session.closed) this.sessions.delete(origin);
        }
      }
      if (!reply) reply = this.advanced ? await this.advanced.request(current.href, { method, headers: fields, signal }) :
        await this.oneHttp1(current.href, { method, headers: fields, signal });
      if (!REDIRECTS.has(reply.status)) return { ...reply, finalUrl: current.href, crossedOrigin };
      const location = reply.headers.location;
      reply.stream.resume(); // drain to return the connection to its keep-alive pool
      if (!location) throw new Error(`Redirect ${reply.status} missing Location`);
      if (hops === maxRedirects) throw new Error('Redirect limit reached');
      const next = new URL(location, current);
      if (!['http:', 'https:'].includes(next.protocol)) throw new Error('Unsafe redirect scheme');
      if (next.username || next.password) throw new Error('Credentials embedded in redirect URL are not supported');
      if (current.protocol === 'https:' && next.protocol === 'http:') throw new Error('HTTPS downgrade blocked');
      if (next.origin !== current.origin) {
        crossedOrigin = true;
        fields = stripOriginCredentials(fields);
      }
      current = next;
    }
    throw new Error('Redirect limit reached');
  }

  close() {
    this.closed = true;
    this.advanced?.close();
    for (const s of this.connectingSessions) try { s.destroy(); } catch {}
    this.connectingSessions.clear();
    for (const s of this.sessions.values()) try { s.destroy(); } catch {}
    this.sessions.clear();
    this.httpAgent.destroy();
    this.httpsAgent.destroy();
    this.proxyAgent?.destroy();
    this.socksHttpAgent?.destroy();
    this.socksHttpsAgent?.destroy();
  }
}
