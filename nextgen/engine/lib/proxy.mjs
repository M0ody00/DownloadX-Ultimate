import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { isIP } from 'node:net';


/**
 * Supports explicitly configured HTTP proxies and SOCKS5 credentials.
 * No silent direct fallback on proxy failure; PAC is not implemented.
 */
export class HttpConnectAgent extends https.Agent {
  constructor({ proxy, authHeader = null, timeoutMs = 30000, concurrency = 6, tlsOptions = {} }) {
    super({ keepAlive: true, maxSockets: concurrency + 2 });
    this.proxy = proxy;
    this.authHeader = authHeader;
    this.timeoutMs = timeoutMs;
    this.tlsOptions = tlsOptions;
  }
  createConnection(options, callback) {
    const host = options.hostname ?? options.host;
    const port = Number(options.port) || 443;
    const authority = `${host.includes(':') ? `[${host}]` : host}:${port}`;
    const headers = { host: authority };
    if (this.authHeader) headers['proxy-authorization'] = this.authHeader;
    let finished = false;
    const done = (error, socket) => {
      if (finished) { socket?.destroy(); return; }
      finished = true;
      callback(error, socket);
    };
    const request = http.request({
      hostname: this.proxy.hostname, port: Number(this.proxy.port) || 80,
      method: 'CONNECT', path: authority, headers, timeout: this.timeoutMs,
    });
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        done(Object.assign(new Error(response.statusCode === 407 ? 'PROXY_AUTH_REQUIRED HTTP 407' :
          `PROXY_CONNECT_REFUSED HTTP ${response.statusCode}`), { status: response.statusCode }));
        return;
      }
      if (head.length) socket.unshift(head);
      const secure = tls.connect({ socket,
        servername: isIP(host) ? '' : (options.servername || host),
        checkServerIdentity: (_server, certificate) => tls.checkServerIdentity(host, certificate),
        ...this.tlsOptions,
      });
      const timer = setTimeout(() => secure.destroy(Object.assign(new Error('Proxy TLS handshake timed out'), {code:'ETIMEDOUT'})), this.timeoutMs);
      const cleanup = () => clearTimeout(timer);
      secure.once('secureConnect', () => { cleanup(); done(null, secure); });
      secure.once('error', error => { cleanup(); done(error); });
      secure.once('close', () => {
        cleanup();
        if (!finished) done(Object.assign(new Error('Proxy TLS connection closed'), {code:'ECONNRESET'}));
      });
    });
    request.once('response', response => {
      response.resume();
      done(Object.assign(new Error(response.statusCode === 407 ? 'PROXY_AUTH_REQUIRED HTTP 407' :
        `PROXY_CONNECT_REFUSED HTTP ${response.statusCode}`), {status: response.statusCode}));
    });
    request.once('error', error => done(error));
    request.once('timeout', () => request.destroy(Object.assign(new Error('Proxy CONNECT timeout'), {code:'ETIMEDOUT'})));
    request.end();
  }
}

export function parseProxy(config) {
  if (!config) return null;
  if (typeof config !== 'object' || Array.isArray(config)) throw new Error('Proxy must be a configuration object');
  const proxy = new URL(config.url);
  if (!['http:','socks5:'].includes(proxy.protocol)) throw new Error('Only HTTP and SOCKS5 proxy URLs are supported');
  if (proxy.username || proxy.password) throw new Error('Proxy URL must not contain credentials');
  if (!['', '/'].includes(proxy.pathname) || proxy.search || proxy.hash) throw new Error('Proxy URL should contain host and port only');
  let authHeader = null;
  let username = null, password = null;
  if (config.username != null || config.password != null) {
    if (typeof config.username !== 'string' || typeof config.password !== 'string') throw new Error('Proxy credentials must be strings');
    if (/[\r\n]/.test(config.username) || /[\r\n]/.test(config.password)) throw new Error('Proxy credentials contain newlines');
    username=config.username; password=config.password;
    if (proxy.protocol === 'http:') authHeader = `Basic ${Buffer.from(`${config.username}:${config.password}`, 'utf8').toString('base64')}`;
  }
  const bypassHosts = Array.isArray(config.bypassHosts) ? config.bypassHosts.map(x => {
    if (typeof x !== 'string' || !/^(?:\.)?[a-z0-9.-]{1,254}$/i.test(x)) throw new Error('Invalid proxy bypass domain');
    return x.toLowerCase();
  }) : [];
  return { url: proxy, authHeader, username, password, bypassHosts };
}

export function usesProxy(config, target) {
  if (!config) return false;
  const host = target.hostname.toLowerCase();
  return !config.bypassHosts.some(name => name === host || (name.startsWith('.') && host.endsWith(name)));
}
