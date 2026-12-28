import { CORS_HEADERS, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ username: string }> }) {
  const { username: raw } = await context.params;
  // Links and cached channel records can carry @name or the tg_ prefix.
  const username = String(raw || '').trim().replace(/^@/, '').replace(/^tg_/i, '');
  if (!/^[A-Za-z0-9_]{4,64}$/.test(username)) {
    return new Response(null, { status: 400, headers: CORS_HEADERS });
  }

  const candidates = [
    `https://t.me/i/userpic/320/${encodeURIComponent(username)}.jpg`,
    `https://t.me/i/userpic/320/${encodeURIComponent(username)}`,
  ];

  for (const target of candidates) {
    try {
      const res = await fetch(target, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        redirect: 'follow',
        cache: 'no-store',
        signal: AbortSignal.timeout(9000),
      });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) continue;
      return new Response(res.body, {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' },
      });
    } catch {
      // Try next public non-VPN candidate
    }
  }
  return new Response(null, { status: 404, headers: CORS_HEADERS });
}

export async function OPTIONS() {
  return optionsResponse();
}
