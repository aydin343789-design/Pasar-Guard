/**
 * In-app downloads. Any file (any extension) is saved by Pasargad itself —
 * from the message data, a bot (getFile) or a public Telegram channel — and
 * the user is never redirected to Telegram.
 */
import { useSyncExternalStore } from 'react';
import { resolveBotDownload } from './botMedia';
import { resolveCloud } from './cloud';
import { nativeBridge, nativeFilesBridge, onNative, smartFetch, type NativeDownloadSource } from './native';
import type { AppSettings, MediaAttachment } from './types';

export interface DownloadState {
  status: 'idle' | 'loading' | 'done' | 'error';
  percent?: number;
  uri?: string;
  path?: string;
  mimeType?: string;
  error?: string;
}

interface DownloadContext {
  getSettings: () => AppSettings | undefined;
  notify: (message: string) => void;
  /** Large files received over the local mesh are opened by the mesh storage. */
  saveTransfer: (media: MediaAttachment) => void;
}

/** Public TelegramRSS instance that serves media of public channels (no account or token). */
export const CHANNEL_FILE_HOST = 'https://tg.i-c-a.su';
const IDLE: DownloadState = { status: 'idle' };
const states = new Map<string, DownloadState>();
const listeners = new Set<() => void>();
let context: DownloadContext | null = null;
let progressBound = false;

function set(key: string, state: DownloadState) {
  states.set(key, state);
  listeners.forEach((listener) => listener());
}

export function configureDownloads(next: DownloadContext) {
  context = next;
  if (!progressBound && nativeBridge()) {
    progressBound = true;
    onNative('downloadProgress', ({ id, percent }) => {
      if (id && states.get(id)?.status === 'loading') set(id, { status: 'loading', percent });
    });
  }
}

export function downloadKey(media: MediaAttachment): string {
  if (media.botRef) return `bot:${media.botRef.platform}:${media.botRef.fileId}`;
  if (media.transfer) return `mesh:${media.transfer.id}`;
  return `file:${media.postLink || media.externalUrl || media.sha256Hex || ''}:${media.name}:${media.sizeBytes}`;
}

export function useDownloadState(media: MediaAttachment): DownloadState {
  const key = downloadKey(media);
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => states.get(key) || IDLE,
    () => IDLE,
  );
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'application/pdf': 'pdf',
};

