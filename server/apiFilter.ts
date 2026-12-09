const UNNECESSARY_HOST_PATTERNS: RegExp[] = [
  // Google Ads, DoubleClick, Consent & Ad Traffic Quality
  /(^|\.)doubleclick\.net$/i,
  /(^|\.)googlesyndication\.com$/i,
  /(^|\.)googleadservices\.com$/i,
  /(^|\.)adtrafficquality\.google$/i,
  /(^|\.)fundingchoicesmessages\.google\.com$/i,
  /^adservice\.google\./i,
  /(^|\.)googletagmanager\.com$/i,
  /(^|\.)google-analytics\.com$/i,
  /(^|\.)analytics\.google\.com$/i,

  // Ad-Tech & Programmatic Bidding
  /(^|\.)admaster\.cc$/i,
  /(^|\.)mediago\.io$/i,
  /(^|\.)adnxs\.com$/i,
  /(^|\.)rubiconproject\.com$/i,
  /(^|\.)pubmatic\.com$/i,
  /(^|\.)openx\.net$/i,
  /(^|\.)criteo\.(com|net)$/i,
  /(^|\.)casalemedia\.com$/i,
  /(^|\.)taboola\.com$/i,
  /(^|\.)outbrain\.com$/i,
  /(^|\.)33across\.com$/i,
  /(^|\.)indexww\.com$/i,
  /(^|\.)lijit\.com$/i,
  /(^|\.)adsrvr\.org$/i,
  /(^|\.)demdex\.net$/i,
  /(^|\.)omtrdc\.net$/i,
  /(^|\.)moatads\.com$/i,
  /(^|\.)quantserve\.com$/i,
  /(^|\.)scorecardresearch\.com$/i,
  /(^|\.)amazon-adsystem\.com$/i,
  /(^|\.)bidswitch\.net$/i,
  /(^|\.)smartadserver\.com$/i,
  /(^|\.)sharethrough\.com$/i,
  /(^|\.)teads\.tv$/i,
  /(^|\.)triplelift\.com$/i,
  /(^|\.)yieldmo\.com$/i,
  /(^|\.)zemanta\.com$/i,
  /(^|\.)revcontent\.com$/i,

  // Cookie Consent / CMP Platforms
  /(^|\.)cookielaw\.org$/i,
  /(^|\.)onetrust\.com$/i,
  /(^|\.)cookiebot\.com$/i,
  /(^|\.)trustarc\.com$/i,
  /(^|\.)consentmanager\.net$/i,
  /(^|\.)didomi\.io$/i,
  /(^|\.)usercentrics\.eu$/i,
  /(^|\.)quantcast\.com$/i,
  /(^|\.)sourcepoint\.com$/i,

  // Product Analytics, Session Replay, Error Tracking & RUM
  /(^|\.)posthog\.com$/i,
  /(^|\.)backtrace\.io$/i,
  /(^|\.)sentry\.io$/i,
  /(^|\.)clarity\.ms$/i,
  /(^|\.)hotjar\.(com|io)$/i,
  /(^|\.)fullstory\.com$/i,
  /(^|\.)logrocket\.(com|io)$/i,
  /(^|\.)lr-ingest\.io$/i,
  /(^|\.)heap\.io$/i,
  /(^|\.)heapanalytics\.com$/i,
  /(^|\.)pendo\.io$/i,
  /(^|\.)mixpanel\.com$/i,
  /(^|\.)amplitude\.com$/i,
  /(^|\.)segment\.(io|com)$/i,
  /(^|\.)plausible\.io$/i,
  /(^|\.)usefathom\.com$/i,
  /(^|\.)stats\.wp\.com$/i,
  /(^|\.)pixel\.wp\.com$/i,
  /(^|\.)datadoghq\.com$/i,
  /(^|\.)datadoghq\.eu$/i,
  /(^|\.)newrelic\.com$/i,
  /(^|\.)nr-data\.net$/i,
  /(^|\.)bugsnag\.com$/i,
  /(^|\.)rollbar\.com$/i,
  /(^|\.)raygun\.com$/i,
  /(^|\.)dynatrace\.com$/i,
  /(^|\.)appdynamics\.com$/i,
  /(^|\.)instana\.io$/i,
  /(^|\.)honeycomb\.io$/i,
  /(^|\.)speedcurve\.com$/i,

  // Social Pixels, Chat Widgets & Feature Flags
  /(^|\.)connect\.facebook\.net$/i,
  /(^|\.)ads-twitter\.com$/i,
  /(^|\.)analytics\.twitter\.com$/i,
  /(^|\.)ads\.linkedin\.com$/i,
  /(^|\.)snap\.licdn\.com$/i,
  /(^|\.)bat\.bing\.com$/i,
  /(^|\.)analytics\.tiktok\.com$/i,
  /(^|\.)ct\.pinterest\.com$/i,
  /(^|\.)intercom\.io$/i,
  /(^|\.)intercomcdn\.com$/i,
  /(^|\.)hubspot\.com$/i,
  /(^|\.)hs-analytics\.net$/i,
  /(^|\.)hsforms\.com$/i,
  /(^|\.)hs-scripts\.com$/i,
  /(^|\.)drift\.com$/i,
  /(^|\.)crisp\.chat$/i,
  /(^|\.)tawk\.to$/i,
  /(^|\.)zendesk\.com$/i,
  /(^|\.)zdassets\.com$/i,
  /(^|\.)freshchat\.com$/i,
  /(^|\.)launchdarkly\.com$/i,
  /(^|\.)optimizely\.com$/i,
  /(^|\.)statsigapi\.net$/i,
  /(^|\.)split\.io$/i,
  /(^|\.)growthbook\.io$/i,
  /(^|\.)algolia\.io$/i,
];

