import type { CapturedApiCall } from '../types/capture';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatTimestampTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function tryPrettyJson(raw: string | null): { formatted: string; isJson: boolean } {
  if (!raw) return { formatted: '', isJson: false };
  const trimmed = raw.trim();
  if (!trimmed) return { formatted: '', isJson: false };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return { formatted: JSON.stringify(parsed, null, 2), isJson: true };
    } catch {
      return { formatted: raw, isJson: false };
    }
  }
  return { formatted: raw, isJson: false };
}

export function getMethodColor(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'text-blue-700 bg-blue-50 border-blue-200';
    case 'POST':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'PUT':
    case 'PATCH':
      return 'text-amber-700 bg-amber-50 border-amber-200';
    case 'DELETE':
      return 'text-red-700 bg-red-50 border-red-200';
    default:
      return 'text-slate-700 bg-slate-100 border-slate-200';
  }
}

export function getStatusDisplay(call: CapturedApiCall): {
  label: string;
  textClass: string;
} {
  if (call.failed) {
    return {
      label: call.failureText ? `Failed (${call.failureText})` : 'Failed',
      textClass: 'text-red-700',
    };
  }
  if (call.status === null) {
    return {
      label: 'Pending',
      textClass: 'text-slate-500',
    };
  }
  const code = call.status;
  const text = call.statusText ? `${code} ${call.statusText}` : `${code}`;
  if (code >= 200 && code < 300) {
    return { label: text, textClass: 'text-emerald-700' };
  }
  if (code >= 300 && code < 400) {
    return { label: text, textClass: 'text-amber-700' };
  }
  return { label: text, textClass: 'text-red-700' };
}

export function summarizeContentType(ct: string): string {
  if (!ct) return '—';
  const main = ct.split(';')[0].trim().toLowerCase();
  if (main.includes('json')) return 'JSON';
  if (main.includes('html')) return 'HTML';
  if (main.includes('xml')) return 'XML';
  if (main.includes('x-www-form-urlencoded')) return 'Form';
  if (main.includes('multipart/form-data')) return 'Multipart';
  if (main.includes('text/plain')) return 'Text';
  return main.replace(/^application\//, '');
}
