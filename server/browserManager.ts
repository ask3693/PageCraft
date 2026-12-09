import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Response as ExpressResponse } from 'express';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, CDPSession, Page, Request, Response as PlaywrightResponse } from 'playwright-core';
import type { BrowserPageState, CapturedApiCall, CapturedPage, PageLoadState, QueryParam } from '../src/types/capture.ts';
import { isUnnecessaryRequest, isUnnecessaryResponse } from './apiFilter.ts';
import { isSafeSubresourceUrl, validatePublicTargetUrl } from './urlGuard.ts';

const MAX_BODY_BYTES = 512 * 1024;
const SESSION_IDLE_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_LIVE_REQUESTS = 500;

const TRACKED_RESOURCE_TYPES = new Set(['xhr', 'fetch']);

interface ManagedSession {
  id: string;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession | null;
  viewport: { width: number; height: number };
  currentUrl: string;
  currentTitle: string;
  loadState: PageLoadState;
  lastLoadTimeMs: number | null;
  navStartedAt: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
  liveRequests: CapturedApiCall[];
  pendingMap: Map<Request, CapturedApiCall & { startedAt: number }>;
  subscribers: Set<ExpressResponse>;
  lastScreenshotDataUrl: string | null;
  isTakingScreenshot: boolean;
  followUpTimers: NodeJS.Timeout[];
  lastActivityAt: number;
}

let sharedBrowserPromise: Promise<Browser> | null = null;
const sessions = new Map<string, ManagedSession>();

function findChromiumExecutable(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function getBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    const executablePath = findChromiumExecutable();
    sharedBrowserPromise = chromium
      .launch({
        executablePath,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
        ],
      })
      .then((browser) => {
        browser.on('disconnected', () => {
          sharedBrowserPromise = null;
        });
        return browser;
      })
      .catch((err) => {
        sharedBrowserPromise = null;
        throw err;
      });
  }
  return sharedBrowserPromise;
}

// Cleanup idle sessions every 2 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      void closeSession(id);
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

function broadcast(session: ManagedSession, event: string, data: unknown): void {
  for (const sub of session.subscribers) {
    sendSse(sub, event, data);
  }
}

export function buildPageState(session: ManagedSession): BrowserPageState {
  return {
    sessionId: session.id,
    url: session.currentUrl,
    title: session.currentTitle,
    loadState: session.loadState,
    lastLoadTimeMs: session.lastLoadTimeMs,
    canGoBack: session.canGoBack,
    canGoForward: session.canGoForward,
    viewport: session.viewport,
  };
}

async function refreshNavMeta(session: ManagedSession): Promise<void> {
  try {
    session.currentUrl = session.page.url();
    session.currentTitle = await session.page.title().catch(() => session.currentUrl);
  } catch {
    // Ignore closed page errors
  }

  if (session.cdp) {
    try {
      const history = (await session.cdp.send('Page.getNavigationHistory')) as {
        currentIndex: number;
        entries: unknown[];
      };
      session.canGoBack = history.currentIndex > 0;
      session.canGoForward = history.currentIndex < history.entries.length - 1;
    } catch {
      // Fallback if CDP fails
    }
  }
}

