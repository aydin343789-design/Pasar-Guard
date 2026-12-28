import { claimUsername } from '@/server/usernameRegistry';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const result = await claimUsername(body);
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    const err = error as Error & { code?: string };
    const taken = err.code === 'USERNAME_TAKEN' || err.message.includes('قبلاً');
    return jsonResponse({ ok: false, code: taken ? 'USERNAME_TAKEN' : 'INVALID_CLAIM', error: err.message || 'ثبت شناسه انجام نشد.' }, taken ? 409 : 400);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
