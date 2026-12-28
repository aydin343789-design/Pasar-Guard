import { checkUsername } from '@/server/usernameRegistry';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const result = await checkUsername(url.searchParams.get('u') || '', url.searchParams.get('pk') || undefined);
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return jsonResponse({ ok: false, error: String((error as Error)?.message || error) }, 400);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
