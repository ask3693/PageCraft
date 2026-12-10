import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CapturedPagesView } from './components/CapturedPagesView';
import { CaptureStudio } from './components/CaptureStudio';
import { ExportSuiteView } from './components/ExportSuiteView';
import { type AppTab, TopBar } from './components/TopBar';
import type {
  BrowserPageState,
  CaptureSuite,
  CapturedApiCall,
  CapturedPage,
} from './types/capture';
import {
  downloadTextFile,
  generatePostmanCollection,
  isNoiseUrl,
} from './utils/exporters';

function createDefaultSuite(): CaptureSuite {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: 'Default Test Suite',
    createdAt: now,
    updatedAt: now,
    pages: [],
  };
}

export default function App() {
  const initialSuite = useMemo(() => createDefaultSuite(), []);
  const [suites, setSuites] = useState<CaptureSuite[]>([initialSuite]);
  const [activeSuiteId, setActiveSuiteId] = useState<string>(initialSuite.id);
  const [activeTab, setActiveTab] = useState<AppTab>('studio');

  // Proxied iframe session state
  const [sessionState, setSessionState] = useState<BrowserPageState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [liveRequests, setLiveRequests] = useState<CapturedApiCall[]>([]);
  const [isNavigating, setIsNavigating] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [reloadCounter, setReloadCounter] = useState(0);
  const [toast, setToast] = useState<{ message: string; actionLabel?: string } | null>(null);

  const historyRef = useRef<{ urls: string[]; index: number }>({ urls: [], index: -1 });
  const sessionIdRef = useRef<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const activeSuite = useMemo(
    () => suites.find((s) => s.id === activeSuiteId) ?? suites[0],
    [suites, activeSuiteId],
  );

  // Clear any previously stored suites so refresh always starts fresh
  useEffect(() => {
    try {
      localStorage.removeItem('netcraft_suites_v1');
      localStorage.removeItem('netcraft_active_suite_id_v1');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const showToast = useCallback((message: string, actionLabel?: string) => {
    setToast({ message, actionLabel });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  }, []);

  const syncHistoryFlags = useCallback((url: string, title?: string, loadState?: BrowserPageState['loadState'], loadTimeMs?: number | null) => {
    setSessionState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        url,
        title: title ?? prev.title,
        loadState: loadState ?? prev.loadState,
        lastLoadTimeMs: loadTimeMs !== undefined ? loadTimeMs : prev.lastLoadTimeMs,
        canGoBack: historyRef.current.index > 0,
        canGoForward: historyRef.current.index < historyRef.current.urls.length - 1,
      };
    });
  }, []);

  // Listen to postMessage events from inside the proxied iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as {
        source?: string;
        type?: string;
        payload?: {
          url?: string;
          title?: string;
          loadState?: BrowserPageState['loadState'];
          loadTimeMs?: number | null;
        };
      };
      if (!data || data.source !== 'netcraft-proxy' || !data.payload) return;

      if (data.type === 'NETCRAFT_STATE') {
        const nextUrl = data.payload.url || '';
        const nextTitle = data.payload.title || nextUrl;
        if (data.payload.loadState === 'loaded') {
          setIsNavigating(false);
        }
        setSessionState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            url: nextUrl || prev.url,
            title: nextTitle || prev.title,
            loadState: data.payload?.loadState ?? prev.loadState,
            lastLoadTimeMs:
              data.payload?.loadTimeMs !== undefined
                ? data.payload.loadTimeMs
                : prev.lastLoadTimeMs,
            canGoBack: historyRef.current.index > 0,
            canGoForward: historyRef.current.index < historyRef.current.urls.length - 1,
          };
        });
      } else if (data.type === 'NETCRAFT_NAVIGATE' && data.payload.url) {
        const nextUrl = data.payload.url;
        const h = historyRef.current;
        if (h.urls[h.index] !== nextUrl) {
          h.urls = [...h.urls.slice(0, h.index + 1), nextUrl];
          h.index = h.urls.length - 1;
        }
        setIsNavigating(true);
        syncHistoryFlags(nextUrl, nextUrl, 'loading', null);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [syncHistoryFlags]);

  const connectEventStream = useCallback((sessionId: string) => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const es = new EventSource(`/api/session/${sessionId}/events`);
    eventSourceRef.current = es;

    es.addEventListener('snapshot', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          requests: CapturedApiCall[];
        };
        if (Array.isArray(payload.requests)) {
          setLiveRequests(payload.requests);
        }
      } catch {
        // Ignore
      }
    });

    es.addEventListener('api_call', (ev) => {
      try {
        const call = JSON.parse((ev as MessageEvent).data) as CapturedApiCall;
        setLiveRequests((prev) => {
          if (prev.some((c) => c.id === call.id)) return prev;
          return [...prev, call];
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('api_update', (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as CapturedApiCall;
        setLiveRequests((prev) => {
          const idx = prev.findIndex((c) => c.id === updated.id);
          if (idx === -1) return [...prev, updated];
          const copy = [...prev];
          copy[idx] = updated;
          return copy;
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('api_remove', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { id?: string };
        if (payload.id) {
          setLiveRequests((prev) => prev.filter((c) => c.id !== payload.id));
        }
      } catch {
        // Ignore
      }
    });

    es.addEventListener('cleared', () => {
      setLiveRequests([]);
    });
  }, []);

  const initSession = useCallback(async () => {
    setSessionError(null);
    setLiveRequests([]);
    historyRef.current = { urls: [], index: -1 };

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (sessionIdRef.current) {
      const oldId = sessionIdRef.current;
      sessionIdRef.current = null;
      void fetch(`/api/session/${oldId}`, { method: 'DELETE' }).catch(() => {});
    }

    try {
      const res = await fetch('/api/session', { method: 'POST' });
      const data = (await res.json()) as { sessionId?: string; error?: string };
      if (!res.ok || !data.sessionId) {
        setSessionError(data.error || 'Could not start NetCraft proxy session.');
        return;
      }
      sessionIdRef.current = data.sessionId;
      setSessionState({
        sessionId: data.sessionId,
        url: '',
        title: '',
        loadState: 'idle',
        lastLoadTimeMs: null,
        canGoBack: false,
        canGoForward: false,
        viewport: { width: 1280, height: 800 },
      });
      connectEventStream(data.sessionId);
    } catch {
      setSessionError('Unable to connect to NetCraft server.');
    }
  }, [connectEventStream]);

  useEffect(() => {
    void initSession();
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
      if (sessionIdRef.current) {
        navigator.sendBeacon?.(`/api/session/${sessionIdRef.current}`);
      }
    };
  }, [initSession]);

  const handleNavigate = useCallback(
    async (rawUrl: string, clearBuffer = false) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      setSessionError(null);
      setIsNavigating(true);
      try {
        if (clearBuffer) {
          await fetch(`/api/session/${sid}/clear`, { method: 'POST' });
          setLiveRequests([]);
        }
        const res = await fetch(`/api/session/${sid}/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawUrl }),
        });
        const data = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !data.url) {
          setIsNavigating(false);
          setSessionError(data.error || 'Invalid target URL.');
          return;
        }

        const h = historyRef.current;
        if (h.urls[h.index] !== data.url) {
          h.urls = [...h.urls.slice(0, h.index + 1), data.url];
          h.index = h.urls.length - 1;
        }

        setReloadCounter((c) => c + 1);
        syncHistoryFlags(data.url, data.url, 'loading', null);
      } catch {
        setIsNavigating(false);
        setSessionError('Network error validating target URL.');
      }
    },
    [syncHistoryFlags],
  );

  const handleBack = useCallback(() => {
    const h = historyRef.current;
    if (h.index <= 0) return;
    h.index -= 1;
    const prevUrl = h.urls[h.index];
    setIsNavigating(true);
    setReloadCounter((c) => c + 1);
    syncHistoryFlags(prevUrl, prevUrl, 'loading', null);
  }, [syncHistoryFlags]);

  const handleForward = useCallback(() => {
    const h = historyRef.current;
    if (h.index >= h.urls.length - 1) return;
    h.index += 1;
    const nextUrl = h.urls[h.index];
    setIsNavigating(true);
    setReloadCounter((c) => c + 1);
    syncHistoryFlags(nextUrl, nextUrl, 'loading', null);
  }, [syncHistoryFlags]);

  const handleReload = useCallback(() => {
    if (!sessionState?.url) return;
    setIsNavigating(true);
    setReloadCounter((c) => c + 1);
    syncHistoryFlags(sessionState.url, sessionState.title, 'loading', null);
  }, [sessionState?.url, sessionState?.title, syncHistoryFlags]);

  const handleClearBuffer = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    await fetch(`/api/session/${sid}/clear`, { method: 'POST' });
    setLiveRequests([]);
  }, []);

  const handleCapturePage = useCallback(
    async (opts: {
      pageName: string;
      clearAfter: boolean;
      excludeNoise: boolean;
      notes?: string;
    }) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      setIsCapturing(true);
      try {
        const res = await fetch(`/api/session/${sid}/capture`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageName: opts.pageName,
            url: sessionState?.url,
            title: sessionState?.title,
            loadTimeMs: sessionState?.lastLoadTimeMs,
            clearAfter: opts.clearAfter,
            notes: opts.notes,
          }),
        });
        const data = (await res.json()) as { capturedPage?: CapturedPage; error?: string };
        if (!res.ok || !data.capturedPage) {
          setSessionError(data.error || 'Failed to capture page snapshot.');
          return;
        }

        const filteredCalls = data.capturedPage.apiCalls.filter((call) => {
          if (call.resourceType !== 'xhr' && call.resourceType !== 'fetch') return false;
          if (opts.excludeNoise && isNoiseUrl(call.url)) return false;
          return true;
        });

        const finalPage: CapturedPage = {
          ...data.capturedPage,
          apiCalls: filteredCalls,
        };

        setSuites((prev) =>
          prev.map((suite) =>
            suite.id === activeSuite.id
              ? {
                  ...suite,
                  updatedAt: new Date().toISOString(),
                  pages: [...suite.pages, finalPage],
                }
              : suite,
          ),
        );

        showToast(
          `Captured "${finalPage.name}" with ${finalPage.apiCalls.length} API calls`,
          'View Captured Pages',
        );
      } catch {
        setSessionError('Failed to save captured page.');
      } finally {
        setIsCapturing(false);
      }
    },
    [activeSuite.id, sessionState?.url, sessionState?.title, sessionState?.lastLoadTimeMs, showToast],
  );

  // Suite & Page CRUD handlers
  const handleCreateSuite = () => {
    const now = new Date().toISOString();
    const next: CaptureSuite = {
      id: crypto.randomUUID(),
      name: `Test Suite ${suites.length + 1}`,
      createdAt: now,
      updatedAt: now,
      pages: [],
    };
    setSuites((prev) => [...prev, next]);
    setActiveSuiteId(next.id);
  };

  const handleRenameSuite = (suiteId: string, name: string) => {
    setSuites((prev) =>
      prev.map((s) => (s.id === suiteId ? { ...s, name, updatedAt: new Date().toISOString() } : s)),
    );
  };

  const handleDeleteSuite = (suiteId: string) => {
    setSuites((prev) => {
      const remaining = prev.filter((s) => s.id !== suiteId);
      if (remaining.length === 0) {
        const fresh = createDefaultSuite();
        setActiveSuiteId(fresh.id);
        return [fresh];
      }
      if (activeSuiteId === suiteId) {
        setActiveSuiteId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleRenamePage = (pageId: string, name: string) => {
    setSuites((prev) =>
      prev.map((s) =>
        s.id === activeSuite.id
          ? {
              ...s,
              updatedAt: new Date().toISOString(),
              pages: s.pages.map((p) => (p.id === pageId ? { ...p, name } : p)),
            }
          : s,
      ),
    );
  };

  const handleDeletePage = (pageId: string) => {
    setSuites((prev) =>
      prev.map((s) =>
        s.id === activeSuite.id
          ? {
              ...s,
              updatedAt: new Date().toISOString(),
              pages: s.pages.filter((p) => p.id !== pageId),
            }
          : s,
      ),
    );
  };

  const handleDeleteCallFromPage = (pageId: string, callId: string) => {
    setSuites((prev) =>
      prev.map((s) =>
        s.id === activeSuite.id
          ? {
              ...s,
              updatedAt: new Date().toISOString(),
              pages: s.pages.map((p) =>
                p.id === pageId
                  ? { ...p, apiCalls: p.apiCalls.filter((c) => c.id !== callId) }
                  : p,
              ),
            }
          : s,
      ),
    );
  };

  const handleImportSuiteJson = (jsonText: string): { ok: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<CaptureSuite>;
      if (!parsed || !Array.isArray(parsed.pages)) {
        return { ok: false, error: 'Invalid NetCraft suite JSON format.' };
      }
      const now = new Date().toISOString();
      const imported: CaptureSuite = {
        id: crypto.randomUUID(),
        name: parsed.name || 'Imported Suite',
        createdAt: parsed.createdAt || now,
        updatedAt: now,
        pages: parsed.pages,
      };
      setSuites((prev) => [...prev, imported]);
      setActiveSuiteId(imported.id);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not parse JSON file.' };
    }
  };

  const totalApiCount = useMemo(
    () => activeSuite.pages.reduce((acc, p) => acc + p.apiCalls.length, 0),
    [activeSuite.pages],
  );

  const handleTopBarPrimaryAction = () => {
    if (activeTab === 'studio') {
      if (sessionState?.url) {
        setCaptureModalOpen(true);
      }
    } else if (activeSuite.pages.length > 0) {
      const collection = generatePostmanCollection(activeSuite.name, activeSuite.pages);
      downloadTextFile(
        `${activeSuite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'api-suite'}.postman_collection.json`,
        JSON.stringify(collection, null, 2),
        'application/json',
      );
    } else {
      setActiveTab('studio');
    }
  };

  const primaryActionLabel =
    activeTab === 'studio'
      ? 'Capture Page'
      : activeSuite.pages.length > 0
        ? 'Download Postman'
        : 'Capture First Page';

  const primaryActionDisabled = activeTab === 'studio' && !sessionState?.url;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        capturedPageCount={activeSuite.pages.length}
        totalApiCount={totalApiCount}
        onPrimaryAction={handleTopBarPrimaryAction}
        primaryActionLabel={primaryActionLabel}
        primaryActionDisabled={primaryActionDisabled}
      />

      {activeTab === 'studio' && (
        <CaptureStudio
          sessionState={sessionState}
          sessionError={sessionError}
          liveRequests={liveRequests}
          isNavigating={isNavigating}
          isCapturing={isCapturing}
          captureModalOpen={captureModalOpen}
          setCaptureModalOpen={setCaptureModalOpen}
          reloadCounter={reloadCounter}
          onNavigate={handleNavigate}
          onBack={handleBack}
          onForward={handleForward}
          onReload={handleReload}
          onClearBuffer={handleClearBuffer}
          onCapturePage={handleCapturePage}
          onRestartSession={initSession}
        />
      )}

      {activeTab === 'pages' && (
        <CapturedPagesView
          suites={suites}
          activeSuite={activeSuite}
          onSelectSuite={setActiveSuiteId}
          onCreateSuite={handleCreateSuite}
          onRenameSuite={handleRenameSuite}
          onDeleteSuite={handleDeleteSuite}
          onRenamePage={handleRenamePage}
          onDeletePage={handleDeletePage}
          onDeleteCallFromPage={handleDeleteCallFromPage}
          onImportSuiteJson={handleImportSuiteJson}
          onGoToStudio={() => setActiveTab('studio')}
        />
      )}

      {activeTab === 'export' && (
        <ExportSuiteView
          suite={activeSuite}
          onGoToStudio={() => setActiveTab('studio')}
        />
      )}

      {/* Non-blocking capture confirmation toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-4 text-xs"
        >
          <span>{toast.message}</span>
          {toast.actionLabel && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('pages');
                setToast(null);
              }}
              className="font-semibold text-blue-300 hover:text-blue-200 underline underline-offset-2 whitespace-nowrap cursor-pointer"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
