export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'OPTIONS'
  | 'HEAD'
  | string;

export type PageLoadState = 'idle' | 'loading' | 'domcontentloaded' | 'loaded';

export interface QueryParam {
  key: string;
  value: string;
}

export interface CapturedApiCall {
  id: string;
  method: HttpMethod;
  url: string;
  origin: string;
  pathname: string;
  queryParams: QueryParam[];
  resourceType: 'xhr' | 'fetch' | 'document' | string;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  requestContentType: string;
  status: number | null;
  statusText: string;
  responseHeaders: Record<string, string>;
  responseBody: string | null;
  responseContentType: string;
  responseSizeBytes: number;
  isJsonResponse: boolean;
  isGraphQL: boolean;
  graphqlOperationName?: string;
  durationMs: number | null;
  timestamp: string;
  pageUrlAtRequest: string;
  failed: boolean;
  failureText?: string;
}

export interface CapturedPage {
  id: string;
  name: string;
  url: string;
  pathname: string;
  title: string;
  capturedAt: string;
  loadTimeMs: number | null;
  screenshotDataUrl: string | null;
  apiCalls: CapturedApiCall[];
  notes?: string;
}

export interface CaptureSuite {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  pages: CapturedPage[];
}

export interface ViewportPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface BrowserPageState {
  sessionId: string;
  url: string;
  title: string;
  loadState: PageLoadState;
  lastLoadTimeMs: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
  viewport: { width: number; height: number };
}
