import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  return jsonResponse({
    ok: true,
    status: {
      enabled: true,
      source: 'telegram-public-fallback',
      message: 'دریافت مستقیم از صفحات عمومی تلگرام و آینهٔ Google Translate — بدون فیلترشکن',
    },
  });
}

export async function OPTIONS() {
  return optionsResponse();
}
