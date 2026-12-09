import { useMemo, useState } from 'react';
import { Check, Copy, Search, X } from 'lucide-react';
import type { CapturedApiCall } from '../types/capture';
import {
  generateCurlCommand,
  generatePlaywrightCallBlock,
  generatePytestSnippet,
} from '../utils/exporters';
import {
  formatBytes,
  formatDuration,
  formatTimestampTime,
  getMethodColor,
  getStatusDisplay,
  summarizeContentType,
  tryPrettyJson,
} from '../utils/formatters';

type InspectorTab = 'response' | 'request' | 'headers' | 'params' | 'code';
type CodeFlavor = 'playwright' | 'curl' | 'pytest';

interface ApiCallInspectorProps {
  call: CapturedApiCall;
  onClose?: () => void;
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function ApiCallInspector({ call, onClose }: ApiCallInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('response');
  const [rawMode, setRawMode] = useState(false);
  const [codeFlavor, setCodeFlavor] = useState<CodeFlavor>('playwright');
  const [payloadSearch, setPayloadSearch] = useState('');

  const status = getStatusDisplay(call);
  const reqPretty = useMemo(() => tryPrettyJson(call.requestBody), [call.requestBody]);
  const resPretty = useMemo(() => tryPrettyJson(call.responseBody), [call.responseBody]);

  const codeSnippet = useMemo(() => {
    if (codeFlavor === 'curl') return generateCurlCommand(call);
    if (codeFlavor === 'pytest') return generatePytestSnippet(call);
    return generatePlaywrightCallBlock(call);
  }, [call, codeFlavor]);

  const reqHeadersEntries = useMemo(() => Object.entries(call.requestHeaders), [call.requestHeaders]);
  const resHeadersEntries = useMemo(() => Object.entries(call.responseHeaders), [call.responseHeaders]);

  const filterLines = (text: string) => {
    if (!payloadSearch.trim()) return text;
    const needle = payloadSearch.toLowerCase();
    return text
      .split('\n')
      .filter((line) => line.toLowerCase().includes(needle))
      .join('\n');
  };

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'response', label: 'Response Payload' },
    { id: 'request', label: call.requestBody ? 'Request Body (1)' : 'Request Body' },
    {
      id: 'headers',
      label: `Headers (${reqHeadersEntries.length + resHeadersEntries.length})`,
    },
    { id: 'params', label: `Query Params (${call.queryParams.length})` },
    { id: 'code', label: 'Automation Code' },
  ];

  const displayedResponse = rawMode ? call.responseBody ?? '' : resPretty.formatted;
  const displayedRequest = rawMode ? call.requestBody ?? '' : reqPretty.formatted;

  return (
    <div className="flex flex-col h-full bg-white border-t border-slate-200">
      {/* Header summary */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              className={`px-2 py-0.5 text-xs font-mono font-semibold border rounded ${getMethodColor(
                call.method,
              )}`}
            >
              {call.method}
            </span>
            <span className={`text-xs font-mono font-semibold tabular-nums ${status.textClass}`}>
              {status.label}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-600 font-mono tabular-nums">
              {formatDuration(call.durationMs)}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-600 font-mono tabular-nums">
              {formatBytes(call.responseSizeBytes)}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-600">
              {call.resourceType.toUpperCase()} / {summarizeContentType(call.responseContentType)}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {formatTimestampTime(call.timestamp)}
            </span>
            {call.isGraphQL && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs font-medium text-blue-700">
                  GraphQL{call.graphqlOperationName ? `: ${call.graphqlOperationName}` : ''}
                </span>
              </>
            )}
          </div>
          <p className="mt-1.5 text-xs font-mono text-slate-800 break-all select-all">{call.url}</p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-md transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Inspector Tab Bar */}
      <div className="px-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white overflow-x-auto shrink-0">
        <div className="flex items-center gap-5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {(activeTab === 'response' || activeTab === 'request') && (
          <div className="flex items-center gap-2 py-1.5 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={payloadSearch}
                onChange={(e) => setPayloadSearch(e.target.value)}
                placeholder="Filter lines..."
                className="pl-7 pr-2.5 py-1 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500 w-36"
              />
            </div>
            <div className="flex items-center p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setRawMode(false)}
                className={`px-2 py-0.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  !rawMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Pretty
              </button>
              <button
                type="button"
                onClick={() => setRawMode(true)}
                className={`px-2 py-0.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  rawMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Raw
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-auto p-4 bg-white max-h-[440px]">
        {activeTab === 'response' && (
          <div className="h-full flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {call.responseContentType || 'No content-type header'}
              </span>
              {call.responseBody && (
                <CopyButton text={displayedResponse} label="Copy Response" />
              )}
            </div>
            {call.responseBody ? (
              <pre className="flex-1 max-h-[340px] overflow-auto p-3.5 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                {filterLines(displayedResponse) || 'No lines match filter.'}
              </pre>
            ) : (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                {call.failed
                  ? `Request failed: ${call.failureText || 'Unknown error'}`
                  : 'No response body returned for this request.'}
              </div>
            )}
          </div>
        )}

        {activeTab === 'request' && (
          <div className="h-full flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {call.requestContentType || 'No request content-type'}
              </span>
              {call.requestBody && (
                <CopyButton text={displayedRequest} label="Copy Request Body" />
              )}
            </div>
            {call.requestBody ? (
              <pre className="flex-1 max-h-[340px] overflow-auto p-3.5 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                {filterLines(displayedRequest) || 'No lines match filter.'}
              </pre>
            ) : (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                This {call.method} request did not include a request body.
              </div>
            )}
          </div>
        )}

        {activeTab === 'headers' && (
          <div className="space-y-6">
            <section>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  Response Headers ({resHeadersEntries.length})
                </h4>
                <CopyButton
                  text={JSON.stringify(call.responseHeaders, null, 2)}
                  label="Copy JSON"
                />
              </div>
              {resHeadersEntries.length > 0 ? (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <tbody className="divide-y divide-slate-200 text-xs font-mono">
                      {resHeadersEntries.map(([k, v]) => (
                        <tr key={k} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-slate-700 w-56 align-top break-all bg-slate-50/50">
                            {k}
                          </td>
                          <td className="py-2 px-3 text-slate-600 break-all">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No response headers recorded.</p>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  Request Headers ({reqHeadersEntries.length})
                </h4>
                <CopyButton
                  text={JSON.stringify(call.requestHeaders, null, 2)}
                  label="Copy JSON"
                />
              </div>
              {reqHeadersEntries.length > 0 ? (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <tbody className="divide-y divide-slate-200 text-xs font-mono">
                      {reqHeadersEntries.map(([k, v]) => (
                        <tr key={k} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-slate-700 w-56 align-top break-all bg-slate-50/50">
                            {k}
                          </td>
                          <td className="py-2 px-3 text-slate-600 break-all">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No request headers recorded.</p>
              )}
            </section>
          </div>
        )}

        {activeTab === 'params' && (
          <div>
            {call.queryParams.length > 0 ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                      <th className="py-2 px-3 w-56">Parameter</th>
                      <th className="py-2 px-3">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs font-mono">
                    {call.queryParams.map((q, idx) => (
                      <tr key={`${q.key}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-medium text-slate-700 break-all">{q.key}</td>
                        <td className="py-2 px-3 text-slate-600 break-all">{q.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                No URL query parameters in this request.
              </div>
            )}
          </div>
        )}

        {activeTab === 'code' && (
          <div className="h-full flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'playwright', label: 'Playwright API' },
                    { id: 'curl', label: 'cURL' },
                    { id: 'pytest', label: 'Pytest (requests)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCodeFlavor(item.id)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      codeFlavor === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <CopyButton text={codeSnippet} label="Copy Snippet" />
            </div>

            <pre className="flex-1 max-h-[340px] overflow-auto p-3.5 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
              {codeSnippet}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
