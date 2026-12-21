import { optionsResponse, jsonResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  return jsonResponse({ ok: true, version: '1.3.0-pasargad-telegram-direct', push: false });
}

export async function OPTIONS() {
  return optionsResponse();
}
