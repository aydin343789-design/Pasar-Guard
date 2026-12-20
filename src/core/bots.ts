import type { AppSettings } from './types';

export type BotPlatform = 'telegram' | 'bale' | 'rubika';

export interface BotSendResult { ok: boolean; status?: string; error?: string }
export interface BotUpdate {
  id: string;
  chatId?: string;
  text: string;
  timestamp: number;
  senderName?: string;
}
export interface BotUpdatesResult {
  ok: boolean;
  updates: BotUpdate[];
  nextOffset?: number;
  error?: string;
}

export type BotConfig = { token?: string; chatId?: string };
type BotSettings = Pick<AppSettings, 'botPlatform' | 'botToken' | 'botChatId'> & {
  botConfigs?: Partial<Record<BotPlatform, BotConfig>>;
};

/** Each platform has its own bot credentials, with legacy single-bot settings as fallback. */
export function resolveBotConfig(settings: BotSettings, platform: BotPlatform): { token: string; chatId: string } {
  const own = settings.botConfigs?.[platform];
  const legacy = platform === (settings.botPlatform || 'telegram')
    ? { token: settings.botToken, chatId: settings.botChatId }
    : {};
  return {
    token: (own?.token || legacy.token || '').trim(),
    chatId: (own?.chatId || legacy.chatId || '').trim(),
  };
}

const API_ROOT: Record<BotPlatform, string> = {
  telegram: 'https://api.telegram.org',
  bale: 'https://tapi.bale.ai',
  rubika: 'https://botapi.rubika.ir',
};

export const BOT_API_HOST: Record<BotPlatform, string> = {
  telegram: 'api.telegram.org',
  bale: 'tapi.bale.ai',
  rubika: 'botapi.rubika.ir',
};

function endpoint(platform: BotPlatform, token: string, method: string) {
  return platform === 'rubika'
    ? `${API_ROOT.rubika}/v3/${encodeURIComponent(token)}/${method}`
    : `${API_ROOT[platform]}/bot${encodeURIComponent(token)}/${method}`;
}

