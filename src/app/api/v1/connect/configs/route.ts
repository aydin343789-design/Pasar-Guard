import { discoverChannelConfigs } from '@/server/connectStore';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const channel = url.searchParams.get('channel') || '';
  try {
    const result = await discoverChannelConfigs(channel);
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'configs_fetch_failed', message: String((err as Error)?.message || err).slice(0, 160) }, 502);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
