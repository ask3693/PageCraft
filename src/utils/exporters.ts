import type { CapturedApiCall, CapturedPage } from '../types/capture';
import { tryPrettyJson } from './formatters';

const NOISE_URL_PATTERNS = [
  /google-analytics\.com/i,
  /analytics\.google\.com/i,
  /googletagmanager\.com/i,
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /fundingchoicesmessages\.google\.com/i,
  /adtrafficquality\.google/i,
  /googleadservices\.com/i,
  /admaster\.cc/i,
  /mediago\.io/i,
  /posthog\.com/i,
  /backtrace\.io/i,
  /connect\.facebook\.net/i,
  /facebook\.com\/tr/i,
  /hotjar\.(com|io)/i,
  /clarity\.ms/i,
  /segment\.(io|com)/i,
  /mixpanel\.com/i,
  /sentry\.io/i,
  /[?&]sentry_key=/i,
  /amplitude\.com/i,
  /fullstory\.com/i,
  /newrelic\.com/i,
  /nr-data\.net/i,
  /datadoghq\.(com|eu)/i,
  /intercom\.io/i,
  /hubspot\.com/i,
  /hs-analytics\.net/i,
  /cdn-cgi\/(rum|challenge-platform|bm)/i,
  /socket\.io\/\?.*transport=polling/i,
  /optimizely\.com/i,
  /tiktok\.com\/i18n\/pixel/i,
  /ads-twitter\.com/i,
];

export function isNoiseUrl(url: string): boolean {
  return NOISE_URL_PATTERNS.some((pattern) => pattern.test(url));
}

const SKIPPED_EXPORT_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'accept-encoding',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'user-agent',
]);

export function filterExportableHeaders(
  headers: Record<string, string>,
  includeBrowserHeaders = false,
): Array<[string, string]> {
  return Object.entries(headers).filter(([key]) => {
    const lower = key.toLowerCase();
    if (lower.startsWith(':')) return false;
    if (!includeBrowserHeaders && SKIPPED_EXPORT_HEADERS.has(lower)) return false;
    return true;
  });
}

function escapeSingleQuotes(val: string): string {
  return val.replace(/'/g, `'\\''`);
}

export function generateCurlCommand(call: CapturedApiCall): string {
  const parts: string[] = [`curl -X ${call.method} '${escapeSingleQuotes(call.url)}'`];
  const headers = filterExportableHeaders(call.requestHeaders, false);
  for (const [key, value] of headers) {
    parts.push(`  -H '${escapeSingleQuotes(key)}: ${escapeSingleQuotes(value)}'`);
  }
  if (call.requestBody) {
    parts.push(`  --data-raw '${escapeSingleQuotes(call.requestBody)}'`);
  }
  return parts.join(' \\\n');
}

function sanitizeIdentifier(raw: string): string {
  return raw.replace(/['"`\\]/g, '').slice(0, 80);
}