/** Telegram-compatible APIs use a simple form request (no CORS preflight). */
async function postBot(platform: BotPlatform, token: string, method: string, params: Record<string, string | number>): Promise<any | null> {
  const url = endpoint(platform, token, method);
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) form.set(key, String(value));

  const attempts: RequestInit[] = platform === 'rubika'
    ? [
        { method: 'POST', body: JSON.stringify(params), headers: { 'Content-Type': 'application/json' } },
        { method: 'POST', body: JSON.stringify(params), headers: { 'Content-Type': 'text/plain;charset=UTF-8' } },
        { method: 'POST', body: form.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' } },
      ]
    : [{ method: 'POST', body: form.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' } }];

  for (const init of attempts) {
    try {
      const response = await fetch(url, { ...init, credentials: 'omit', signal: AbortSignal.timeout(9000) });
      const body = await response.json().catch(() => null);
      if (body) return { ...(body as object), __httpOk: response.ok, __httpStatus: response.status };
      if (response.ok) return { ok: true, __httpOk: true, __httpStatus: response.status };
    } catch {
      // Try the next CORS-friendly encoding.
    }
  }
  return null;
}

function mediaNote(message: Record<string, any>): string {
  if (message?.photo) return '📷 عکس دریافت شد';
  if (message?.video) return '🎬 ویدئو دریافت شد';
  if (message?.document) return '📎 فایل دریافت شد';
  if (message?.voice || message?.audio) return '🎙️ پیام صوتی دریافت شد';
  if (message?.sticker) return '💟 استیکر دریافت شد';
  return '';
}

function normalizeTelegramUpdate(update: Record<string, any>, index: number): BotUpdate | null {
  const message = update?.message || update?.edited_message || update?.channel_post;
  if (!message) return null;
  const text = String(message.text || message.caption || mediaNote(message) || '').trim();
  if (!text) return null;
  const id = String(update.update_id ?? `${message.message_id || 'm'}-${index}`);
  const date = Number(message.date) || Math.floor(Date.now() / 1000);
  return {
    id,
    chatId: message.chat?.id !== undefined ? String(message.chat.id) : undefined,
    text,
    timestamp: date * 1000,
    senderName: message.from?.first_name || message.chat?.title || message.sender_chat?.title,
  };
}

function normalizeRubikaUpdate(update: Record<string, any>, index: number): BotUpdate | null {
  const data = update?.data || update?.message || update;
  const text = String(data?.text || data?.caption || update?.text || '').trim();
  if (!text) return null;
  return {
    id: String(update?.id || update?.update_id || data?.message_id || `r-${index}-${data?.date || Date.now()}`),
    chatId: data?.chat_id || data?.chat?.id || update?.chat_id,
    text,
    timestamp: Number(data?.date || update?.date || Date.now()) * (Number(data?.date || update?.date) > 1e12 ? 1 : 1000),
    senderName: data?.sender?.name || data?.from?.name,
  };
}

export async function sendBotMessage(settings: BotSettings, platform: BotPlatform, text: string): Promise<BotSendResult> {
  const { token, chatId } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, error: 'ابتدا توکن ربات را در تنظیمات → ربات‌ها وارد کنید.' };
  if (!chatId) return { ok: false, error: 'ابتدا Chat ID مقصد را وارد کنید.' };
  if (!text.trim()) return { ok: false, error: 'متن پیام خالی است.' };
  if (!['telegram', 'bale', 'rubika'].includes(platform)) return { ok: false, error: 'سکوی ربات پشتیبانی نمی‌شود.' };

  const response = await postBot(platform, token, 'sendMessage', {
    chat_id: chatId,
    text: text.trim().slice(0, 4000),
  });
  if (!response) return { ok: false, error: `ارتباط مستقیم با ${BOT_API_HOST[platform]} برقرار نشد. اتصال اینترنت و توکن را بررسی کنید.` };
  const ok = response.__httpOk !== false && (response.ok === true || response.status === 'OK' || response.result?.message_id !== undefined || response.data?.message_id !== undefined);
  return ok
    ? { ok: true, status: String(response.result?.message_id || response.data?.message_id || 'sent') }
    : { ok: false, error: String(response.description || response.error || response.message || `HTTP ${response.__httpStatus || 'error'}`) };
}

export async function fetchBotUpdates(settings: BotSettings, platform: BotPlatform, offset = 0): Promise<BotUpdatesResult> {
  const { token } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, updates: [], error: 'توکن ربات وارد نشده است.' };

  const response = await postBot(platform, token, 'getUpdates', {
    offset: String(offset),
    limit: '50',
    ...(platform === 'rubika' ? {} : { timeout: '0' }),
  });
  if (!response || response.__httpOk === false || response.ok === false) {
    return { ok: false, updates: [], error: String(response?.description || 'دریافت پیام‌های ربات ممکن نشد.') };
  }

  const rawList = Array.isArray(response.result)
    ? response.result
    : Array.isArray(response.data?.updates)
      ? response.data.updates
      : Array.isArray(response.updates)
        ? response.updates
        : [];
  const updates = rawList
    .map((item: Record<string, any>, index: number) => platform === 'rubika'
      ? normalizeRubikaUpdate(item, index)
      : normalizeTelegramUpdate(item, index))
    .filter((item: BotUpdate | null): item is BotUpdate => Boolean(item));

  const numericIds = rawList
    .map((item: Record<string, any>) => Number(item?.update_id))
    .filter((value: number) => Number.isSafeInteger(value) && value > 0);
  const nextOffset = numericIds.length
    ? Math.max(...numericIds) + 1
    : Number(response.data?.next_offset_id) || undefined;

  return { ok: true, updates, nextOffset };
}
