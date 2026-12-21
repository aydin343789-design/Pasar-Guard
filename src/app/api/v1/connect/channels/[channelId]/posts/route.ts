import { listLocalPosts } from '@/server/connectStore';
import { jsonResponse, optionsResponse, requestOrigin } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ channelId: string }> }) {
  const { channelId: rawId } = await context.params;
  const channelId = decodeURIComponent(rawId || '');
  if (!/^tg_[a-z0-9][a-z0-9_-]{3,63}$/i.test(channelId)) {
    return jsonResponse({ ok: false, error: 'bad_channel' }, 400);
  }
  const url = new URL(request.url);
  const before = Number(url.searchParams.get('before') || 0) || undefined;
  const limit = Number(url.searchParams.get('limit') || 30) || 30;
  try {
    const result = await listLocalPosts(channelId, before, limit, requestOrigin(request));
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    return jsonResponse({ ok: false, message: String((err as Error)?.message || err) }, 500);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
