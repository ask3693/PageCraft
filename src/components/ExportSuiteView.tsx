import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { CaptureSuite } from '../types/capture';
import {
  downloadTextFile,
  generateHarArchive,
  generatePlaywrightSuiteSpec,
  generatePostmanCollection,
} from '../utils/exporters';

type ExportFormat = 'postman' | 'playwright' | 'har' | 'json';

interface ExportSuiteViewProps {
  suite: CaptureSuite;
  onGoToStudio: () => void;
}

export function ExportSuiteView({ suite, onGoToStudio }: ExportSuiteViewProps) {
  const [format, setFormat] = useState<ExportFormat>('postman');
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    let totalCalls = 0;
    const uniqueEndpoints = new Set<string>();
    const methodCounts: Record<string, number> = {};

    for (const page of suite.pages) {
      for (const call of page.apiCalls) {
        totalCalls++;
        uniqueEndpoints.add(`${call.method} ${call.origin}${call.pathname}`);
        methodCounts[call.method] = (methodCounts[call.method] || 0) + 1;
      }
    }

    return {
      pageCount: suite.pages.length,
      totalCalls,
      uniqueEndpointCount: uniqueEndpoints.size,
      methodCounts,
    };
  }, [suite.pages]);

  const previewData = useMemo(() => {
    if (format === 'playwright') {
      return {
        filename: `${suite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'api-suite'}.spec.ts`,
        mime: 'text/typescript;charset=utf-8',
        content: generatePlaywrightSuiteSpec(suite.pages),
      };
    }
    if (format === 'har') {
      return {
        filename: `${suite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'api-suite'}.har`,
        mime: 'application/json;charset=utf-8',
        content: JSON.stringify(generateHarArchive(suite.pages), null, 2),
      };
    }
    if (format === 'json') {
      return {
        filename: `${suite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'api-suite'}.netcraft.json`,
        mime: 'application/json;charset=utf-8',
        content: JSON.stringify(suite, null, 2),
      };
    }
    return {
      filename: `${suite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'api-suite'}.postman_collection.json`,
      mime: 'application/json;charset=utf-8',
      content: JSON.stringify(generatePostmanCollection(suite.name, suite.pages), null, 2),
    };
  }, [format, suite]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(previewData.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (suite.pages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50 p-8">
        <div className="max-w-md text-center bg-white border border-slate-200 rounded-xl p-8">
          <h2 className="text-lg font-bold text-slate-900">Nothing to export yet</h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Capture at least one page in Capture Studio to generate Postman collections, Playwright
            API test suites, HAR archives, or structured JSON exports.
          </p>
          <button
            type="button"
            onClick={onGoToStudio}
            className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
          >
            Go to Capture Studio
          </button>
        </div>
      </div>
    );
  }

  const formatOptions: Array<{
    id: ExportFormat;
    title: string;
    description: string;
  }> = [
    {
      id: 'postman',
      title: 'Postman Collection v2.1',
      description: 'Folders per captured page with headers, request bodies, and saved example responses.',
    },
    {
      id: 'playwright',
      title: 'Playwright API Spec (.spec.ts)',
      description: 'Executable TypeScript test suite grouped by page with status and JSON assertions.',
    },
    {
      id: 'har',
      title: 'HAR 1.2 Archive (.har)',
      description: 'Standard HTTP Archive compatible with Insomnia, Charles, JMeter, and DevTools.',
    },
    {
      id: 'json',
      title: 'NetCraft Suite JSON',
      description: 'Complete portable snapshot including page metadata and all payloads for re-import.',
    },
  ];

  return (
    <div className="flex-1 overflow-auto bg-slate-50 p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-6 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Export Automation Suite: {suite.name}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Generate ready-to-run API test scripts and collections organized by each captured page.
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadTextFile(previewData.filename, previewData.content, previewData.mime)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Download {previewData.filename}</span>
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Captured Pages</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {stats.pageCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Total API Calls</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalCalls}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">Unique Endpoints</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {stats.uniqueEndpointCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500">HTTP Methods</div>
            <div className="mt-1.5 text-xs font-mono text-slate-700 tabular-nums">
              {Object.entries(stats.methodCounts)
                .map(([m, c]) => `${m} ${c}`)
                .join(' · ') || '—'}
            </div>
          </div>
        </div>

        {/* Format Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {formatOptions.map((opt) => {
            const active = format === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFormat(opt.id)}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-white border-blue-600 ring-1 ring-blue-600'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">{opt.title}</div>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">{opt.description}</p>
              </button>
            );
          })}
        </div>

        {/* Code / Output Preview */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
            <span className="text-xs font-mono font-medium text-slate-700 truncate">
              {previewData.filename}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{copied ? 'Copied' : 'Copy All'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(previewData.filename, previewData.content, previewData.mime)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <pre className="p-4 max-h-[520px] overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
            {previewData.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
