import { extractBearerToken, fetchInstagramProfile } from '@/server/instagramBridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = extractBearerToken(request.headers.get('authorization') || undefined);
  if (!token) return Response.json({ ok: false, error: 'missing_token', message: 'توکن معتبر Instagram Graph API ارسال نشده است.' }, { status: 401 });
  const result = await fetchInstagramProfile(token);
  if (!result.ok) return Response.json(result, { status: result.status });
  return Response.json({ ok: true, profile: result.data }, { headers: { 'Cache-Control': 'no-store' } });
}