async function captureAndBroadcastFrame(session: ManagedSession): Promise<string | null> {
  if (session.isTakingScreenshot || session.page.isClosed()) {
    return session.lastScreenshotDataUrl;
  }
  session.isTakingScreenshot = true;
  try {
    const buffer = await session.page.screenshot({
      type: 'jpeg',
      quality: 78,
      fullPage: false,
    });
    const dataUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`;
    session.lastScreenshotDataUrl = dataUrl;
    broadcast(session, 'frame', { dataUrl });
    return dataUrl;
  } catch {
    return session.lastScreenshotDataUrl;
  } finally {
    session.isTakingScreenshot = false;
  }
}

function scheduleFollowUpFrames(session: ManagedSession): void {
  for (const timer of session.followUpTimers) {
    clearTimeout(timer);
  }
  session.followUpTimers = [];

  for (const delay of [220, 750, 1600]) {
    const t = setTimeout(async () => {
      await refreshNavMeta(session);
      broadcast(session, 'state', buildPageState(session));
      await captureAndBroadcastFrame(session);
    }, delay);
    session.followUpTimers.push(t);
  }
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
      const op = 'operationName' in item && typeof (item as { operationName: unknown }).operationName === 'string'
        ? (item as { operationName: string }).operationName
        : undefined;
      return { isGraphQL: true, operationName: op };
    }
  } catch {
    // Not JSON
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

function attachPageListeners(session: ManagedSession): void {
  const { page } = session;

  // SSRF defense on subresources/redirects
  void page.route('**/*', async (route) => {
    const url = route.request().url();
    if (!isSafeSubresourceUrl(url)) {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });

  // Keep target="_blank" popups inside the same viewport
  page.on('popup', async (popup) => {
    try {
      const popupUrl = popup.url();
      await popup.close();
      if (popupUrl && popupUrl !== 'about:blank' && isSafeSubresourceUrl(popupUrl)) {
        await navigateSession(session.id, popupUrl, false);
      }
    } catch {
      // Ignore popup teardown errors
    }
  });

  page.on('framenavigated', async (frame) => {
    if (frame === page.mainFrame()) {
      await refreshNavMeta(session);
      broadcast(session, 'state', buildPageState(session));
    }
  });

  page.on('domcontentloaded', async () => {
    if (session.loadState === 'loading') {
      session.loadState = 'domcontentloaded';
    }
    await refreshNavMeta(session);
    broadcast(session, 'state', buildPageState(session));
    await captureAndBroadcastFrame(session);
  });

  page.on('load', async () => {
    session.loadState = 'loaded';
    if (session.navStartedAt) {
      session.lastLoadTimeMs = Date.now() - session.navStartedAt;
    }
    await refreshNavMeta(session);
    broadcast(session, 'state', buildPageState(session));
    await captureAndBroadcastFrame(session);
    scheduleFollowUpFrames(session);
  });

  page.on('request', async (req: Request) => {
    const resourceType = req.resourceType();
    if (!TRACKED_RESOURCE_TYPES.has(resourceType)) return;
    const reqUrl = req.url();
    if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) return;

    let isThirdPartyFrame = false;
    const frame = req.frame();
    if (frame && frame !== page.mainFrame()) {
      try {
        const mainOrigin = new URL(page.url()).origin;
        const frameOrigin = new URL(frame.url()).origin;
        if (mainOrigin && frameOrigin && mainOrigin !== frameOrigin) {
          isThirdPartyFrame = true;
        }
      } catch {
        isThirdPartyFrame = true;
      }
    }

    const startedAt = Date.now();
    const { origin, pathname, queryParams } = parseQueryParams(reqUrl);
    let requestHeaders: Record<string, string> = {};
    try {
      requestHeaders = await req.allHeaders();
    } catch {
      requestHeaders = req.headers();
    }

    if (isUnnecessaryRequest(reqUrl, requestHeaders, isThirdPartyFrame)) {
      return;
    }

    const postData = req.postData();
    const truncatedBody =
      postData && postData.length > MAX_BODY_BYTES
        ? `${postData.slice(0, MAX_BODY_BYTES)}\n... [truncated]`
        : postData;

    const reqCt = requestHeaders['content-type'] || requestHeaders['Content-Type'] || '';
    const gql = detectGraphQL(truncatedBody);

    const entry: CapturedApiCall & { startedAt: number } = {
      id: crypto.randomUUID(),
      method: req.method().toUpperCase(),
      url: reqUrl,
      origin,
      pathname,
      queryParams,
      resourceType,
      requestHeaders,
      requestBody: truncatedBody,
      requestContentType: reqCt,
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
      pageUrlAtRequest: session.currentUrl || page.url(),
      failed: false,
      startedAt,
    };

    session.pendingMap.set(req, entry);
    session.liveRequests.push(entry);
    if (session.liveRequests.length > MAX_LIVE_REQUESTS) {
      session.liveRequests.shift();
    }
    broadcast(session, 'api_call', entry);
  });

  page.on('response', async (res: PlaywrightResponse) => {
    const req = res.request();
    const entry = session.pendingMap.get(req);
    if (!entry) return;

    const durationMs = Date.now() - entry.startedAt;
    entry.durationMs = durationMs;
    entry.status = res.status();
    entry.statusText = res.statusText();

    try {
      entry.responseHeaders = await res.allHeaders();
    } catch {
      entry.responseHeaders = res.headers();
    }

    const ct = entry.responseHeaders['content-type'] || entry.responseHeaders['Content-Type'] || '';
    entry.responseContentType = ct;

    if (res.status() !== 204 && res.status() !== 304 && (res.status() < 300 || res.status() >= 400)) {
      try {
        const buf = await res.body();
        entry.responseSizeBytes = buf.length;
        if (buf.length > 0 && isTextualMime(ct)) {
          const text = buf.subarray(0, MAX_BODY_BYTES).toString('utf8');
          entry.responseBody =
            buf.length > MAX_BODY_BYTES ? `${text}\n... [truncated ${buf.length - MAX_BODY_BYTES} bytes]` : text;
          const trimmed = text.trim();
          if (ct.toLowerCase().includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              JSON.parse(trimmed);
              entry.isJsonResponse = true;
            } catch {
              entry.isJsonResponse = false;
            }
          }
        } else if (buf.length > 0) {
          entry.responseBody = `[Binary payload: ${buf.length} bytes, type: ${ct || 'unknown'}]`;
        }
      } catch {
        // Body unavailable (redirect / stream / closed)
      }
    }

    session.pendingMap.delete(req);

    if (isUnnecessaryResponse(req.url(), res.status(), ct, entry.responseSizeBytes)) {
      session.liveRequests = session.liveRequests.filter((item) => item.id !== entry.id);
      broadcast(session, 'api_remove', { id: entry.id });
      return;
    }

    broadcast(session, 'api_update', entry);
  });

  page.on('requestfailed', (req: Request) => {
    const entry = session.pendingMap.get(req);
    if (!entry) return;
    entry.durationMs = Date.now() - entry.startedAt;
    entry.failed = true;
    entry.failureText = req.failure()?.errorText || 'Request failed';
    session.pendingMap.delete(req);
    broadcast(session, 'api_update', entry);
  });
}

export async function createSession(): Promise<ManagedSession> {
  const browser = await getBrowser();
  const viewport = { width: 1280, height: 800 };
  const context = await browser.newContext({
    viewport,
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    ignoreHTTPSErrors: true,
  });

  const page = await context.newPage();
  let cdp: CDPSession | null = null;
  try {
    cdp = await context.newCDPSession(page);
  } catch {
    cdp = null;
  }

  const id = crypto.randomUUID();
  const session: ManagedSession = {
    id,
    context,
    page,
    cdp,
    viewport,
    currentUrl: '',
    currentTitle: 'New Browser Tab',
    loadState: 'idle',
    lastLoadTimeMs: null,
    navStartedAt: null,
    canGoBack: false,
    canGoForward: false,
    liveRequests: [],
    pendingMap: new Map(),
    subscribers: new Set(),
    lastScreenshotDataUrl: null,
    isTakingScreenshot: false,
    followUpTimers: [],
    lastActivityAt: Date.now(),
  };

  attachPageListeners(session);
  sessions.set(id, session);
  return session;
}

export function getSession(sessionId: string): ManagedSession | undefined {
  const session = sessions.get(sessionId);
  if (session) {
    session.lastActivityAt = Date.now();
  }
  return session;
}

export async function closeSession(sessionId: string): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  for (const timer of session.followUpTimers) {
    clearTimeout(timer);
  }
  for (const sub of session.subscribers) {
    try {
      sub.end();
    } catch {
      // Ignore
    }
  }
  await session.context.close().catch(() => {});
}

export function subscribeToSession(session: ManagedSession, res: ExpressResponse): () => void {
  session.lastActivityAt = Date.now();
  session.subscribers.add(res);

  sendSse(res, 'state', buildPageState(session));
  sendSse(res, 'snapshot', { requests: session.liveRequests });
  if (session.lastScreenshotDataUrl) {
    sendSse(res, 'frame', { dataUrl: session.lastScreenshotDataUrl });
  }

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

export async function navigateSession(
  sessionId: string,
  rawUrl: string,
  clearBuffer = false,
): Promise<{ ok: true; state: BrowserPageState } | { ok: false; error: string }> {
  const session = getSession(sessionId);
  if (!session) return { ok: false, error: 'Browser session not found or expired.' };

  const validation = await validatePublicTargetUrl(rawUrl);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  if (clearBuffer) {
    session.liveRequests = [];
    session.pendingMap.clear();
    broadcast(session, 'cleared', {});
  }

  session.loadState = 'loading';
  session.navStartedAt = Date.now();
  session.currentUrl = validation.url.toString();
  broadcast(session, 'state', buildPageState(session));

  try {
    await session.page.goto(validation.url.toString(), {
      waitUntil: 'load',
      timeout: 25000,
    });
    // Wait briefly for initial post-load XHR/fetch burst to settle
    await session.page.waitForLoadState('networkidle', { timeout: 3500 }).catch(() => {});
    session.loadState = 'loaded';
    if (session.navStartedAt) {
      session.lastLoadTimeMs = Date.now() - session.navStartedAt;
    }
    await refreshNavMeta(session);
    broadcast(session, 'state', buildPageState(session));
    await captureAndBroadcastFrame(session);
    scheduleFollowUpFrames(session);
    return { ok: true, state: buildPageState(session) };
  } catch (err) {
    session.loadState = 'loaded';
    await refreshNavMeta(session);
    broadcast(session, 'state', buildPageState(session));
    await captureAndBroadcastFrame(session);
    const message = err instanceof Error ? err.message : 'Navigation failed.';
    return { ok: false, error: message };
  }
}

export interface BrowserActionInput {
  type: 'click' | 'dblclick' | 'type' | 'key' | 'scroll' | 'back' | 'forward' | 'reload';
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  deltaY?: number;
}

export async function performSessionAction(
  sessionId: string,
  action: BrowserActionInput,
): Promise<{ ok: true; state: BrowserPageState } | { ok: false; error: string }> {
  const session = getSession(sessionId);
  if (!session) return { ok: false, error: 'Browser session not found or expired.' };

  const { page } = session;
  const beforeUrl = page.url();

  try {
    switch (action.type) {
      case 'click': {
        if (typeof action.x === 'number' && typeof action.y === 'number') {
          await page.mouse.click(action.x, action.y);
        }
        break;
      }
      case 'dblclick': {
        if (typeof action.x === 'number' && typeof action.y === 'number') {
          await page.mouse.dblclick(action.x, action.y);
        }
        break;
      }
      case 'type': {
        if (typeof action.text === 'string' && action.text.length > 0) {
          await page.keyboard.type(action.text, { delay: 12 });
        }
        break;
      }
      case 'key': {
        if (typeof action.key === 'string' && action.key.length > 0) {
          await page.keyboard.press(action.key);
        }
        break;
      }
      case 'scroll': {
        const deltaY = typeof action.deltaY === 'number' ? action.deltaY : 300;
        if (typeof action.x === 'number' && typeof action.y === 'number') {
          await page.mouse.move(action.x, action.y);
        }
        await page.mouse.wheel(0, deltaY);
        break;
      }
      case 'back': {
        session.loadState = 'loading';
        session.navStartedAt = Date.now();
        broadcast(session, 'state', buildPageState(session));
        await page.goBack({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        session.loadState = 'loaded';
        break;
      }
      case 'forward': {
        session.loadState = 'loading';
        session.navStartedAt = Date.now();
        broadcast(session, 'state', buildPageState(session));
        await page.goForward({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        session.loadState = 'loaded';
        break;
      }
      case 'reload': {
        session.loadState = 'loading';
        session.navStartedAt = Date.now();
        broadcast(session, 'state', buildPageState(session));
        await page.reload({ waitUntil: 'load', timeout: 20000 }).catch(() => null);
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        session.loadState = 'loaded';
        if (session.navStartedAt) {
          session.lastLoadTimeMs = Date.now() - session.navStartedAt;
        }
        break;
      }
    }

    // Give SPA click handlers / XHR bursts a moment to fire
    if (action.type === 'click' || action.type === 'key' || action.type === 'dblclick') {
      await page.waitForTimeout(260);
      if (page.url() !== beforeUrl) {
        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
      }
    } else if (action.type === 'scroll' || action.type === 'type') {
      await page.waitForTimeout(120);
    }

    await refreshNavMeta(session);
    broadcast(session, 'state', buildPageState(session));
    await captureAndBroadcastFrame(session);
    scheduleFollowUpFrames(session);

    return { ok: true, state: buildPageState(session) };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Action failed.';
    return { ok: false, error: message };
  }
}

export async function setSessionViewport(
  sessionId: string,
  width: number,
  height: number,
): Promise<{ ok: true; state: BrowserPageState } | { ok: false; error: string }> {
  const session = getSession(sessionId);
  if (!session) return { ok: false, error: 'Browser session not found or expired.' };

  const clampedW = Math.min(1920, Math.max(320, Math.round(width)));
  const clampedH = Math.min(1200, Math.max(480, Math.round(height)));
  session.viewport = { width: clampedW, height: clampedH };
  await session.page.setViewportSize(session.viewport);
  broadcast(session, 'state', buildPageState(session));
  await captureAndBroadcastFrame(session);
  return { ok: true, state: buildPageState(session) };
}

export function clearSessionBuffer(sessionId: string): boolean {
  const session = getSession(sessionId);
  if (!session) return false;
  session.liveRequests = [];
  session.pendingMap.clear();
  broadcast(session, 'cleared', {});
  return true;
}

export async function capturePageSnapshot(
  sessionId: string,
  options: { pageName?: string; clearAfter?: boolean; notes?: string },
): Promise<{ ok: true; capturedPage: CapturedPage } | { ok: false; error: string }> {
  const session = getSession(sessionId);
  if (!session) return { ok: false, error: 'Browser session not found or expired.' };

  await refreshNavMeta(session);
  const screenshotDataUrl = await captureAndBroadcastFrame(session);

  let pathname = '/';
  try {
    pathname = new URL(session.currentUrl).pathname || '/';
  } catch {
    pathname = session.currentUrl || '/';
  }

  const defaultName = session.currentTitle?.trim() || pathname || 'Captured Page';
  const name = options.pageName?.trim() || defaultName;

  // Snapshot only completed or failed requests cleanly cloned
  const snapshotCalls: CapturedApiCall[] = session.liveRequests.map((call) => ({
    ...call,
    queryParams: [...call.queryParams],
    requestHeaders: { ...call.requestHeaders },
    responseHeaders: { ...call.responseHeaders },
  }));

  const capturedPage: CapturedPage = {
    id: crypto.randomUUID(),
    name,
    url: session.currentUrl,
    pathname,
    title: session.currentTitle || name,
    capturedAt: new Date().toISOString(),
    loadTimeMs: session.lastLoadTimeMs,
    screenshotDataUrl,
    apiCalls: snapshotCalls,
    notes: options.notes?.trim() || undefined,
  };

  if (options.clearAfter) {
    session.liveRequests = [];
    session.pendingMap.clear();
    broadcast(session, 'cleared', {});
  }

  return { ok: true, capturedPage };
}
