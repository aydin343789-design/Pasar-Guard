import { BOT_BASE, passThrough, TOKEN_RE, upstreamFailed } from '@/server/botRelay';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

const FIELDS: Record<string, string> = { sendPhoto: 'photo', sendVideo: 'video', sendDocument: 'document', sendVoice: 'voice', sendAudio: 'audio' };

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const platform = String(form?.get('platform') || '');
  const token = String(form?.get('token') || '');
  const method = String(form?.get('method') || '');
  const file = form?.get('file');
  const chatId = String(form?.get('chat_id') || '');
  if (!form || (platform !== 'telegram' && platform !== 'bale') || !TOKEN_RE.test(token) || !FIELDS[method] || !(file instanceof File) || !chatId || file.size > 45 * 1024 * 1024) {
    return jsonResponse({ ok: false, error: 'bad_request' }, 400);
  }
  const upstream = new FormData();
  upstream.append('chat_id', chatId);
  const caption = String(form.get('caption') || '');
  if (caption) upstream.append('caption', caption.slice(0, 1000));
  upstream.append(FIELDS[method], file, file.name);
  try {
    return await passThrough(await fetch(`${BOT_BASE[platform]}${token}/${method}`, { method: 'POST', body: upstream, signal: AbortSignal.timeout(90_000) }));
  } catch {
    return upstreamFailed();
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
