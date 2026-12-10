import crypto from 'node:crypto';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import type { CapturedApiCall, CapturedPage, QueryParam } from '../src/types/capture.ts';
import { isUnnecessaryRequest, isUnnecessaryResponse } from './apiFilter.ts';
import { validatePublicTargetUrl } from './urlGuard.ts';

const MAX_BODY_BYTES = 512 * 1024;
const MAX_LIVE_REQUESTS = 500;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

interface ProxySession {
  id: string;
  currentUrl: string;
  currentTitle: string;
  cookieJar: Map<string, Map<string, string>>;
  liveRequests: CapturedApiCall[];
  subscribers: Set<ExpressResponse>;
  lastActivityAt: number;
}

const sessions = new Map<string, ProxySession>();

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      for (const sub of session.subscribers) {
        try {
          sub.end();
        } catch {
          // Ignore
        }
      }
      sessions.delete(id);
    }
  }
}, 2 * 60 * 1000).unref();

function sendSse(res: ExpressResponse, event: string, data: unknown): void {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Subscriber disconnected
  }
}

function broadcast(session: ProxySession, event: string, data: unknown): void {
  for (const sub of session.subscribers) {
    sendSse(sub, event, data);
  }
}

export function createProxySession(): ProxySession {
  const id = crypto.randomUUID();
  const session: ProxySession = {
    id,
    currentUrl: '',
    currentTitle: '',
    cookieJar: new Map(),
    liveRequests: [],
    subscribers: new Set(),
    lastActivityAt: Date.now(),
  };
  sessions.set(id, session);
  return session;
}

export function getProxySession(sessionId: string): ProxySession | undefined {
  const session = sessions.get(sessionId);
  if (session) {
    session.lastActivityAt = Date.now();
  }
  return session;
}

export function deleteProxySession(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  for (const sub of session.subscribers) {
    try {
      sub.end();
    } catch {
      // Ignore
    }
  }
}

export function clearProxyBuffer(sessionId: string): boolean {
  const session = getProxySession(sessionId);
  if (!session) return false;
  session.liveRequests = [];
  broadcast(session, 'cleared', {});
  return true;
}

export function subscribeToProxySession(session: ProxySession, res: ExpressResponse): () => void {
  session.lastActivityAt = Date.now();
  session.subscribers.add(res);
  sendSse(res, 'snapshot', { requests: session.liveRequests });

  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      // Ignore
    }
  }, 20000);

  return () => {
    clearInterval(ping);
    session.subscribers.delete(res);
  };
}

export function captureProxyPageSnapshot(
  sessionId: string,
  options: {
    pageName?: string;
    url?: string;
    title?: string;
    loadTimeMs?: number | null;
    clearAfter?: boolean;
    notes?: string;
  },
): { ok: true; capturedPage: CapturedPage } | { ok: false; error: string } {
  const session = getProxySession(sessionId);
  if (!session) return { ok: false, error: 'Session not found or expired.' };

  const targetUrl = options.url || session.currentUrl;
  const pageTitle = options.title || session.currentTitle || targetUrl;

  let pathname = '/';
  try {
    pathname = new URL(targetUrl).pathname || '/';
  } catch {
    pathname = targetUrl || '/';
  }

  const name = options.pageName?.trim() || pageTitle || pathname || 'Captured Page';
  const snapshotCalls: CapturedApiCall[] = session.liveRequests.map((call) => ({
    ...call,
    queryParams: [...call.queryParams],
    requestHeaders: { ...call.requestHeaders },
    responseHeaders: { ...call.responseHeaders },
  }));

  const capturedPage: CapturedPage = {
    id: crypto.randomUUID(),
    name,
    url: targetUrl,
    pathname,
    title: pageTitle,
    capturedAt: new Date().toISOString(),
    loadTimeMs: options.loadTimeMs ?? null,
    screenshotDataUrl: null,
    apiCalls: snapshotCalls,
    notes: options.notes?.trim() || undefined,
  };

  if (options.clearAfter) {
    session.liveRequests = [];
    broadcast(session, 'cleared', {});
  }

  return { ok: true, capturedPage };
}

