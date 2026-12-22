/** Stateless relay for bot APIs (web build). Tokens are forwarded, never stored or logged. */
import { jsonResponse } from './http';

export const BOT_BASE: Record<string, string> = {
  telegram: 'https://api.telegram.org/bot',
  bale: 'https://tapi.bale.ai/bot',
  rubika: 'https://botapi.rubika.ir/v3/',
};
export const TOKEN_RE = /^[A-Za-z0-9:_.-]{8,220}$/;
export const METHOD_RE = /^[A-Za-z]{3,40}$/;

export function upstreamFailed() {
  return jsonResponse({ ok: false, error: 'upstream_failed', diagnostic: 'upstream_unreachable', message: 'سرور رله به API این پیام‌رسان وصل نشد.' }, 502);
}

export async function passThrough(upstream: Response) {
  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('content-type') || 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}
