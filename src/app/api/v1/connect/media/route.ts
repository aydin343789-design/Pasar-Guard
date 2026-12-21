import { CORS_HEADERS, jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

function isAllowedMedia(target: string): boolean {
  // Only Telegram's public CDN & userpic hosts; direct HTTPS without any VPN proxy.
  return /^https:\/\/(?:cdn\d*\.telesco\.pe|t\.me\/i\/userpic)\//i.test(target);
}

async function proxyMedia(request: Request, includeBody: boolean) {
  const url = new URL(request.url);
  const target = String(url.searchParams.get('url') || '');
  if (!isAllowedMedia(target)) {
    return jsonResponse({ error: 'media_origin_not_allowed' }, 403);
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
  };
  const range = request.headers.get('range');
  if (range) upstreamHeaders.Range = range;

  try {
    const upstream = await fetch(target, {
      method: includeBody ? 'GET' : 'HEAD',
      headers: upstreamHeaders,
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok && upstream.status !== 206) {
      return new Response(null, { status: upstream.status, headers: CORS_HEADERS });
    }
    const headers = new Headers(CORS_HEADERS);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag']) {
      const value = upstream.headers.get(h);
      if (value) headers.set(h, value);
    }
    if (!headers.get('content-type')) headers.set('Content-Type', 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=86400');
    return new Response(includeBody ? upstream.body : null, { status: upstream.status, headers });
  } catch {
    return new Response(null, { status: 502, headers: CORS_HEADERS });
  }
}

export async function GET(request: Request) {
  return proxyMedia(request, true);
}

export async function HEAD(request: Request) {
  return proxyMedia(request, false);
}

export async function OPTIONS() {
  return optionsResponse();
}
