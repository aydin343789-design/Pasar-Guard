import type { AppSettings } from './types';
import { resolveCloud } from './cloud';
import { nativeBridge, smartFetch } from './native';

export type BotPlatform = 'telegram' | 'bale' | 'rubika';

export interface BotSendResult {
  ok: boolean;
  status?: string;
  via?: 'direct' | 'bridge' | 'relay';
  error?: string;
}

export interface BotVerifyResult {
  ok: boolean;
  botName?: string;
  username?: string;
  via?: 'direct' | 'bridge' | 'relay';
  error?: string;
}

export interface BotMediaRef {
  kind: 'photo' | 'video' | 'voice' | 'audio' | 'file' | 'sticker';
  fileId: string;
  fileName?: string;
  mimeType?: string;
  size?: number;
}

export interface BotUpdate {
  media?: BotMediaRef;
  id: string;
  chatId?: string;
  text: string;
  timestamp: number;
  senderName?: string;
}

export interface BotUpdatesResult {
  ok: boolean;
  updates: BotUpdate[];
  nextOffset?: number | string;
  /** Latest chat that talked to the bot (also from Rubika StartedBot events). */
  lastChatId?: string;
  via?: 'direct' | 'bridge' | 'relay';
  error?: string;
}

export type BotConfig = { token?: string; chatId?: string; bridgeUrl?: string };
type BotSettings = Pick<AppSettings, 'botPlatform' | 'botToken' | 'botChatId' | 'bridgeUrl' | 'cloudUrl' | 'vapidKey'> & {
  botConfigs?: Partial<Record<BotPlatform, BotConfig>>;
};

export const BOT_API_HOST: Record<BotPlatform, string> = {
  telegram: 'api.telegram.org',
  bale: 'tapi.bale.ai',
  rubika: 'botapi.rubika.ir',
};

const VALID_TOKEN = /^[A-Za-z0-9:_.-]{8,220}$/;