const UNNECESSARY_URL_PATTERNS: RegExp[] = [
  /\/cdn-cgi\/(rum|challenge-platform|bm|trace)(\/|\?|$)/i,
  /\/socket\.io\/\?.*transport=polling/i,
  /\/(gen_204|generate_204)(\?|$)/i,
  /\/pagead\/(gen_204|ping|adview)/i,
  /facebook\.com\/tr(\/|\?|$)/i,
  /tiktok\.com\/i18n\/pixel/i,
  /[?&]sentry_key=/i,
  /[?&]sentry_version=/i,
  /\/api\/\d+\/envelope\//i,
  /algolia\.net\/1\/events/i,
];

const STATIC_ASSET_EXT_PATTERN =
  /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|cjs|woff2?|ttf|eot|otf|map|mp4|webm|mp3|wav|ogg|wasm)$/i;

const TELEMETRY_BEACON_PATH_PATTERN =
  /\/(collect|beacon|telemetry|metrics|analytics|rum|ping|track|logging|log_event|events)(\/|\?|$)/i;

const NON_API_RESPONSE_MIME_PREFIXES = [
  'image/',
  'font/',
  'audio/',
  'video/',
  'text/css',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/wasm',
];

export function isPrefetchRequest(headers: Record<string, string>): boolean {
  for (const [k, v] of Object.entries(headers)) {
    const key = k.toLowerCase();
    const val = v.toLowerCase();
    if (key === 'purpose' && val.includes('prefetch')) return true;
    if (key === 'sec-purpose' && val.includes('prefetch')) return true;
    if (key === 'next-router-prefetch' && val === '1') return true;
    if (key === 'x-middleware-prefetch' && val === '1') return true;
  }
  return false;
}

export function isUnnecessaryRequest(
  rawUrl: string,
  requestHeaders: Record<string, string>,
  isThirdPartyFrame: boolean,
): boolean {
  if (isThirdPartyFrame) return true;
  if (isPrefetchRequest(requestHeaders)) return true;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  if (UNNECESSARY_HOST_PATTERNS.some((p) => p.test(host))) {
    return true;
  }

  if (UNNECESSARY_URL_PATTERNS.some((p) => p.test(rawUrl))) {
    return true;
  }

  if (STATIC_ASSET_EXT_PATTERN.test(parsed.pathname)) {
    return true;
  }

  return false;
}

export function isUnnecessaryResponse(
  rawUrl: string,
  status: number,
  responseContentType: string,
  responseBodyLength: number,
): boolean {
  const ct = responseContentType.toLowerCase().split(';')[0].trim();
  if (ct && NON_API_RESPONSE_MIME_PREFIXES.some((prefix) => ct.startsWith(prefix))) {
    return true;
  }

  if (status === 204 && responseBodyLength === 0) {
    try {
      const parsed = new URL(rawUrl);
      if (TELEMETRY_BEACON_PATH_PATTERN.test(parsed.pathname)) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}