function storeCookiesFromResponse(session: ProxySession, url: URL, headers: Headers): void {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
  if (!rawCookies || rawCookies.length === 0) {
    const single = headers.get('set-cookie');
    if (single) rawCookies.push(single);
  }

  for (const raw of rawCookies) {
    const parts = raw.split(';').map((s) => s.trim());
    const nameVal = parts[0];
    if (!nameVal) continue;
    const eqIdx = nameVal.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = nameVal.slice(0, eqIdx).trim();
    const value = nameVal.slice(eqIdx + 1).trim();

    let domain = url.hostname.toLowerCase();
    for (const attr of parts.slice(1)) {
      const [k, v] = attr.split('=');
      if (k && k.trim().toLowerCase() === 'domain' && v) {
        domain = v.trim().replace(/^\./, '').toLowerCase();
      }
    }

    let domainJar = session.cookieJar.get(domain);
    if (!domainJar) {
      domainJar = new Map();
      session.cookieJar.set(domain, domainJar);
    }
    if (value === '' || parts.some((p) => p.toLowerCase() === 'max-age=0')) {
      domainJar.delete(name);
    } else {
      domainJar.set(name, value);
    }
  }
}

function buildCookieHeader(session: ProxySession, hostname: string): string {
  const host = hostname.toLowerCase();
  const pairs: string[] = [];
  for (const [domain, jar] of session.cookieJar.entries()) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      for (const [k, v] of jar.entries()) {
        pairs.push(`${k}=${v}`);
      }
    }
  }
  return pairs.join('; ');
}

function parseQueryParams(rawUrl: string): { origin: string; pathname: string; queryParams: QueryParam[] } {
  try {
    const u = new URL(rawUrl);
    const queryParams: QueryParam[] = [];
    u.searchParams.forEach((value, key) => {
      queryParams.push({ key, value });
    });
    return { origin: u.origin, pathname: u.pathname || '/', queryParams };
  } catch {
    return { origin: '', pathname: rawUrl, queryParams: [] };
  }
}

function detectGraphQL(postData: string | null): { isGraphQL: boolean; operationName?: string } {
  if (!postData) return { isGraphQL: false };
  const trimmed = postData.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return { isGraphQL: false };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const item = Array.isArray(parsed) ? parsed[0] : parsed;
    if (item && typeof item === 'object' && 'query' in item && typeof (item as { query: unknown }).query === 'string') {
      const op =
        'operationName' in item && typeof (item as { operationName: unknown }).operationName === 'string'
          ? (item as { operationName: string }).operationName
          : undefined;
      return { isGraphQL: true, operationName: op };
    }
  } catch {
    // Ignore invalid JSON
  }
  return { isGraphQL: false };
}

function isTextualMime(mime: string): boolean {
  const lower = mime.toLowerCase();
  if (!lower) return true;
  return (
    lower.includes('json') ||
    lower.includes('text/') ||
    lower.includes('xml') ||
    lower.includes('javascript') ||
    lower.includes('ecmascript') ||
    lower.includes('x-www-form-urlencoded') ||
    lower.includes('graphql') ||
    lower.includes('svg')
  );
}

