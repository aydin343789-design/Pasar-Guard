import { probeTelegramPublicRoutes } from '@/server/telegramPublic';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const username = url.searchParams.get('username') || 'telegram';
  const routes = await probeTelegramPublicRoutes(username);
  const safeChannel = username.trim().replace(/^@/, '').toLowerCase() || 'telegram';
  return jsonResponse({ ok: true, channel: safeChannel, routes });
}

export async function OPTIONS() {
  return optionsResponse();
}
