/** Photos, videos, voice notes and files for Telegram, Bale and Rubika bots. */
import {
  BOT_API_HOST,
  callBot,
  directUrl,
  formatBotError,
  isOk,
  mimeFromName,
  resolveBotConfig,
  resolveBotTarget,
  type BotMediaRef,
  type BotPlatform,
  type BotSendResult,
} from './bots';
import { resolveCloud } from './cloud';
import { computeDataUrlHash } from './crypto';
import { blobToBase64, blobToDataUrl, nativeBridge, smartFetch, type NativeDownloadSource } from './native';
import type { MediaAttachment } from './types';

const MAX_UPLOAD: Record<BotPlatform, number> = {
  telegram: 50_000_000,
  bale: 50_000_000,
  // Rubika's public material does not specify a reliable byte ceiling for this endpoint.
  rubika: 45 * 1024 * 1024,
};
type Settings = Parameters<typeof resolveBotConfig>[0];
export type OutgoingBotFile = { blob: Blob; name: string; mimeType: string; kind: BotMediaRef['kind'] };

export function botAttachment(kind: BotMediaRef['kind'], name: string, mimeType: string, sizeBytes: number, dataUrl: string): MediaAttachment {
  const { sha256Hex, chunkCount } = computeDataUrlHash(dataUrl);
  return {
    kind: kind === 'photo' || kind === 'sticker' ? 'image' : kind === 'voice' ? 'voice' : 'file',
    mediaSubtype: kind,
    name,
    mimeType,
    sizeBytes,
    chunkCount,
    chunkSize: 32 * 1024,
    sha256Hex,
    dataUrl,
  };
}

/** Kind of an attachment picked in the app. */
export function outgoingKind(media: MediaAttachment): BotMediaRef['kind'] {
  if (media.kind === 'voice') return 'voice';
  if (media.mimeType.startsWith('image/')) return 'photo';
  if (media.mimeType.startsWith('video/')) return 'video';
  if (media.mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

function relayBases(settings: Settings): string[] {
  const bases = [resolveCloud(settings).url];
  // The web build has its own server relay; the APK has no server of its own.
  if (!nativeBridge() && typeof window !== 'undefined') bases.push(window.location.origin);
  return bases.filter(Boolean);
}

async function postMultipart(url: string, fields: Record<string, string>, field: string, file: OutgoingBotFile): Promise<any | null> {
  try {
    const bridge = nativeBridge();
    if (bridge) {
      const result = await bridge.request({
        url,
        method: 'POST',
        timeoutMs: 90_000,
        multipart: [
          ...Object.entries(fields).map(([name, value]) => ({ name, value })),
          { name: field, base64: await blobToBase64(file.blob), fileName: file.name, mimeType: file.mimeType },
        ],
      });
      return JSON.parse(result.data);
    }
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    form.append(field, file.blob, file.name);
    const response = await fetch(url, { method: 'POST', body: form, credentials: 'omit', signal: AbortSignal.timeout(90_000) });
    return await response.json();
  } catch {
    return null;
  }
}

/** Only small pictures, stickers and voice notes are fetched immediately; other files wait for a tap. */
const AUTO_DOWNLOAD: Partial<Record<BotMediaRef['kind'], number>> = { photo: 3 * 1024 * 1024, sticker: 1024 * 1024, voice: 1024 * 1024 };

function botReference(platform: BotPlatform, ref: BotMediaRef): MediaAttachment {
  const name = ref.fileName || 'file';
  return {
    kind: ref.kind === 'photo' || ref.kind === 'sticker' ? 'image' : ref.kind === 'voice' ? 'voice' : 'file',
    mediaSubtype: ref.kind,
    name,
    mimeType: ref.mimeType || mimeFromName(name),
    sizeBytes: ref.size || 0,
    chunkCount: 0,
    chunkSize: 32 * 1024,
    sha256Hex: '',
    dataUrl: '',
    botRef: { platform, fileId: ref.fileId },
  };
}

export async function downloadBotMedia(settings: Settings, platform: BotPlatform, ref: BotMediaRef): Promise<MediaAttachment> {
  const limit = AUTO_DOWNLOAD[ref.kind];
  if (!limit || (ref.size || 0) > limit) return botReference(platform, ref);
  try {
    for (const source of await resolveBotDownload(settings, platform, ref.fileId)) {
      const response = await smartFetch(source.url, { method: source.method || 'GET', headers: source.headers, body: source.body, binary: true, timeoutMs: 45_000 });
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!blob.size || blob.size > limit) break;
      const name = ref.fileName || 'file';
      const mimeType = ref.mimeType || mimeFromName(name);
      return botAttachment(ref.kind, name, mimeType, blob.size, await blobToDataUrl(new Blob([blob], { type: mimeType })));
    }
  } catch { /* keep the reference; the user can download it later */ }
  return botReference(platform, ref);
}

/** Download addresses of a bot file: direct first, then the relay (Telegram/Bale). */
export async function resolveBotDownload(settings: Settings, platform: BotPlatform, fileId: string): Promise<NativeDownloadSource[]> {
  const { token, bridgeUrl } = resolveBotConfig(settings, platform);
  if (!token) throw new Error('توکن این ربات در تنظیمات وارد نشده است.');
  const outcome = await callBot(settings, platform, token, 'getFile', { file_id: fileId }, bridgeUrl);
  if (!outcome.data || !isOk(platform, outcome.data)) {
    if (/too big/i.test(String(outcome.data?.description || ''))) {
      throw new Error('این فایل بزرگ‌تر از ۲۰ مگابایت است و ربات‌ها اجازهٔ دانلود آن را ندارند.');
    }
    throw new Error(outcome.diagnostic || formatBotError(platform, outcome.data, 'دریافت فایل از ربات ممکن نشد.'));
  }
  if (platform === 'rubika') {
    const url = outcome.data.data?.download_url;
    if (!url) throw new Error('روبیکا نشانی دانلود فایل را نداد.');
    return [{ url: String(url) }];
  }
  const path = String(outcome.data.result?.file_path || '');
  if (!path) throw new Error('نشانی دانلود فایل دریافت نشد.');
  return [
    { url: `https://${BOT_API_HOST[platform]}/file/bot${token}/${path}` },
    ...relayBases(settings).map((base) => ({
      url: `${base}/api/v1/bot/file`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, token, file_path: path }),
    })),
  ];
}