/** Each platform has its own credentials, with legacy single-bot settings as fallback. */
export function resolveBotConfig(settings: BotSettings, platform: BotPlatform): { token: string; chatId: string; bridgeUrl: string } {
  const own = settings.botConfigs?.[platform];
  const legacy = platform === (settings.botPlatform || 'telegram')
    ? { token: settings.botToken, chatId: settings.botChatId, bridgeUrl: settings.bridgeUrl }
    : {};
  const bridgeRaw = (own?.bridgeUrl || legacy.bridgeUrl || '').trim();
  // Accept several independently hosted bridges, separated by commas, semicolons or newlines.
  // Keep only explicit HTTP(S) endpoints and cap the list to avoid long retry chains.
  const safeBridge = [...new Set(bridgeRaw.split(/[\\n,;]+/).map((value) => value.trim().replace(/\\/+$/, '')))]
    .filter((value) => /^https?:\\/\\//i.test(value) && !value.includes('example.com'))
    .slice(0, 5)
    .join(',');
  return {
    token: (own?.token || legacy.token || '').trim(),
    chatId: (own?.chatId || legacy.chatId || '').trim(),
    bridgeUrl: safeBridge,
  };
}

export function directUrl(platform: BotPlatform, token: string, method: string) {
  // Keep literal ':' intact in Telegram/Bale tokens (encoding it as %3A breaks Bale & some gateways).
  return platform === 'rubika'
    ? `https://botapi.rubika.ir/v3/${token}/${method}`
    : `https://${BOT_API_HOST[platform]}/bot${token}/${method}`;
}

interface RawCallOutcome {
  data: any | null;
  via?: 'direct' | 'bridge' | 'relay';
  diagnostic?: string;
}

/**
 * 3-tier transport strategy:
 *  1) Direct API call (form-urlencoded first for Telegram/Bale to avoid CORS preflight,
 *     JSON for Rubika v3). Works natively inside Android WebView/Capacitor and for Telegram.
 *  2) Optional user-provided bridge URL (e.g., Iran-hosted `pasargad_bridge.py` in Termux/VPS).
 *  3) Pasargad Cloudflare Worker stateless proxy `/api/v1/bot/call` (token is never stored).
 */
/** Skip a blocked direct endpoint for a while (e.g. Telegram without VPN) and use the relay. */
const directBlockedUntil: Partial<Record<BotPlatform, number>> = {};

export async function callBot(
  settings: BotSettings,
  platform: BotPlatform,
  token: string,
  method: string,
  params: Record<string, unknown>,
  bridgeUrl = '',
): Promise<RawCallOutcome> {
  if (!VALID_TOKEN.test(token)) {
    return { data: null, diagnostic: 'ساختار توکن ربات معتبر نیست؛ فاصله‌های اضافی یا نویسه‌های غیرمجاز را حذف کنید.' };
  }

  const target = directUrl(platform, token, method);
  const directAttempts: RequestInit[] = platform === 'rubika'
    ? [
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
        { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(params) },
      ]
    : [
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString(),
        },
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      ];

  // APK: native HTTP sends exactly the documented JSON request (no CORS / preflight).
  const attempts: RequestInit[] = nativeBridge()
    ? [{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }]
    : directAttempts;
  if ((directBlockedUntil[platform] || 0) < Date.now()) {
    let networkFailure = false;
    for (const init of attempts) {
      try {
        const response = await smartFetch(target, { ...init, credentials: 'omit', timeoutMs: 9000 });
        const data = await response.json().catch(() => null);
        if (data) return { data, via: 'direct' };
      } catch {
        networkFailure = true; // Blocked by CORS, filter, or network; proceed to next tier.
      }
    }
    if (networkFailure && platform === 'telegram') directBlockedUntil[platform] = Date.now() + 120_000;
  }

  // Tier 2: independently hosted bridges. A failed bridge never blocks the next one.
  const bridgeCandidates = [...new Set((bridgeUrl || '').split(/[\\n,;]+/).map((value) => value.trim().replace(/\\/+$/, '')).filter(Boolean))].slice(0, 5);
  for (const candidate of bridgeCandidates) {
    try {
      const path = method === 'sendMessage' ? '/api/v1/send-manual' : '/api/v1/bot/call';
      const body = method === 'sendMessage'
        ? { platform, token, chat_id: params.chat_id, text: params.text }
        : { platform, token, method, params };
      const response = await smartFetch(`${candidate}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        timeoutMs: 9000,
      });
      const data = await response.json().catch(() => null);
      if (data) return { data, via: 'bridge' };
    } catch {
      // Continue to the next independent bridge.
    }
  }

  // Tier 3: Stateless Pasargad Cloudflare Worker relay
  const { url } = resolveCloud(settings);
  if (url) {
    try {
      const response = await smartFetch(`${url.replace(/\/+$/, '')}/api/v1/bot/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, token, method, params }),
        credentials: 'omit',
        timeoutMs: 16000,
      });
      const data = await response.json().catch(() => null);
      if (data) {
        if (data.diagnostic === 'upstream_timeout' || data.diagnostic === 'upstream_unreachable') {
          return {
            data: null,
            via: 'relay',
            diagnostic: data.message || `رلهٔ ابری نتوانست به ${BOT_API_HOST[platform]} متصل شود.`,
          };
        }
        return { data, via: 'relay' };
      }
    } catch {
      // All tiers failed
    }
  }

  const isIran = platform === 'bale' || platform === 'rubika';
  return {
    data: null,
    diagnostic: isIran
      ? `مرورگر به‌دلیل محدودیت CORS به ${BOT_API_HOST[platform]} وصل نشد و سرور ابری خارج از ایران هم پاسخ نگرفت. برای بله/روبیکا یا نسخهٔ APK را روی گوشی اجرا کنید یا نشانی یک پل داخلی (Bridge) را در همین کارت وارد نمایید.`
      : `ارتباط با ${BOT_API_HOST[platform]} برقرار نشد. اینترنت یا فیلترشکن (برای تلگرام) و درستی توکن را بررسی کنید.`,
  };
}

