import { extractBearerToken, fetchInstagramConversations } from '@/server/instagramBridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = extractBearerToken(request.headers.get('authorization') || undefined);
  if (!token) return Response.json({ ok: false, error: 'missing_token', message: 'توکن معتبر ارسال نشده است.' }, { status: 401 });
  const result = await fetchInstagramConversations(token, 15);
  if (!result.ok) return Response.json(result, { status: result.status });
  return Response.json({ ok: true, conversations: Array.isArray(result.data.data) ? result.data.data : [] }, { headers: { 'Cache-Control': 'no-store' } });
}