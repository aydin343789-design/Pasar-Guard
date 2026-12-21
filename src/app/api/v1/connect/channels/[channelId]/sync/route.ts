import { syncLocalChannel } from '@/server/connectStore';
import { jsonResponse, optionsResponse, requestOrigin } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ channelId: string }> }) {
  const { channelId: rawId } = await context.params;
  const channelId = decodeURIComponent(rawId || '');
  if (!/^tg_[a-z0-9][a-z0-9_-]{3,63}$/i.test(channelId)) {
    return jsonResponse({ ok: false, error: 'bad_channel' }, 400);
  }
  const username = channelId.replace(/^tg_/i, '');
  try {
    const { data, imported } = await syncLocalChannel(username);
    return jsonResponse({
      ok: true,
      imported,
      route: data.route,
      title: data.title,
      subscribers: data.subscribers,
      avatarUrl: data.avatarUrl || `${requestOrigin(request)}/api/v1/connect/avatar/${encodeURIComponent(username)}`,
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'connect_sync_failed', message: String((err as Error)?.message || err).slice(0, 200) }, 502);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
