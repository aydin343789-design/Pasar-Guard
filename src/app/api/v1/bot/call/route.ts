import { BOT_BASE, METHOD_RE, passThrough, TOKEN_RE, upstreamFailed } from '@/server/botRelay';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { platform?: string; token?: string; method?: string; params?: Record<string, unknown> } | null;
  const base = BOT_BASE[String(body?.platform)];
  if (!body || !base || !TOKEN_RE.test(String(body.token)) || !METHOD_RE.test(String(body.method))) {
    return jsonResponse({ ok: false, error: 'bad_request' }, 400);
  }
  try {
    return await passThrough(await fetch(`${base}${body.token}/${body.method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body.params || {}),
      signal: AbortSignal.timeout(14_000),
    }));
  } catch {
    return upstreamFailed();
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