export const isOk = (platform: BotPlatform, data: any) =>
  platform === 'rubika'
    ? data?.status === 'OK'
    : data?.ok === true;

export function formatBotError(platform: BotPlatform, data: any, fallback: string): string {
  if (platform === 'rubika') {
    const det = [data?.status !== 'OK' ? data?.status : '', data?.status_det, data?.dev_message, data?.description, data?.error, data?.message]
      .filter(Boolean).join(' · ');
    if (/INVALID_ACCESS|INVALID_TOKEN/i.test(det)) return 'توکن ربات روبیکا نامعتبر یا لغو شده است.';
    if (/INVALID_INPUT/i.test(det)) return 'شناسهٔ مقصد (chat_id) یا متن پیام برای روبیکا معتبر نیست.';
    return det || fallback;
  }
  const desc = String(data?.description || data?.error || data?.message || '');
  if (/unauthorized|not found/i.test(desc)) return 'توکن ربات اشتباه است یا از BotFather لغو شده.';
  if (/chat not found|blocked/i.test(desc)) return 'گفتگو پیدا نشد. ابتدا ربات را در برنامه باز کنید و دکمه Start یا یک پیام بفرستید.';
  return desc || fallback;
}

function telegramMedia(message: Record<string, any>): BotMediaRef | undefined {
  const pick = (kind: BotMediaRef['kind'], file: any, fileName?: string, mimeType?: string): BotMediaRef | undefined =>
    file?.file_id ? { kind, fileId: String(file.file_id), fileName: file.file_name || fileName, mimeType: file.mime_type || mimeType, size: Number(file.file_size) || undefined } : undefined;
  const photos = Array.isArray(message.photo) ? message.photo : message.photo ? [message.photo] : [];
  if (photos.length) return pick('photo', photos[photos.length - 1], 'photo.jpg', 'image/jpeg');
  return pick('video', message.video, 'video.mp4', 'video/mp4')
    || pick('video', message.video_note, 'video-note.mp4', 'video/mp4')
    || pick('video', message.animation, 'animation.mp4', 'video/mp4')
    || pick('voice', message.voice, 'voice.ogg', 'audio/ogg')
    || pick('audio', message.audio, 'audio.mp3', 'audio/mpeg')
    || pick('sticker', message.sticker?.is_animated || message.sticker?.is_video ? null : message.sticker, 'sticker.webp', 'image/webp')
    || pick('file', message.document, 'file');
}

export function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav',
    pdf: 'application/pdf', zip: 'application/zip', apk: 'application/vnd.android.package-archive', txt: 'text/plain',
  };
  return map[ext] || 'application/octet-stream';
}

function rubikaMedia(message: Record<string, any>): BotMediaRef | undefined {
  const file = message?.file || message?.sticker?.file;
  if (!file?.file_id) return undefined;
  const fileName = String(file.file_name || 'file');
  const mimeType = mimeFromName(fileName);
  const kind: BotMediaRef['kind'] = message.sticker ? 'sticker'
    : mimeType.startsWith('image/') ? 'photo'
      : mimeType.startsWith('video/') ? 'video'
        : mimeType.startsWith('audio/') ? 'audio' : 'file';
  return { kind, fileId: String(file.file_id), fileName, mimeType, size: Number(file.size) || undefined };
}

function normalizeTelegramUpdate(update: Record<string, any>, index: number): BotUpdate | null {
  const message = update?.message || update?.edited_message || update?.channel_post;
  if (!message) return null;
  const media = telegramMedia(message);
  const extra = message.location ? '📍 موقعیت مکانی' : message.contact ? '👤 ' + (message.contact.phone_number || 'مخاطب') : message.sticker?.emoji || '';
  const text = String(message.text || message.caption || (media ? '' : extra)).trim();
  if (!text && !media) return null;
  const date = Number(message.date) || Math.floor(Date.now() / 1000);
  return {
    id: String(update.update_id ?? '') || 'm' + (message.message_id ?? index),
    chatId: message.chat?.id !== undefined ? String(message.chat.id) : undefined,
    text,
    media,
    timestamp: date * 1000,
    senderName: message.from?.first_name || message.chat?.title,
  };
}

