import { addLocalChannel, listLocalChannels } from '@/server/connectStore';
import { jsonResponse, optionsResponse, requestOrigin } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const limit = Number(new URL(request.url).searchParams.get('limit') || 50);
    const channels = await listLocalChannels(requestOrigin(request), limit);
    return jsonResponse({ ok: true, channels });
  } catch (err) {
    return jsonResponse({ ok: false, message: String((err as Error)?.message || err) }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { username?: string };
    const channel = await addLocalChannel(String(body.username || ''), requestOrigin(request));
    return jsonResponse({ ok: true, channel });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'add_failed', message: (err as Error)?.message || 'افزودن کانال انجام نشد.' }, 400);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
