import { TOKEN_RE, upstreamFailed } from '@/server/botRelay';
import { CORS_HEADERS, jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

const FILE_BASE: Record<string, string> = { telegram: 'https://api.telegram.org/file/bot', bale: 'https://tapi.bale.ai/file/bot' };

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { platform?: string; token?: string; file_path?: string } | null;
  const base = FILE_BASE[String(body?.platform)];
  const path = String(body?.file_path || '');
  if (!base || !TOKEN_RE.test(String(body?.token)) || !/^[A-Za-z0-9_\-./]{1,300}$/.test(path) || path.includes('..')) {
    return jsonResponse({ ok: false, error: 'bad_request' }, 400);
  }
  try {
    const upstream = await fetch(`${base}${body!.token}/${path}`, { signal: AbortSignal.timeout(45_000) });
    if (!upstream.ok) return new Response(null, { status: upstream.status, headers: CORS_HEADERS });
    return new Response(upstream.body, { headers: { ...CORS_HEADERS, 'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream' } });
  } catch {
    return upstreamFailed();
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
