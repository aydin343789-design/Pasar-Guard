import { channelSubscriberCount, updateChannelSubscription } from '@/server/usernameRegistry';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

function validChannelId(value: string) {
  return /^[A-Za-z0-9_-]{3,64}$/.test(value);
}

export async function GET(_request: Request, context: { params: Promise<{ channelId: string }> }) {
  const channelId = decodeURIComponent((await context.params).channelId || '');
  if (!validChannelId(channelId)) return jsonResponse({ ok: false, error: 'شناسه کانال نامعتبر است.' }, 400);
  try {
    return jsonResponse({ ok: true, count: await channelSubscriberCount(channelId) });
  } catch {
    return jsonResponse({ ok: false, error: 'شمارش مشترکان انجام نشد.' }, 503);
  }
}

export async function POST(request: Request, context: { params: Promise<{ channelId: string }> }) {
  const channelId = decodeURIComponent((await context.params).channelId || '');
  if (!validChannelId(channelId)) return jsonResponse({ ok: false, error: 'شناسه کانال نامعتبر است.' }, 400);
  try {
    const body = await request.json().catch(() => null);
    if (!body || body.channelId !== channelId) return jsonResponse({ ok: false, error: 'بدنهٔ اشتراک با کانال یکسان نیست.' }, 400);
    const result = await updateChannelSubscription(body);
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return jsonResponse({ ok: false, error: String((error as Error)?.message || error) }, 400);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
