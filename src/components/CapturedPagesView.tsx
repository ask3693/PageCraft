import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CaptureSuite, CapturedApiCall, CapturedPage } from '../types/capture';
import { downloadTextFile, generatePlaywrightPageSpec } from '../utils/exporters';
import {
  formatBytes,
  formatDuration,
  formatTimestampTime,
  getMethodColor,
  getStatusDisplay,
  summarizeContentType,
} from '../utils/formatters';
import { ApiCallInspector } from './ApiCallInspector';

interface CapturedPagesViewProps {
  suites: CaptureSuite[];
  activeSuite: CaptureSuite;
  onSelectSuite: (suiteId: string) => void;
  onCreateSuite: () => void;
  onRenameSuite: (suiteId: string, name: string) => void;
  onDeleteSuite: (suiteId: string) => void;
  onRenamePage: (pageId: string, name: string) => void;
  onDeletePage: (pageId: string) => void;
  onDeleteCallFromPage: (pageId: string, callId: string) => void;
  onImportSuiteJson: (jsonText: string) => { ok: boolean; error?: string };
  onGoToStudio: () => void;
}

export function CapturedPagesView({
  suites,
  activeSuite,
  onSelectSuite,
  onCreateSuite,
  onRenameSuite,
  onDeleteSuite,
  onRenamePage,
  onDeletePage,
  onDeleteCallFromPage,
  onImportSuiteJson,
  onGoToStudio,
}: CapturedPagesViewProps) {
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [expandedCallIds, setExpandedCallIds] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [showScreenshot, setShowScreenshot] = useState(false);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [editingPageName, setEditingPageName] = useState('');
  const [editingSuiteName, setEditingSuiteName] = useState(false);
  const [suiteNameDraft, setSuiteNameDraft] = useState(activeSuite.name);
  const [copiedSpec, setCopiedSpec] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSuiteNameDraft(activeSuite.name);
  }, [activeSuite.id, activeSuite.name]);

  // Keep selected page synchronized
  const selectedPage: CapturedPage | null = useMemo(() => {
    if (activeSuite.pages.length === 0) return null;
    return activeSuite.pages.find((p) => p.id === selectedPageId) ?? activeSuite.pages[0];
  }, [activeSuite.pages, selectedPageId]);

  useEffect(() => {
    if (selectedPage && selectedPage.id !== selectedPageId) {
      setSelectedPageId(selectedPage.id);
    }
  }, [selectedPage, selectedPageId]);

  const filteredCalls: CapturedApiCall[] = useMemo(() => {
    if (!selectedPage) return [];
    return selectedPage.apiCalls.filter((call) => {
      if (methodFilter !== 'ALL' && call.method !== methodFilter) return false;
      if (searchQuery.trim()) {
        const needle = searchQuery.toLowerCase();
        return (
          call.url.toLowerCase().includes(needle) ||
          call.method.toLowerCase().includes(needle) ||
          String(call.status ?? '').includes(needle)
        );
      }
      return true;
    });
  }, [selectedPage, methodFilter, searchQuery]);

  const toggleCallExpanded = (callId: string) => {
    setExpandedCallIds((prev) => {
      const next = new Set(prev);
      if (next.has(callId)) {
        next.delete(callId);
      } else {
        next.add(callId);
      }
      return next;
    });
  };

  const allFilteredExpanded =
    filteredCalls.length > 0 && filteredCalls.every((c) => expandedCallIds.has(c.id));

  const toggleExpandAll = () => {
    if (allFilteredExpanded) {
      setExpandedCallIds(new Set());
    } else {
      setExpandedCallIds(new Set(filteredCalls.map((c) => c.id)));
    }
  };

  const handleCopyPlaywrightSpec = async () => {
    if (!selectedPage) return;
    try {
      await navigator.clipboard.writeText(generatePlaywrightPageSpec(selectedPage));
      setCopiedSpec(true);
      setTimeout(() => setCopiedSpec(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleFileImport = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    const text = await file.text();
    const res = onImportSuiteJson(text);
    if (!res.ok) {
      setImportError(res.error || 'Invalid JSON file.');
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-slate-50">
      {/* Left Sidebar: Suite & Captured Pages */}
      <aside className="w-[272px] bg-white border-r border-slate-200 flex flex-col min-h-0 shrink-0">
        {/* Suite Switcher */}
        <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Test Suite</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onCreateSuite}
                title="Create new suite"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Import JSON suite"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  void handleFileImport(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {editingSuiteName ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onRenameSuite(activeSuite.id, suiteNameDraft.trim() || activeSuite.name);
                  setEditingSuiteName(false);
                }}
                className="flex-1 flex items-center gap-1"
              >
                <input
                  type="text"
                  autoFocus
                  value={suiteNameDraft}
                  onChange={(e) => setSuiteNameDraft(e.target.value)}
                  onBlur={() => {
                    onRenameSuite(activeSuite.id, suiteNameDraft.trim() || activeSuite.name);
                    setEditingSuiteName(false);
                  }}
                  className="w-full px-2 py-1 text-xs font-medium border border-blue-500 rounded bg-white focus:outline-none"
                />
              </form>
            ) : (
              <>
                <select
                  value={activeSuite.id}
                  onChange={(e) => onSelectSuite(e.target.value)}
                  aria-label="Select capture suite"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                >
                  {suites.map((suite) => (
                    <option key={suite.id} value={suite.id}>
                      {suite.name} ({suite.pages.length})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setEditingSuiteName(true)}
                  title="Rename suite"
                  aria-label="Rename suite"
                  className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                {suites.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteSuite(activeSuite.id)}
                    title="Delete suite"
                    aria-label="Delete suite"
                    className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>

          {importError && (
            <p className="text-xs text-red-700">{importError}</p>
          )}
        </div>

        {/* Captured Pages List */}
        <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <span className="font-semibold text-slate-700">Captured Pages</span>
          <span className="tabular-nums">{activeSuite.pages.length} total</span>
        </div>

        <div className="flex-1 overflow-auto divide-y divide-slate-100">
          {activeSuite.pages.length > 0 ? (
            activeSuite.pages.map((page, index) => {
              const isSelected = selectedPage?.id === page.id;
              const isEditing = editingPageId === page.id;

              return (
                <div
                  key={page.id}
                  onClick={() => {
                    if (!isEditing) {
                      setSelectedPageId(page.id);
                      setExpandedCallIds(new Set());
                    }
                  }}
                  className={`group px-3.5 py-3 cursor-pointer transition-colors ${
                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          onRenamePage(page.id, editingPageName.trim() || page.name);
                          setEditingPageId(null);
                        }}
                        className="flex-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingPageName}
                          onChange={(e) => setEditingPageName(e.target.value)}
                          onBlur={() => {
                            onRenamePage(page.id, editingPageName.trim() || page.name);
                            setEditingPageId(null);
                          }}
                          className="w-full px-2 py-0.5 text-xs font-semibold border border-blue-500 rounded bg-white focus:outline-none"
                        />
                      </form>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {String(index + 1).padStart(2, '0')}. {page.name}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 font-mono truncate">
                          {page.pathname}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 tabular-nums flex items-center gap-1.5">
                          <span>{page.apiCalls.length} API calls</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTimestampTime(page.capturedAt)}</span>
                        </div>
                      </div>
                    )}

                    {!isEditing && (
                      <div
                        className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPageId(page.id);
                            setEditingPageName(page.name);
                          }}
                          title="Rename page"
                          aria-label="Rename page"
                          className="p-1 text-slate-400 hover:text-slate-800 rounded cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePage(page.id)}
                          title="Delete page"
                          aria-label="Delete page"
                          className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-6 text-center text-xs text-slate-500">
              No pages captured yet in this suite.
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
        {selectedPage ? (
          <>
            {/* Page Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-6 flex-wrap shrink-0">
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-bold text-slate-900 tracking-tight truncate">
                  {selectedPage.name}
                </h1>
                <div className="mt-1 text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-slate-700 break-all">{selectedPage.url}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{selectedPage.apiCalls.length} API calls</span>
                  {selectedPage.loadTimeMs !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        Loaded in {formatDuration(selectedPage.loadTimeMs)}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatTimestampTime(selectedPage.capturedAt)}</span>
                </div>
                {selectedPage.notes && (
                  <p className="mt-1.5 text-xs text-slate-600">{selectedPage.notes}</p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedPage.screenshotDataUrl && (
                  <button
                    type="button"
                    onClick={() => setShowScreenshot((s) => !s)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      showScreenshot
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{showScreenshot ? 'Hide Snapshot' : 'View Snapshot'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyPlaywrightSpec}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {copiedSpec ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span>{copiedSpec ? 'Copied Playwright Spec' : 'Copy Playwright Spec'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${selectedPage.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'page'}.json`,
                      JSON.stringify(selectedPage, null, 2),
                      'application/json',
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>Export Page JSON</span>
                </button>
              </div>
            </div>

            {showScreenshot && selectedPage.screenshotDataUrl && (
              <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 shrink-0">
                <img
                  src={selectedPage.screenshotDataUrl}
                  alt={`Snapshot of ${selectedPage.name}`}
                  className="max-h-64 rounded-lg border border-slate-200 shadow-xs"
                />
              </div>
            )}

            {/* Filter Toolbar */}
            <div className="px-6 py-2.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2 flex-1 max-w-md">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search captured endpoints, status, URL..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <select
                  value={methodFilter}
                  onChange={(e) => setMethodFilter(e.target.value)}
                  aria-label="Filter calls by method"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
                >
                  <option value="ALL">All Methods</option>
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="PATCH">PATCH</option>
                  <option value="DELETE">DELETE</option>
                </select>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs text-slate-500 tabular-nums">
                  Showing {filteredCalls.length} of {selectedPage.apiCalls.length} calls
                </span>
                {filteredCalls.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleExpandAll}
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {allFilteredExpanded ? 'Collapse All' : 'Expand All'}
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Accordion List of All Captured API Calls */}
            <div className="flex-1 overflow-auto bg-slate-50/40">
              {filteredCalls.length > 0 ? (
                <div className="divide-y divide-slate-200 border-b border-slate-200 bg-white">
                  {filteredCalls.map((call, idx) => {
                    const status = getStatusDisplay(call);
                    const isExpanded = expandedCallIds.has(call.id);
                    return (
                      <div key={call.id} className="bg-white">
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onClick={() => toggleCallExpanded(call.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              toggleCallExpanded(call.id);
                            }
                          }}
                          className={`px-6 py-3 flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                            isExpanded ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span className="text-slate-500 shrink-0">
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-blue-600" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </span>
                            <span className="text-xs font-mono text-slate-400 tabular-nums w-6 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded shrink-0 ${getMethodColor(
                                call.method,
                              )}`}
                            >
                              {call.method}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-mono font-medium text-slate-900 truncate">
                                {call.pathname}
                                {call.queryParams.length > 0
                                  ? `?${call.queryParams.map((q) => `${q.key}=${q.value}`).join('&')}`
                                  : ''}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                                {call.origin.replace(/^https?:\/\//, '')}
                                {call.requestBody ? ' · includes request body' : ''}
                                {call.graphqlOperationName ? ` · GraphQL: ${call.graphqlOperationName}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-5 shrink-0 text-xs">
                            <span className="hidden sm:inline text-slate-600 w-16 text-right">
                              {summarizeContentType(call.responseContentType)}
                            </span>
                            <span className={`font-mono font-medium tabular-nums w-28 text-right ${status.textClass}`}>
                              {status.label}
                            </span>
                            <span className="hidden md:inline font-mono text-slate-600 tabular-nums w-16 text-right">
                              {formatDuration(call.durationMs)}
                            </span>
                            <span className="hidden md:inline font-mono text-slate-600 tabular-nums w-16 text-right">
                              {formatBytes(call.responseSizeBytes)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteCallFromPage(selectedPage.id, call.id);
                              }}
                              title="Remove API call from page"
                              aria-label="Remove API call"
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-white">
                            <ApiCallInspector call={call} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500">
                  No API calls match the current filter on this page.
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md text-center">
              <h2 className="text-lg font-bold text-slate-900">No pages captured yet</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Open the Capture Studio, navigate to each page of your target web application,
                and click Capture Page once the page finishes loading to build your structured API
                inventory.
              </p>
              <button
                type="button"
                onClick={onGoToStudio}
                className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
              >
                Open Capture Studio
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
