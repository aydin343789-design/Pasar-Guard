import { CORS_HEADERS, jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

/** Streams a public channel file (via the TelegramRSS service) as a download; no token, no VPN proxy. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const channel = url.searchParams.get('channel') || '';
  const id = url.searchParams.get('id') || '';
  if (!/^[A-Za-z0-9_]{4,64}$/.test(channel) || !/^\d{1,12}$/.test(id)) {
    return jsonResponse({ ok: false, error: 'bad_request' }, 400);
  }
  try {
    const upstream = await fetch(`https://tg.i-c-a.su/media/${channel}/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(120_000) });
    if (!upstream.ok || !upstream.body) {
      return jsonResponse({ ok: false, error: 'file_unavailable' }, upstream.status === 429 ? 429 : 502);
    }
    const name = (url.searchParams.get('name') || `${channel}-${id}`).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(-150);
    const headers = new Headers(CORS_HEADERS);
    headers.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    headers.set('Content-Disposition', `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(name)}`);
    const length = upstream.headers.get('content-length');
    if (length) headers.set('Content-Length', length);
    return new Response(upstream.body, { headers });
  } catch {
    return jsonResponse({ ok: false, error: 'file_unavailable' }, 502);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
