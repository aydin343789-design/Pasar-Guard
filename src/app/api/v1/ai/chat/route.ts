import { jsonResponse, optionsResponse } from '@/server/http';
import { passThrough } from '@/server/botRelay';

export const dynamic = 'force-dynamic';

/**
 * OpenRouter proxy. Uses the caller's key, or OPENROUTER_API_KEY from the server
 * environment. The server key is limited to free models so it can never spend credit.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { model?: string; messages?: unknown[] } | null;
  const clientKey = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  const key = clientKey || process.env.OPENROUTER_API_KEY?.trim();
  if (!key) return jsonResponse({ error: { message: 'کلید OpenRouter تنظیم نشده است. آن را در تنظیمات → ربات‌ها وارد کنید.' } }, 401);
  if (!body || !Array.isArray(body.messages) || body.messages.length > 40) return jsonResponse({ error: { message: 'bad_request' } }, 400);
  let model = String(body.model || 'openrouter/free');
  if (!clientKey && model !== 'openrouter/free' && !model.endsWith(':free')) model = 'openrouter/free';
  try {
    return await passThrough(await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'X-Title': 'Pasargad' },
      body: JSON.stringify({ model, messages: body.messages, max_tokens: 1500 }),
      signal: AbortSignal.timeout(60_000),
    }));
  } catch {
    return jsonResponse({ error: { message: 'سرور به OpenRouter وصل نشد.' } }, 502);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
