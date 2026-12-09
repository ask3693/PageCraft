import { type FormEvent, type KeyboardEvent, type MouseEvent, type WheelEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CornerDownLeft,
  Globe,
  Monitor,
  RotateCw,
  Search,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { BrowserPageState, CapturedApiCall, ViewportPreset } from '../types/capture';
import { isNoiseUrl } from '../utils/exporters';
import { formatBytes, formatDuration, getMethodColor, getStatusDisplay } from '../utils/formatters';
import { ApiCallInspector } from './ApiCallInspector';

const VIEWPORT_PRESETS: ViewportPreset[] = [
  { id: 'laptop', label: '1280 × 800', width: 1280, height: 800 },
  { id: 'desktop', label: '1440 × 900', width: 1440, height: 900 },
  { id: 'mobile', label: '390 × 844', width: 390, height: 844 },
];

const DEMO_TARGETS = [
  {
    name: 'Demoblaze E-Commerce',
    url: 'https://www.demoblaze.com',
    summary: 'Multi-page store firing category, product, and cart REST APIs',
  },
  {
    name: 'DummyJSON Playground',
    url: 'https://dummyjson.com',
    summary: 'Interactive JSON API showcase with live fetch requests',
  },
  {
    name: 'ReqRes API Sandbox',
    url: 'https://reqres.in',
    summary: 'Public QA endpoint tester for GET, POST, PUT, and DELETE flows',
  },
  {
    name: 'ExpandTesting Practice',
    url: 'https://practice.expandtesting.com',
    summary: 'Automation QA sandbox with login, forms, and dynamic pages',
  },
];

interface CaptureStudioProps {
  sessionState: BrowserPageState | null;
  sessionError: string | null;
  screenshotDataUrl: string | null;
  liveRequests: CapturedApiCall[];
  isNavigating: boolean;
  isCapturing: boolean;
  captureModalOpen: boolean;
  setCaptureModalOpen: (open: boolean) => void;
  onNavigate: (url: string, clearBuffer?: boolean) => Promise<void>;
  onAction: (action: {
    type: 'click' | 'dblclick' | 'type' | 'key' | 'scroll' | 'back' | 'forward' | 'reload';
    x?: number;
    y?: number;
    text?: string;
    key?: string;
    deltaY?: number;
  }) => Promise<void>;
  onViewportChange: (width: number, height: number) => Promise<void>;
  onClearBuffer: () => Promise<void>;
  onCapturePage: (opts: {
    pageName: string;
    clearAfter: boolean;
    excludeNoise: boolean;
    notes?: string;
  }) => Promise<void>;
  onRestartSession: () => Promise<void>;
}

export function CaptureStudio({
  sessionState,
  sessionError,
  screenshotDataUrl,
  liveRequests,
  isNavigating,
  isCapturing,
  captureModalOpen,
  setCaptureModalOpen,
  onNavigate,
  onAction,
  onViewportChange,
  onClearBuffer,
  onCapturePage,
  onRestartSession,
}: CaptureStudioProps) {
  const [urlInput, setUrlInput] = useState('');
  const [quickText, setQuickText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState<string>('ALL');
  const [hideNoise, setHideNoise] = useState(true);
  const [selectedLiveCallId, setSelectedLiveCallId] = useState<string | null>(null);
  const [clickRipple, setClickRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  // Capture Modal state
  const [captureName, setCaptureName] = useState('');
  const [captureNotes, setCaptureNotes] = useState('');
  const [clearAfterCapture, setClearAfterCapture] = useState(true);
  const [excludeNoiseOnCapture, setExcludeNoiseOnCapture] = useState(true);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastWheelRef = useRef<number>(0);

  useEffect(() => {
    if (sessionState?.url) {
      setUrlInput(sessionState.url);
    }
  }, [sessionState?.url]);

  useEffect(() => {
    if (captureModalOpen && sessionState) {
      const fallbackPath = (() => {
        try {
          return new URL(sessionState.url).pathname || '/';
        } catch {
          return 'Captured Page';
        }
      })();
      setCaptureName(sessionState.title?.trim() || fallbackPath);
      setCaptureNotes('');
      setExcludeNoiseOnCapture(hideNoise);
    }
  }, [captureModalOpen, sessionState, hideNoise]);

  const { filteredCalls, hiddenNoiseCount, apiOnlyCount } = useMemo(() => {
    let noiseHidden = 0;
    let apiCount = 0;
    const filtered: CapturedApiCall[] = [];

    for (const call of liveRequests) {
      if (call.resourceType !== 'xhr' && call.resourceType !== 'fetch') continue;
      apiCount++;

      const noisy = isNoiseUrl(call.url);
      if (hideNoise && noisy) {
        noiseHidden++;
        continue;
      }

      if (methodFilter !== 'ALL') {
        if (methodFilter === 'MUTATIONS') {
          if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(call.method)) continue;
        } else if (call.method !== methodFilter) {
          continue;
        }
      }

      if (searchQuery.trim()) {
        const needle = searchQuery.toLowerCase();
        const matches =
          call.url.toLowerCase().includes(needle) ||
          call.method.toLowerCase().includes(needle) ||
          (call.graphqlOperationName?.toLowerCase().includes(needle) ?? false);
        if (!matches) continue;
      }

      filtered.push(call);
    }

    return {
      filteredCalls: filtered,
      hiddenNoiseCount: noiseHidden,
      apiOnlyCount: apiCount,
    };
  }, [liveRequests, hideNoise, methodFilter, searchQuery]);

  const selectedLiveCall = useMemo(
    () => liveRequests.find((c) => c.id === selectedLiveCallId) ?? null,
    [liveRequests, selectedLiveCallId],
  );

  const handleUrlSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    await onNavigate(urlInput.trim(), false);
  };

  const computeViewportCoords = (e: MouseEvent<HTMLImageElement>): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img || !sessionState) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const scaleX = sessionState.viewport.width / rect.width;
    const scaleY = sessionState.viewport.height / rect.height;
    return {
      x: Math.max(0, Math.min(sessionState.viewport.width, Math.round((e.clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(sessionState.viewport.height, Math.round((e.clientY - rect.top) * scaleY))),
    };
  };

  const handleViewportClick = async (e: MouseEvent<HTMLImageElement>) => {
    const coords = computeViewportCoords(e);
    if (!coords || !imgRef.current) return;
    const rect = imgRef.current.getBoundingClientRect();
    setClickRipple({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      id: Date.now(),
    });
    setTimeout(() => setClickRipple(null), 350);
    await onAction({ type: 'click', x: coords.x, y: coords.y });
  };

  const handleViewportDoubleClick = async (e: MouseEvent<HTMLImageElement>) => {
    const coords = computeViewportCoords(e);
    if (!coords) return;
    await onAction({ type: 'dblclick', x: coords.x, y: coords.y });
  };

  const handleViewportWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!screenshotDataUrl) return;
    const now = Date.now();
    if (now - lastWheelRef.current < 120) return;
    lastWheelRef.current = now;
    void onAction({ type: 'scroll', deltaY: e.deltaY });
  };

  const handleViewportKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!screenshotDataUrl) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const specialKeys = new Set([
      'Enter',
      'Backspace',
      'Tab',
      'Escape',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Delete',
      'Home',
      'End',
    ]);

    if (specialKeys.has(e.key)) {
      e.preventDefault();
      void onAction({ type: 'key', key: e.key });
      return;
    }

    if (e.key.length === 1) {
      e.preventDefault();
      void onAction({ type: 'type', text: e.key });
    }
  };

  const handleQuickTextSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickText) return;
    const textToSend = quickText;
    setQuickText('');
    await onAction({ type: 'type', text: textToSend });
  };

  const handleConfirmCapture = async (e: FormEvent) => {
    e.preventDefault();
    await onCapturePage({
      pageName: captureName.trim() || sessionState?.title || 'Captured Page',
      clearAfter: clearAfterCapture,
      excludeNoise: excludeNoiseOnCapture,
      notes: captureNotes.trim() || undefined,
    });
    setCaptureModalOpen(false);
    setSelectedLiveCallId(null);
  };

  const loadStatusText = (() => {
    if (!sessionState) return 'Starting browser...';
    if (isNavigating || sessionState.loadState === 'loading') return 'Loading page...';
    if (sessionState.loadState === 'domcontentloaded') return 'DOM ready, settling network...';
    if (sessionState.loadState === 'loaded') {
      return sessionState.lastLoadTimeMs !== null
        ? `Page loaded · ${formatDuration(sessionState.lastLoadTimeMs)}`
        : 'Page loaded';
    }
    return 'Browser ready';
  })();

  const isMobileViewport = sessionState?.viewport.width === 390;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-slate-50">
      {/* Left / Main Browser Canvas */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 border-b lg:border-b-0 lg:border-r border-slate-200">
        {/* Browser Navigation Toolbar */}
        <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex items-center gap-2.5 flex-wrap shrink-0">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={!sessionState?.canGoBack || isNavigating}
              onClick={() => onAction({ type: 'back' })}
              title="Back"
              aria-label="Back"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-35 disabled:hover:bg-transparent rounded-md transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!sessionState?.canGoForward || isNavigating}
              onClick={() => onAction({ type: 'forward' })}
              title="Forward"
              aria-label="Forward"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-35 disabled:hover:bg-transparent rounded-md transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!sessionState?.url || isNavigating}
              onClick={() => onAction({ type: 'reload' })}
              title="Reload page"
              aria-label="Reload page"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-35 disabled:hover:bg-transparent rounded-md transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCw className={`w-4 h-4 ${isNavigating ? 'animate-spin text-blue-600' : ''}`} />
            </button>
          </div>

          <form onSubmit={handleUrlSubmit} className="flex-1 flex items-center gap-2 min-w-[240px]">
            <div className="relative flex-1">
              <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Enter target URL (e.g. https://www.demoblaze.com)"
                className="w-full pl-9 pr-3 py-1.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={!sessionState || isNavigating || !urlInput.trim()}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:bg-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              Go
            </button>
          </form>

          {/* Viewport Switcher */}
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg shrink-0">
            {VIEWPORT_PRESETS.map((preset) => {
              const active = sessionState?.viewport.width === preset.width;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onViewportChange(preset.width, preset.height)}
                  title={preset.label}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {preset.id === 'mobile' ? (
                    <Smartphone className="w-3.5 h-3.5" />
                  ) : (
                    <Monitor className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden xl:inline">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-toolbar: Load Status & Quick Page Capture */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-4 text-xs shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`font-medium whitespace-nowrap ${
                sessionState?.loadState === 'loaded'
                  ? 'text-emerald-700'
                  : sessionState?.loadState === 'loading' || isNavigating
                    ? 'text-blue-700'
                    : 'text-slate-600'
              }`}
            >
              {loadStatusText}
            </span>
            {sessionState?.title && sessionState.url && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-slate-600 truncate max-w-md">{sessionState.title}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClearBuffer}
              disabled={liveRequests.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Buffer</span>
            </button>
            <button
              type="button"
              onClick={() => setCaptureModalOpen(true)}
              disabled={!sessionState?.url}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:bg-slate-300 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Capture Page ({filteredCalls.length})</span>
            </button>
          </div>
        </div>

        {sessionError && (
          <div className="px-4 py-2.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-4 text-xs text-red-800 shrink-0">
            <span className="truncate">{sessionError}</span>
            <button
              type="button"
              onClick={onRestartSession}
              className="px-2.5 py-1 font-medium text-red-800 bg-white border border-red-200 rounded hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset Browser
            </button>
          </div>
        )}

        {/* Interactive Browser Viewport */}
        <div
          tabIndex={0}
          onWheel={handleViewportWheel}
          onKeyDown={handleViewportKeyDown}
          className="flex-1 overflow-auto bg-slate-100 p-4 flex flex-col items-center justify-start focus:outline-none"
        >
          {screenshotDataUrl ? (
            <div
              className={`relative bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs ${
                isMobileViewport ? 'max-w-[390px] w-full' : 'w-full max-w-[1280px]'
              }`}
            >
              <img
                ref={imgRef}
                src={screenshotDataUrl}
                alt={sessionState?.title || 'Remote browser viewport'}
                onClick={handleViewportClick}
                onDoubleClick={handleViewportDoubleClick}
                draggable={false}
                className="w-full h-auto block select-none cursor-pointer"
              />
              {clickRipple && (
                <span
                  key={clickRipple.id}
                  style={{ left: clickRipple.x - 10, top: clickRipple.y - 10 }}
                  className="pointer-events-none absolute w-5 h-5 rounded-full border-2 border-blue-600 bg-blue-500/20 animate-ping"
                />
              )}
            </div>
          ) : (
            <div className="w-full max-w-2xl my-auto bg-white border border-slate-200 rounded-xl p-8">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight text-balance">
                Navigate pages manually and capture every loaded API call
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Enter any public web application URL above to open an interactive browser session.
                Click through pages, sign in, or trigger actions—then capture each page one by one
                to save its API endpoints, request headers, request bodies, and response payloads.
              </p>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-slate-200">
                <div>
                  <div className="text-xs font-semibold text-slate-900">01. Load &amp; Browse</div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Wait for the page to finish loading or click links directly in the viewport.
                  </p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900">02. Capture Page</div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Snapshot all XHR &amp; Fetch calls made for that page into your test suite.
                  </p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900">03. Export Tests</div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Download Postman collections, Playwright API specs, HAR, or cURL snippets.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-6 border-t border-slate-200">
                <div className="text-xs font-semibold text-slate-900 mb-3">
                  Try a public test target
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DEMO_TARGETS.map((target) => (
                    <button
                      key={target.url}
                      type="button"
                      disabled={!sessionState || isNavigating}
                      onClick={() => {
                        setUrlInput(target.url);
                        void onNavigate(target.url, true);
                      }}
                      className="text-left p-3 border border-slate-200 rounded-lg hover:border-blue-400 hover:bg-blue-50/30 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="text-xs font-semibold text-slate-900">{target.name}</div>
                      <div className="mt-0.5 text-xs font-mono text-blue-700 truncate">
                        {target.url}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 line-clamp-1">
                        {target.summary}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Inline Input Helper Bar for effortless form entry inside remote browser */}
        {screenshotDataUrl && (
          <div className="bg-white border-t border-slate-200 px-4 py-2 flex items-center gap-2 shrink-0">
            <form onSubmit={handleQuickTextSubmit} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder="Click a field in the viewport above, then type here or directly on the page..."
                className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={!quickText}
                className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Send Text
              </button>
            </form>
            <button
              type="button"
              onClick={() => onAction({ type: 'key', key: 'Enter' })}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <CornerDownLeft className="w-3.5 h-3.5" />
              <span>Enter</span>
            </button>
            <button
              type="button"
              onClick={() => onAction({ type: 'key', key: 'Tab' })}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Tab
            </button>
          </div>
        )}
      </div>

      {/* Right Panel: Live Network Buffer */}
      <aside className="w-full lg:w-[440px] xl:w-[500px] flex flex-col bg-white min-h-0 shrink-0 h-[42vh] lg:h-auto">
        <div className="px-4 py-3 border-b border-slate-200 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Live Page API Buffer</h2>
              <div className="mt-0.5 text-xs text-slate-500 tabular-nums flex items-center gap-1.5">
                <span>{filteredCalls.length} shown</span>
                <span aria-hidden="true">·</span>
                <span>{apiOnlyCount} XHR/Fetch total</span>
                {hiddenNoiseCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{hiddenNoiseCount} trackers hidden</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="mt-3 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter endpoint URL..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <select
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              aria-label="Filter by HTTP method"
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">All Methods</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="MUTATIONS">POST / PUT / PATCH / DEL</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>
          </div>

          <div className="mt-2.5 flex items-center gap-4 text-xs text-slate-600">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideNoise}
                onChange={(e) => setHideNoise(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Hide analytics &amp; trackers</span>
            </label>
          </div>
        </div>

        {/* Request List */}
        <div className={`${selectedLiveCall ? 'h-1/2' : 'flex-1'} overflow-auto divide-y divide-slate-100`}>
          {filteredCalls.length > 0 ? (
            filteredCalls.map((call) => {
              const status = getStatusDisplay(call);
              const isSelected = selectedLiveCall?.id === call.id;
              return (
                <button
                  key={call.id}
                  type="button"
                  onClick={() => setSelectedLiveCallId(isSelected ? null : call.id)}
                  className={`w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors cursor-pointer ${
                    isSelected ? 'bg-blue-50/60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 text-[11px] font-mono font-semibold border rounded shrink-0 ${getMethodColor(
                          call.method,
                        )}`}
                      >
                        {call.method}
                      </span>
                      <span className="text-xs font-mono text-slate-900 truncate">
                        {call.pathname}
                        {call.queryParams.length > 0 ? `?${call.queryParams.map((q) => q.key).join('&')}` : ''}
                      </span>
                    </div>
                    <span className={`text-xs font-mono font-medium tabular-nums shrink-0 ${status.textClass}`}>
                      {call.status ?? (call.failed ? 'ERR' : '...')}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span className="truncate max-w-[200px]">{call.origin.replace(/^https?:\/\//, '')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDuration(call.durationMs)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(call.responseSizeBytes)}</span>
                    {call.graphqlOperationName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-blue-700 font-medium truncate">{call.graphqlOperationName}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          ) : (
            <div className="p-8 text-center">
              <p className="text-xs font-medium text-slate-700">No API calls in current buffer</p>
              <p className="mt-1 text-xs text-slate-500">
                {sessionState?.url
                  ? 'Interact with the page or wait for XHR/Fetch requests to fire, then click Capture Page.'
                  : 'Load a URL in the browser viewport to start intercepting API traffic.'}
              </p>
            </div>
          )}
        </div>

        {/* Inline Live Payload Inspector */}
        {selectedLiveCall && (
          <div className="h-1/2 min-h-[260px] flex flex-col border-t border-slate-200">
            <ApiCallInspector
              call={selectedLiveCall}
              onClose={() => setSelectedLiveCallId(null)}
            />
          </div>
        )}
      </aside>

      {/* Capture Page Confirmation Modal */}
      {captureModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="capture-modal-title"
        >
          <form
            onSubmit={handleConfirmCapture}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 id="capture-modal-title" className="text-base font-semibold text-slate-900">
                Capture Current Page
              </h3>
              <p className="mt-1 text-xs text-slate-500 truncate font-mono">
                {sessionState?.url}
              </p>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label htmlFor="capture-page-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Page Name
                </label>
                <input
                  id="capture-page-name"
                  type="text"
                  required
                  value={captureName}
                  onChange={(e) => setCaptureName(e.target.value)}
                  placeholder="e.g. Product Listing Page"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label htmlFor="capture-page-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Automation Notes (optional)
                </label>
                <input
                  id="capture-page-notes"
                  type="text"
                  value={captureNotes}
                  onChange={(e) => setCaptureNotes(e.target.value)}
                  placeholder="e.g. Loaded after filtering Electronics category"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="pt-2 space-y-2.5 border-t border-slate-100 text-xs text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeNoiseOnCapture}
                    onChange={(e) => setExcludeNoiseOnCapture(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Exclude analytics &amp; third-party tracking calls</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearAfterCapture}
                    onChange={(e) => setClearAfterCapture(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Clear live buffer after capture (ready for next page)</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setCaptureModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isCapturing}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-blue-400 cursor-pointer"
              >
                {isCapturing ? 'Saving...' : 'Save Page Capture'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