export function safeFileName(name: string, mimeType: string) {
  const clean = (name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(-120) || 'pasargad-file';
  if (/\.[A-Za-z0-9]{1,10}$/.test(clean)) return clean;
  const extension = EXTENSIONS[mimeType];
  return extension ? `${clean}.${extension}` : clean;
}

/** https://t.me/<channel>/<id> → the channel post that holds the file. */
export function channelPost(link?: string) {
  const match = /^https:\/\/t\.me\/(?:s\/)?([A-Za-z0-9_]{4,64})\/(\d+)/.exec(link || '');
  return match ? { channel: match[1], id: match[2] } : null;
}

/** The real media URL behind an in-app or relay proxy URL. */
function directMediaUrl(url?: string) {
  if (!url?.startsWith('https://')) return '';
  try {
    const parsed = new URL(url);
    if (parsed.pathname.startsWith('/_pg_media')) return parsed.searchParams.get('u') || '';
    if (parsed.pathname.endsWith('/api/v1/connect/media')) return parsed.searchParams.get('url') || '';
    return parsed.hostname === 't.me' && !parsed.pathname.startsWith('/i/') ? '' : url;
  } catch {
    return '';
  }
}

async function sourcesFor(media: MediaAttachment, settings: AppSettings): Promise<NativeDownloadSource[]> {
  if (media.botRef) return resolveBotDownload(settings, media.botRef.platform, media.botRef.fileId);
  const relay = resolveCloud(settings).url;
  const sources: NativeDownloadSource[] = [];
  const direct = directMediaUrl(media.externalUrl) || directMediaUrl(media.fallbackUrl);
  if (direct) {
    sources.push({ url: direct });
    if (relay) sources.push({ url: `${relay}/api/v1/connect/media?url=${encodeURIComponent(direct)}` });
  }
  const post = channelPost(media.postLink);
  if (post) {
    sources.push({ url: `${CHANNEL_FILE_HOST}/media/${post.channel}/${post.id}` });
    if (relay) sources.push({ url: `${relay}/api/v1/connect/file?channel=${post.channel}&id=${post.id}` });
  }
  return sources;
}

function anchorDownload(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function download(media: MediaAttachment, key: string): Promise<Omit<DownloadState, 'status'>> {
  const bridge = nativeFilesBridge();
  const settings = context?.getSettings();
  if (!settings) throw new Error('برنامه هنوز آماده نیست.');
  const name = safeFileName(media.name, media.mimeType);

  if (media.dataUrl?.startsWith('data:')) {
    if (!bridge) { anchorDownload(media.dataUrl, name); return {}; }
    const base64 = media.dataUrl.slice(media.dataUrl.indexOf(',') + 1);
    return bridge.saveFile({ fileName: name, mimeType: media.mimeType || 'application/octet-stream', base64 });
  }

  if (bridge) {
    const requests = await sourcesFor(media, settings);
    if (!requests.length) throw new Error('نشانی این فایل در دسترس نیست.');
    return bridge.downloadFile({ id: key, requests, fileName: name, mimeType: media.mimeType });
  }

  // Web build: the browser cannot read other sites (CORS), so this server streams public channel files.
  const post = media.botRef ? null : channelPost(media.postLink);
  if (post && !directMediaUrl(media.externalUrl)) {
    anchorDownload(`/api/v1/connect/file?channel=${post.channel}&id=${post.id}&name=${encodeURIComponent(name)}`, name);
    return {};
  }
  for (const source of await sourcesFor(media, settings)) {
    try {
      const response = await smartFetch(source.url, { method: source.method || 'GET', headers: source.headers, body: source.body, timeoutMs: 60_000 });
      if (!response.ok) continue;
      const url = URL.createObjectURL(await response.blob());
      anchorDownload(url, name);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return {};
    } catch { /* try the next source */ }
  }
  throw new Error('دانلود از هیچ مسیری انجام نشد. اینترنت را بررسی کنید.');
}

function describe(error: unknown) {
  const message = String((error as Error)?.message || error);
  if (/no_space|ENOSPC/i.test(message)) return 'فضای خالی گوشی کافی نیست.';
  if (/http_429/.test(message)) return 'تعداد دانلودها زیاد بود؛ یک دقیقه دیگر دوباره تلاش کنید.';
  if (/^(download_failed|http_|network)/i.test(message)) return 'دانلود انجام نشد. اینترنت را بررسی کنید و دوباره بزنید.';
  return message;
}

export async function startDownload(media: MediaAttachment) {
  const key = downloadKey(media);
  const current = states.get(key);
  if (current?.status === 'loading') return;
  if (media.transfer) { context?.saveTransfer(media); return; }
  const bridge = nativeFilesBridge();
  if (current?.status === 'done' && current.uri && bridge) {
    await bridge.openFile({ uri: current.uri, mimeType: current.mimeType || media.mimeType })
      .catch(() => context?.notify(`برنامه‌ای برای باز کردن این فایل نیست. فایل در ${current.path || 'Download/Pasargad'} است.`));
    return;
  }
  set(key, { status: 'loading', percent: 0 });
  try {
    const result = await download(media, key);
    set(key, { status: 'done', ...result });
    context?.notify(result.path ? `ذخیره شد: ${result.path}` : 'دانلود شروع شد.');
  } catch (error) {
    const message = describe(error);
    set(key, { status: 'error', error: message });
    context?.notify(message);
  }
}