/** Rubika Bot API v3 update shape: { type, chat_id, new_message: { message_id, text, time, file } } */
function normalizeRubikaUpdate(update: Record<string, any>): BotUpdate | null {
  const message = update?.new_message || update?.message || update?.data?.new_message;
  if (!message || message.sender_type === 'Bot') return null;
  const media = rubikaMedia(message);
  const text = String(message.text || message.caption || (message.location ? '📍 موقعیت مکانی' : '')).trim();
  if (!text && !media) return null;
  const rawTime = Number(message.time);
  const tsMs = Number.isFinite(rawTime) && rawTime > 0 ? (rawTime > 1e12 ? rawTime : rawTime * 1000) : Date.now();
  return {
    id: (update.chat_id || 'rub') + '-' + (message.message_id ?? tsMs),
    chatId: update.chat_id ? String(update.chat_id) : undefined,
    text,
    media,
    timestamp: tsMs,
  };
}

const LAST_CHAT_KEY = 'pasargad_bot_last_chat_v1';

export function rememberBotChat(platform: BotPlatform, chatId: string) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST_CHAT_KEY) || '{}') as Record<string, string>;
    localStorage.setItem(LAST_CHAT_KEY, JSON.stringify({ ...all, [platform]: chatId }));
  } catch { /* optional */ }
}

export function lastBotChat(platform: BotPlatform): string {
  try {
    return String((JSON.parse(localStorage.getItem(LAST_CHAT_KEY) || '{}') as Record<string, string>)[platform] || '');
  } catch {
    return '';
  }
}

/** Configured chat id, or the last chat that wrote to the bot (Rubika ids look like b0…/g0…/c0…). */
export function resolveBotTarget(platform: BotPlatform, configured: string): string {
  const last = lastBotChat(platform);
  if (!configured) return last;
  if (platform === 'rubika' && last && !/^[bgcu]0[A-Za-z0-9]{8,}$/.test(configured)) return last;
  return configured;
}

export async function verifyBotToken(settings: BotSettings, platform: BotPlatform): Promise<BotVerifyResult> {
  const { token, bridgeUrl } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, error: 'ابتدا توکن ربات را وارد کنید.' };
  const outcome = await callBot(settings, platform, token, 'getMe', {}, bridgeUrl);
  if (!outcome.data) return { ok: false, via: outcome.via, error: outcome.diagnostic || 'ارتباط با سرور ربات برقرار نشد.' };
  if (!isOk(platform, outcome.data)) return { ok: false, via: outcome.via, error: formatBotError(platform, outcome.data, 'توکن تأیید نشد.') };
  const info = platform === 'rubika' ? (outcome.data.data?.bot || outcome.data.data || {}) : (outcome.data.result || {});
  return {
    ok: true,
    via: outcome.via,
    botName: info.bot_title || info.first_name || info.name || platform,
    username: info.username || undefined,
  };
}

export async function sendBotMessage(settings: BotSettings, platform: BotPlatform, text: string, to?: string): Promise<BotSendResult> {
  const { token, chatId: configured, bridgeUrl } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, error: 'ابتدا توکن ربات را در تنظیمات → ربات‌ها وارد کنید.' };
  const chatId = to || resolveBotTarget(platform, configured);
  if (!chatId) return { ok: false, error: 'ابتدا در همان پیام‌رسان به ربات یک پیام بدهید (یا Chat ID را وارد کنید).' };
  if (!text.trim()) return { ok: false, error: 'متن پیام خالی است.' };

  let outcome = await callBot(settings, platform, token, 'sendMessage', { chat_id: chatId, text: text.trim().slice(0, 4000) }, bridgeUrl);
  const fallbackChat = lastBotChat(platform);
  if (outcome.data && !isOk(platform, outcome.data) && fallbackChat && fallbackChat !== chatId) {
    // A mistyped Chat ID: retry with the chat that actually talked to the bot.
    outcome = await callBot(settings, platform, token, 'sendMessage', { chat_id: fallbackChat, text: text.trim().slice(0, 4000) }, bridgeUrl);
  }
  if (!outcome.data) return { ok: false, via: outcome.via, error: outcome.diagnostic || `ارتباط با ${BOT_API_HOST[platform]} برقرار نشد.` };
  if (!isOk(platform, outcome.data)) return { ok: false, via: outcome.via, error: formatBotError(platform, outcome.data, 'ارسال پیام انجام نشد.') };
  const messageId = outcome.data.result?.message_id ?? outcome.data.data?.message_id ?? 'sent';
  return { ok: true, via: outcome.via, status: String(messageId) };
}