function buildInjectedHookScript(sessionId: string, finalUrl: string): string {
  const escapedUrl = JSON.stringify(finalUrl);
  const escapedSid = JSON.stringify(sessionId);

  return `<script data-netcraft-hook="1">
(function() {
  if (window.__NETCRAFT_INITIALIZED__) return;
  window.__NETCRAFT_INITIALIZED__ = true;

  var SID = ${escapedSid};
  var realUrl = ${escapedUrl};
  var navStart = performance.now();

  function setRealUrl(next) {
    try {
      realUrl = new URL(next, realUrl).toString();
      window.__NETCRAFT_REAL_URL__ = realUrl;
    } catch (e) {}
  }
  setRealUrl(realUrl);

  function toAbsolute(u) {
    try {
      return new URL(String(u), realUrl).toString();
    } catch (e) {
      return String(u);
    }
  }

  function toProxyUrl(targetUrl, isApi) {
    var base = window.location.origin + '/api/proxy?sid=' + encodeURIComponent(SID) + '&url=' + encodeURIComponent(targetUrl);
    if (isApi) base += '&__nc_api=1';
    return base;
  }

  function unwrapProxyUrl(u) {
    try {
      var parsed = new URL(String(u), window.location.href);
      if (parsed.pathname === '/api/proxy' && parsed.searchParams.get('url')) {
        return parsed.searchParams.get('url');
      }
    } catch (e) {}
    return null;
  }

  function notifyParent(type, payload) {
    try {
      window.parent.postMessage({ source: 'netcraft-proxy', type: type, payload: payload }, '*');
    } catch (e) {}
  }

  // Patch history pushState / replaceState so SPA route changes update realUrl accurately
  var origPushState = history.pushState.bind(history);
  var origReplaceState = history.replaceState.bind(history);

  history.pushState = function(state, title, url) {
    if (url) {
      var resolved = toAbsolute(url);
      setRealUrl(resolved);
      notifyParent('NETCRAFT_STATE', { url: realUrl, title: document.title || realUrl, loadState: 'loaded', loadTimeMs: null });
    }
    try {
      return origPushState(state, title, url ? toProxyUrl(realUrl, false) : undefined);
    } catch (e) {
      return undefined;
    }
  };

  history.replaceState = function(state, title, url) {
    if (url) {
      var resolved = toAbsolute(url);
      setRealUrl(resolved);
      notifyParent('NETCRAFT_STATE', { url: realUrl, title: document.title || realUrl, loadState: 'loaded', loadTimeMs: null });
    }
    try {
      return origReplaceState(state, title, url ? toProxyUrl(realUrl, false) : undefined);
    } catch (e) {
      return undefined;
    }
  };

  // Patch window.fetch
  var origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    try {
      var rawInputUrl = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : input.url);
      var unwrapped = unwrapProxyUrl(rawInputUrl);
      var targetUrl = unwrapped || toAbsolute(rawInputUrl);

      if (/^https?:\\/\\//i.test(targetUrl)) {
        var proxied = toProxyUrl(targetUrl, true);
        if (input instanceof Request) {
          var cloned = input.clone();
          var headers = new Headers(cloned.headers);
          if (init && init.headers) {
            new Headers(init.headers).forEach(function(v, k) { headers.set(k, v); });
          }
          var method = (init && init.method) || cloned.method || 'GET';
          if (method === 'GET' || method === 'HEAD') {
            return origFetch(proxied, Object.assign({}, init || {}, { method: method, headers: headers }));
          }
          return cloned.arrayBuffer().then(function(buf) {
            var body = (init && init.body !== undefined) ? init.body : (buf.byteLength > 0 ? buf : undefined);
            return origFetch(proxied, Object.assign({}, init || {}, { method: method, headers: headers, body: body }));
          });
        }
        return origFetch(proxied, init);
      }
    } catch (e) {}
    return origFetch(input, init);
  };

  // Patch XMLHttpRequest
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, async, user, password) {
    try {
      var unwrapped = unwrapProxyUrl(url);
      var targetUrl = unwrapped || toAbsolute(url);
      if (/^https?:\\/\\//i.test(targetUrl)) {
        var proxied = toProxyUrl(targetUrl, true);
        return origOpen.call(this, method, proxied, async !== false, user, password);
      }
    } catch (e) {}
    return origOpen.apply(this, arguments);
  };

  // Patch window.open so popups open inside the NetCraft viewport
  window.open = function(url) {
    if (url) {
      var target = toAbsolute(url);
      if (/^https?:\\/\\//i.test(target)) {
        notifyParent('NETCRAFT_NAVIGATE', { url: target });
        window.location.href = toProxyUrl(target, false);
      }
    }
    return window;
  };

  // Intercept <a> link clicks to keep browsing inside proxy
  document.addEventListener('click', function(e) {
    if (e.defaultPrevented) return;
    var el = e.target;
    while (el && el.tagName !== 'A') {
      el = el.parentElement;
    }
    if (!el || !el.getAttribute) return;
    var href = el.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    var target = toAbsolute(href);
    if (!/^https?:\\/\\//i.test(target)) return;
    e.preventDefault();
    notifyParent('NETCRAFT_NAVIGATE', { url: target });
    window.location.href = toProxyUrl(target, false);
  }, true);

  // Intercept GET <form> submissions
  document.addEventListener('submit', function(e) {
    if (e.defaultPrevented) return;
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    var method = (form.getAttribute('method') || 'GET').toUpperCase();
    var action = form.getAttribute('action') || realUrl;
    var target = toAbsolute(action);
    if (!/^https?:\\/\\//i.test(target)) return;
    if (method === 'GET') {
      e.preventDefault();
      var fd = new FormData(form);
      var u = new URL(target);
      fd.forEach(function(val, key) {
        if (typeof val === 'string') u.searchParams.append(key, val);
      });
      var finalTarget = u.toString();
      notifyParent('NETCRAFT_NAVIGATE', { url: finalTarget });
      window.location.href = toProxyUrl(finalTarget, false);
    }
  }, true);

  document.addEventListener('DOMContentLoaded', function() {
    notifyParent('NETCRAFT_STATE', {
      url: realUrl,
      title: document.title || realUrl,
      loadState: 'domcontentloaded',
      loadTimeMs: null
    });
  });

  window.addEventListener('load', function() {
    notifyParent('NETCRAFT_STATE', {
      url: realUrl,
      title: document.title || realUrl,
      loadState: 'loaded',
      loadTimeMs: Math.round(performance.now() - navStart)
    });
  });
})();
</script>`;
}