export function generatePlaywrightCallBlock(call: CapturedApiCall): string {
  const methodLower = call.method.toLowerCase();
  const supported = ['get', 'post', 'put', 'patch', 'delete', 'head'].includes(methodLower);
  const fnName = supported ? methodLower : 'fetch';
  const headers = filterExportableHeaders(call.requestHeaders, false);
  const headerObj = Object.fromEntries(headers);
  const reqJson = tryPrettyJson(call.requestBody);

  const optionLines: string[] = [];
  if (!supported) {
    optionLines.push(`    method: '${call.method}',`);
  }
  if (Object.keys(headerObj).length > 0) {
    optionLines.push(`    headers: ${JSON.stringify(headerObj, null, 6).replace(/\n/g, '\n    ')},`);
  }
  if (call.requestBody) {
    if (reqJson.isJson) {
      optionLines.push(`    data: ${reqJson.formatted.replace(/\n/g, '\n    ')},`);
    } else {
      optionLines.push(`    data: ${JSON.stringify(call.requestBody)},`);
    }
  }

  const optionsArg =
    optionLines.length > 0 ? `, {\n${optionLines.join('\n')}\n  }` : '';

  const expectedStatus = call.status ?? 200;
  const assertions: string[] = [`  expect(response.status()).toBe(${expectedStatus});`];

  if (call.isJsonResponse && call.responseBody) {
    try {
      const parsed = JSON.parse(call.responseBody) as unknown;
      assertions.push(`  const body = await response.json();`);
      if (Array.isArray(parsed)) {
        assertions.push(`  expect(Array.isArray(body)).toBe(true);`);
      } else if (parsed && typeof parsed === 'object') {
        const keys = Object.keys(parsed as Record<string, unknown>).slice(0, 4);
        for (const k of keys) {
          assertions.push(`  expect(body).toHaveProperty(${JSON.stringify(k)});`);
        }
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  const title = sanitizeIdentifier(
    call.graphqlOperationName
      ? `${call.method} ${call.pathname} (${call.graphqlOperationName})`
      : `${call.method} ${call.pathname}`,
  );

  return [
    `test('${title}', async ({ request }) => {`,
    `  const response = await request.${fnName}('${call.url}'${optionsArg});`,
    ...assertions,
    `});`,
  ].join('\n');
}

export function generatePlaywrightPageSpec(page: CapturedPage): string {
  const tests = page.apiCalls.map((call) => generatePlaywrightCallBlock(call)).join('\n\n');
  return [
    `import { test, expect } from '@playwright/test';`,
    ``,
    `test.describe('${sanitizeIdentifier(page.name)} (${sanitizeIdentifier(page.pathname)})', () => {`,
    tests
      ? tests
          .split('\n')
          .map((line) => (line ? `  ${line}` : ''))
          .join('\n')
      : `  // No API calls captured for this page`,
    `});`,
    ``,
  ].join('\n');
}

export function generatePlaywrightSuiteSpec(pages: CapturedPage[]): string {
  const blocks = pages
    .map((page) => {
      const tests = page.apiCalls.map((call) => generatePlaywrightCallBlock(call)).join('\n\n');
      return [
        `test.describe('${sanitizeIdentifier(page.name)} — ${sanitizeIdentifier(page.pathname)}', () => {`,
        tests
          ? tests
              .split('\n')
              .map((line) => (line ? `  ${line}` : ''))
              .join('\n')
          : `  // No API calls captured for this page`,
        `});`,
      ].join('\n');
    })
    .join('\n\n');

  return [
    `import { test, expect } from '@playwright/test';`,
    ``,
    blocks,
    ``,
  ].join('\n');
}

export function generatePytestSnippet(call: CapturedApiCall): string {
  const headers = Object.fromEntries(filterExportableHeaders(call.requestHeaders, false));
  const reqJson = tryPrettyJson(call.requestBody);
  const expectedStatus = call.status ?? 200;

  const lines = [
    `import requests`,
    ``,
    `def test_${call.method.toLowerCase()}_${call.pathname.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'root'}():`,
    `    url = ${JSON.stringify(call.url)}`,
    `    headers = ${JSON.stringify(headers, null, 4).replace(/\n/g, '\n    ')}`,
  ];

  if (call.requestBody) {
    if (reqJson.isJson) {
      lines.push(`    payload = ${reqJson.formatted.replace(/\n/g, '\n    ').replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')}`);
      lines.push(`    response = requests.request(${JSON.stringify(call.method)}, url, headers=headers, json=payload, timeout=15)`);
    } else {
      lines.push(`    data = ${JSON.stringify(call.requestBody)}`);
      lines.push(`    response = requests.request(${JSON.stringify(call.method)}, url, headers=headers, data=data, timeout=15)`);
    }
  } else {
    lines.push(`    response = requests.request(${JSON.stringify(call.method)}, url, headers=headers, timeout=15)`);
  }

  lines.push(`    assert response.status_code == ${expectedStatus}`);
  if (call.isJsonResponse) {
    lines.push(`    body = response.json()`);
    lines.push(`    assert body is not None`);
  }
  return lines.join('\n');
}

export function generatePostmanCollection(suiteName: string, pages: CapturedPage[]): Record<string, unknown> {
  return {
    info: {
      name: suiteName || 'NetCraft Captured API Suite',
      description: `Exported from NetCraft (${pages.length} captured pages)`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: pages.map((page) => ({
      name: `${page.name} (${page.pathname})`,
      description: `Captured URL: ${page.url}`,
      item: page.apiCalls.map((call) => {
        let parsedUrl: URL | null = null;
        try {
          parsedUrl = new URL(call.url);
        } catch {
          parsedUrl = null;
        }

        const headers = filterExportableHeaders(call.requestHeaders, true).map(([key, value]) => ({
          key,
          value,
        }));

        const reqObj: Record<string, unknown> = {
          method: call.method,
          header: headers,
          url: parsedUrl
            ? {
                raw: call.url,
                protocol: parsedUrl.protocol.replace(':', ''),
                host: parsedUrl.hostname.split('.'),
                port: parsedUrl.port || undefined,
                path: parsedUrl.pathname.split('/').filter(Boolean),
                query: call.queryParams.map((q) => ({ key: q.key, value: q.value })),
              }
            : call.url,
        };

        if (call.requestBody) {
          reqObj.body = {
            mode: 'raw',
            raw: call.requestBody,
            options: call.requestContentType.toLowerCase().includes('json')
              ? { raw: { language: 'json' } }
              : undefined,
          };
        }

        return {
          name: call.graphqlOperationName
            ? `${call.method} ${call.pathname} (${call.graphqlOperationName})`
            : `${call.method} ${call.pathname}`,
          request: reqObj,
          response:
            call.status !== null
              ? [
                  {
                    name: `${call.status} ${call.statusText}`.trim(),
                    originalRequest: reqObj,
                    status: call.statusText || String(call.status),
                    code: call.status,
                    header: Object.entries(call.responseHeaders).map(([key, value]) => ({
                      key,
                      value,
                    })),
                    body: call.responseBody ?? '',
                  },
                ]
              : [],
        };
      }),
    })),
  };
}

export function generateHarArchive(pages: CapturedPage[]): Record<string, unknown> {
  const harPages = pages.map((p) => ({
    startedDateTime: p.capturedAt,
    id: p.id,
    title: `${p.name} — ${p.url}`,
    pageTimings: {
      onLoad: p.loadTimeMs ?? -1,
    },
  }));

  const entries = pages.flatMap((page) =>
    page.apiCalls.map((call) => ({
      pageref: page.id,
      startedDateTime: call.timestamp,
      time: call.durationMs ?? 0,
      request: {
        method: call.method,
        url: call.url,
        httpVersion: 'HTTP/1.1',
        headers: Object.entries(call.requestHeaders).map(([name, value]) => ({ name, value })),
        queryString: call.queryParams.map((q) => ({ name: q.key, value: q.value })),
        cookies: [],
        headersSize: -1,
        bodySize: call.requestBody ? call.requestBody.length : 0,
        postData: call.requestBody
          ? {
              mimeType: call.requestContentType || 'application/octet-stream',
              text: call.requestBody,
            }
          : undefined,
      },
      response: {
        status: call.status ?? 0,
        statusText: call.statusText || (call.failed ? call.failureText || 'Failed' : ''),
        httpVersion: 'HTTP/1.1',
        headers: Object.entries(call.responseHeaders).map(([name, value]) => ({ name, value })),
        cookies: [],
        content: {
          size: call.responseSizeBytes,
          mimeType: call.responseContentType || 'application/octet-stream',
          text: call.responseBody ?? '',
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: call.responseSizeBytes,
      },
      cache: {},
      timings: {
        send: 0,
        wait: call.durationMs ?? 0,
        receive: 0,
      },
    })),
  );

  return {
    log: {
      version: '1.2',
      creator: {
        name: 'NetCraft',
        version: '1.0',
      },
      pages: harPages,
      entries,
    },
  };
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