export async function fetchBotUpdates(settings: BotSettings, platform: BotPlatform, offset: number | string = 0): Promise<BotUpdatesResult> {
  const { token, bridgeUrl } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, updates: [], error: 'توکن ربات وارد نشده است.' };

  if (platform === 'rubika') {
    const params: Record<string, unknown> = { limit: 50 };
    if (offset) params.offset_id = String(offset);
    const outcome = await callBot(settings, platform, token, 'getUpdates', params, bridgeUrl);
    if (!outcome.data || !isOk(platform, outcome.data)) {
      return { ok: false, updates: [], via: outcome.via, error: outcome.diagnostic || formatBotError(platform, outcome.data, 'دریافت پیام‌های روبیکا ممکن نشد.') };
    }
    const list: Record<string, any>[] = Array.isArray(outcome.data.data?.updates) ? outcome.data.data.updates : [];
    const updates = list.map(normalizeRubikaUpdate).filter((u): u is BotUpdate => Boolean(u));
    const lastChatId = [...list].reverse().find((u) => u?.chat_id)?.chat_id;
    return { ok: true, via: outcome.via, updates, lastChatId: lastChatId ? String(lastChatId) : undefined, nextOffset: outcome.data.data?.next_offset_id || undefined };
  }

  const outcome = await callBot(settings, platform, token, 'getUpdates', { offset: Number(offset) || 0, limit: 50, timeout: 0 }, bridgeUrl);
  if (!outcome.data || outcome.data.ok !== true) {
    return { ok: false, updates: [], via: outcome.via, error: outcome.diagnostic || formatBotError(platform, outcome.data, 'دریافت پیام‌ها ممکن نشد.') };
  }
  const list: Record<string, any>[] = Array.isArray(outcome.data.result) ? outcome.data.result : [];
  const updates = list.map((item, index) => normalizeTelegramUpdate(item, index)).filter((u): u is BotUpdate => Boolean(u));
  const ids = list.map((item) => Number(item?.update_id)).filter((v) => Number.isSafeInteger(v) && v > 0);
  const lastChatId = [...updates].reverse().find((u) => u.chatId)?.chatId;
  return { ok: true, via: outcome.via, updates, lastChatId, nextOffset: ids.length ? Math.max(...ids) + 1 : undefined };
}

/** Auto-detect the latest chat_id from recent bot updates so users don't need to find it manually. */
export async function detectBotChatId(settings: BotSettings, platform: BotPlatform): Promise<{ ok: boolean; chatId?: string; senderName?: string; error?: string }> {
  const result = await fetchBotUpdates(settings, platform, 0);
  if (!result.ok) return { ok: false, error: result.error };
  const withChat = [...result.updates].reverse().find((u) => u.chatId) || (result.lastChatId ? { chatId: result.lastChatId, senderName: undefined } : undefined) || (lastBotChat(platform) ? { chatId: lastBotChat(platform), senderName: undefined } : undefined);
  if (!withChat?.chatId) {
    return { ok: false, error: 'هنوز پیامی برای این ربات ارسال نشده است. ابتدا در خود اپلیکیشن به ربات یک پیام «سلام» بفرستید و دوباره تلاش کنید.' };
  }
  return { ok: true, chatId: withChat.chatId, senderName: withChat.senderName };
}
