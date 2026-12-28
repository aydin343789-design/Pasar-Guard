import { fetchInstagramRssFeed } from '@/server/instagramBridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get('url')?.trim() || '';
  if (!url || url.length > 1024) return Response.json({ ok: false, error: 'missing_url', message: 'آدرس فید RSS یا JSON وارد نشده است.' }, { status: 400 });
  const result = await fetchInstagramRssFeed(url);
  if (!result.ok) return Response.json(result, { status: result.status });
  return Response.json({ ok: true, feedTitle: result.feedTitle, items: result.items }, { headers: { 'Cache-Control': 'private, max-age=120' } });
}