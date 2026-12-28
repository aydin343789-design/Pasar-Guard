import { extractBearerToken, sendInstagramDirectMessage } from '@/server/instagramBridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const token = extractBearerToken(request.headers.get('authorization') || undefined);
  if (!token) return Response.json({ ok: false, error: 'missing_token', message: 'توکن معتبر ارسال نشده است.' }, { status: 401 });
  const body = await request.json().catch(() => null) as { recipientId?: string; text?: string } | null;
  const result = await sendInstagramDirectMessage(token, String(body?.recipientId || ''), String(body?.text || ''));
  if (!result.ok) return Response.json(result, { status: result.status });
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}