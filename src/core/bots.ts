import type { AppSettings } from './types';

export type BotPlatform = 'telegram' | 'bale' | 'rubika';

export interface BotSendResult {
  ok: boolean;
  status?: string;
  error?: string;
}

function cleanBase(url: string) {
  return url.trim().replace(/\/+$/, '');
}

export async function sendBotMessage(settings: Pick<AppSettings, 'bridgeUrl' | 'botPlatform' | 'botToken' | 'botChatId'>, text: string): Promise<BotSendResult> {
  const bridge = cleanBase(settings.bridgeUrl || '');
  const token = settings.botToken?.trim() || '';
  const chatId = settings.botChatId?.trim() || '';
  const platform = settings.botPlatform || 'telegram';
  if (!bridge || !token || !chatId || !text.trim()) return { ok: false, error: 'اطلاعات bridge، token، chat ID و متن لازم است.' };
  if (!['telegram', 'bale', 'rubika'].includes(platform)) return { ok: false, error: 'سکوی ربات پشتیبانی نمی‌شود.' };
  try {
    const response = await fetch(`${bridge}/api/v1/send-manual`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, token, chat_id: chatId, text: text.trim().slice(0, 4000) }),
    });
    const data = await response.json().catch(() => ({})) as BotSendResult;
    return response.ok && data.ok ? data : { ok: false, error: data.error || data.status || `HTTP ${response.status}` };
  } catch {
    return { ok: false, error: 'اتصال به bridge برقرار نشد.' };
  }
}