export async function sendBotFile(settings: Settings, platform: BotPlatform, file: OutgoingBotFile, caption: string): Promise<BotSendResult> {
  const { token, chatId: configured, bridgeUrl } = resolveBotConfig(settings, platform);
  if (!token) return { ok: false, error: 'ابتدا توکن ربات را در تنظیمات → ربات‌ها وارد کنید.' };
  const chatId = resolveBotTarget(platform, configured);
  if (!chatId) return { ok: false, error: 'ابتدا در همان پیام‌رسان به ربات یک پیام بدهید (یا Chat ID را وارد کنید).' };
  if (file.blob.size > MAX_UPLOAD[platform]) {
    return { ok: false, error: platform === 'rubika'
      ? 'برای روبیکا تا زمان مشخص‌شدن سقف رسمی، حجم فایل نباید بیشتر از ۴۵ مگابایت باشد.'
      : 'حجم فایل برای Telegram و بله نباید بیشتر از ۵۰ مگابایت باشد.' };
  }

  const isImage = /^image\/(jpe?g|png|webp)$/.test(file.mimeType) && file.blob.size <= 10 * 1024 * 1024;
  const isMp4 = file.mimeType === 'video/mp4';

  if (platform === 'rubika') {
    const type = file.kind === 'photo' && (isImage || file.mimeType === 'image/gif') ? 'Image'
      : file.kind === 'video' && isMp4 ? 'Video'
        : (file.kind === 'voice' || file.kind === 'audio') && file.mimeType === 'audio/mpeg' ? (file.kind === 'voice' ? 'Voice' : 'Music')
          : 'File';
    const request = await callBot(settings, platform, token, 'requestSendFile', { type }, bridgeUrl);
    const uploadUrl = request.data?.data?.upload_url;
    if (!request.data || !isOk(platform, request.data) || !uploadUrl) {
      return { ok: false, error: request.diagnostic || formatBotError(platform, request.data, 'روبیکا اجازهٔ آپلود فایل نداد.') };
    }
    const uploaded = await postMultipart(String(uploadUrl), {}, 'file', file);
    const fileId = uploaded?.data?.file_id || uploaded?.file_id;
    if (!fileId) return { ok: false, error: 'آپلود فایل به سرور روبیکا انجام نشد.' };
    const sent = await callBot(settings, platform, token, 'sendFile', { chat_id: chatId, file_id: fileId, ...(caption ? { text: caption } : {}) }, bridgeUrl);
    if (!sent.data || !isOk(platform, sent.data)) return { ok: false, error: sent.diagnostic || formatBotError(platform, sent.data, 'ارسال فایل روبیکا انجام نشد.') };
    return { ok: true, via: sent.via };
  }

  const [method, field] = file.kind === 'photo' && isImage ? ['sendPhoto', 'photo']
    : file.kind === 'video' && isMp4 ? ['sendVideo', 'video']
      : file.kind === 'voice' && /ogg|mpeg|mp4/.test(file.mimeType) ? ['sendVoice', 'voice']
        : file.kind === 'audio' && /mpeg|mp4/.test(file.mimeType) ? ['sendAudio', 'audio']
          : ['sendDocument', 'document'];
  const fields: Record<string, string> = { chat_id: chatId, ...(caption ? { caption: caption.slice(0, 1000) } : {}) };
  let data = await postMultipart(directUrl(platform, token, method), fields, field, file);
  if (!data) {
    for (const base of relayBases(settings)) {
      data = await postMultipart(`${base}/api/v1/bot/upload`, { ...fields, platform, token, method, field }, 'file', file);
      if (data && data.error !== 'not_found') break;
      data = null;
    }
  }
  if (!data) return { ok: false, error: `فایل به ${BOT_API_HOST[platform]} نرسید. برای تلگرام بدون VPN، رلهٔ ابری باید نسخهٔ جدید Worker باشد.` };
  if (!isOk(platform, data)) return { ok: false, error: formatBotError(platform, data, 'ارسال فایل انجام نشد.') };
  return { ok: true };
}