function rewriteHtmlForProxy(html: string, finalUrl: string, sessionId: string): string {
  // Remove meta CSP and X-Frame-Options tags that block framing or inline bootstrap hook
  let cleaned = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?\s*(Content-Security-Policy|X-Frame-Options)\s*["']?[^>]*>/gi, '')
    // Strip integrity attributes on scripts/links only if needed? Keep SRI on external scripts since <base> points to target origin.
    ;

  const baseDirUrl = (() => {
    try {
      const u = new URL(finalUrl);
      return u.toString();
    } catch {
      return finalUrl;
    }
  })();

  const injection = `<base href="${baseDirUrl.replace(/"/g, '&quot;')}">${buildInjectedHookScript(sessionId, finalUrl)}`;

  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head[^>]*>/i, (match) => `${match}\n${injection}`);
  } else if (/<html[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${injection}</head>`);
  } else {
    cleaned = `${injection}\n${cleaned}`;
  }

  return cleaned;
}

const SKIP_UPSTREAM_REQ_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'accept-encoding',
  'origin',
  'referer',
  'cookie',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'sec-fetch-user',
  'upgrade-insecure-requests',
]);

const SKIP_DOWNSTREAM_RES_HEADERS = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'set-cookie',
]);

export async function handleProxyRequest(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  const rawTarget = typeof req.query.url === 'string' ? req.query.url : '';
  const sid = typeof req.query.sid === 'string' ? req.query.sid : '';
  const isApiCall = req.query.__nc_api === '1';

  const session = sid ? getProxySession(sid) : undefined;
  const validation = await validatePublicTargetUrl(rawTarget);
  if (!validation.ok) {
    res.status(400).send(
      isApiCall
        ? JSON.stringify({ error: validation.error })
        : `<html><body style="font-family:sans-serif;padding:32px;color:#0f172a"><h3>Unable to load URL</h3><p>${validation.error}</p></body></html>`,
    );
    return;
  }

  let currentUrl = validation.url;
  const method = req.method.toUpperCase();

  // Build forwarded headers
  const outboundHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (SKIP_UPSTREAM_REQ_HEADERS.has(lower)) continue;
    if (typeof v === 'string') {
      outboundHeaders[lower] = v;
    } else if (Array.isArray(v)) {
      outboundHeaders[lower] = v.join(', ');
    }
  }

  if (!outboundHeaders['user-agent']) {
    outboundHeaders['user-agent'] =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  }
  outboundHeaders['origin'] = currentUrl.origin;
  outboundHeaders['referer'] = session?.currentUrl || currentUrl.origin + '/';

  if (session) {
    const cookieHeader = buildCookieHeader(session, currentUrl.hostname);
    if (cookieHeader) {
      outboundHeaders['cookie'] = cookieHeader;
    }
  }

  const rawBodyBuf = Buffer.isBuffer(req.body)
    ? req.body
    : typeof req.body === 'string'
      ? Buffer.from(req.body)
      : req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
        ? Buffer.from(JSON.stringify(req.body))
        : null;

  const requestBodyText =
    rawBodyBuf && rawBodyBuf.length > 0 && method !== 'GET' && method !== 'HEAD'
      ? rawBodyBuf.subarray(0, MAX_BODY_BYTES).toString('utf8')
      : null;

  const isFilteredNoise = isApiCall && isUnnecessaryRequest(currentUrl.toString(), outboundHeaders, false);
  let recordedEntry: CapturedApiCall | null = null;
  const startedAt = Date.now();

  if (session && isApiCall && !isFilteredNoise) {
    const { origin, pathname, queryParams } = parseQueryParams(currentUrl.toString());
    const gql = detectGraphQL(requestBodyText);
    recordedEntry = {
      id: crypto.randomUUID(),
      method,
      url: currentUrl.toString(),
      origin,
      pathname,
      queryParams,
      resourceType: 'fetch',
      requestHeaders: { ...outboundHeaders },
      requestBody: requestBodyText,
      requestContentType: outboundHeaders['content-type'] || '',
      status: null,
      statusText: '',
      responseHeaders: {},
      responseBody: null,
      responseContentType: '',
      responseSizeBytes: 0,
      isJsonResponse: false,
      isGraphQL: gql.isGraphQL,
      graphqlOperationName: gql.operationName,
      durationMs: null,
      timestamp: new Date(startedAt).toISOString(),
      pageUrlAtRequest: session.currentUrl || currentUrl.toString(),
      failed: false,
    };

    session.liveRequests.push(recordedEntry);
    if (session.liveRequests.length > MAX_LIVE_REQUESTS) {
      session.liveRequests.shift();
    }
    broadcast(session, 'api_call', recordedEntry);
  }

  try {
    let upstreamRes: Response | null = null;
    for (let redirects = 0; redirects < 6; redirects++) {
      const fetchOpts: RequestInit = {
        method,
        headers: outboundHeaders,
        redirect: 'manual',
      };
      if (rawBodyBuf && rawBodyBuf.length > 0 && method !== 'GET' && method !== 'HEAD') {
        fetchOpts.body = new Uint8Array(rawBodyBuf);
      }

      upstreamRes = await fetch(currentUrl.toString(), fetchOpts);
      if (session) {
        storeCookiesFromResponse(session, currentUrl, upstreamRes.headers);
      }

      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        const location = upstreamRes.headers.get('location');
        if (!location) break;
        const nextUrlStr = new URL(location, currentUrl).toString();
        const nextCheck = await validatePublicTargetUrl(nextUrlStr);
        if (!nextCheck.ok) {
          res.status(400).send(nextCheck.error);
          return;
        }
        currentUrl = nextCheck.url;
        if (session) {
          const nextCookie = buildCookieHeader(session, currentUrl.hostname);
          if (nextCookie) outboundHeaders['cookie'] = nextCookie;
          else delete outboundHeaders['cookie'];
        }
        continue;
      }
      break;
    }

    if (!upstreamRes) {
      throw new Error('No upstream response received.');
    }

    const durationMs = Date.now() - startedAt;
    const responseHeadersRecord: Record<string, string> = {};
    upstreamRes.headers.forEach((value, key) => {
      responseHeadersRecord[key] = value;
    });

    const ct = upstreamRes.headers.get('content-type') || '';
    const arrayBuf = await upstreamRes.arrayBuffer();
    const resBuf = Buffer.from(arrayBuf);

    if (session && recordedEntry) {
      recordedEntry.durationMs = durationMs;
      recordedEntry.status = upstreamRes.status;
      recordedEntry.statusText = upstreamRes.statusText;
      recordedEntry.responseHeaders = responseHeadersRecord;
      recordedEntry.responseContentType = ct;
      recordedEntry.responseSizeBytes = resBuf.length;

      if (resBuf.length > 0 && isTextualMime(ct)) {
        const text = resBuf.subarray(0, MAX_BODY_BYTES).toString('utf8');
        recordedEntry.responseBody =
          resBuf.length > MAX_BODY_BYTES
            ? `${text}\n... [truncated ${resBuf.length - MAX_BODY_BYTES} bytes]`
            : text;
        const trimmed = text.trim();
        if (ct.toLowerCase().includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            JSON.parse(trimmed);
            recordedEntry.isJsonResponse = true;
          } catch {
            recordedEntry.isJsonResponse = false;
          }
        }
      } else if (resBuf.length > 0) {
        recordedEntry.responseBody = `[Binary payload: ${resBuf.length} bytes, type: ${ct || 'unknown'}]`;
      }

      if (isUnnecessaryResponse(currentUrl.toString(), upstreamRes.status, ct, resBuf.length)) {
        session.liveRequests = session.liveRequests.filter((item) => item.id !== recordedEntry!.id);
        broadcast(session, 'api_remove', { id: recordedEntry.id });
      } else {
        broadcast(session, 'api_update', recordedEntry);
      }
    }

    res.status(upstreamRes.status);
    upstreamRes.headers.forEach((value, key) => {
      if (!SKIP_DOWNSTREAM_RES_HEADERS.has(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });

    if (!isApiCall && ct.toLowerCase().includes('text/html') && session) {
      session.currentUrl = currentUrl.toString();
      const html = resBuf.toString('utf8');
      const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
      if (titleMatch?.[1]) {
        session.currentTitle = titleMatch[1].trim();
      }
      const rewritten = rewriteHtmlForProxy(html, currentUrl.toString(), session.id);
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.send(rewritten);
      return;
    }

    res.send(resBuf);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    if (session && recordedEntry) {
      recordedEntry.durationMs = Date.now() - startedAt;
      recordedEntry.failed = true;
      recordedEntry.failureText = message;
      broadcast(session, 'api_update', recordedEntry);
    }

    if (isApiCall) {
      res.status(502).json({ error: message });
    } else {
      res
        .status(502)
        .send(
          `<html><body style="font-family:sans-serif;padding:32px;color:#0f172a"><h3>Failed to load target page</h3><p>${message.replace(/</g, '&lt;')}</p></body></html>`,
        );
    }
  }
}
