/**
 * Offline cache for imported Telegram channels (Pasargad Connect).
 *
 * While the internet works, feedPrefetch.ts quietly stores the latest posts of every channel
 * the user follows here: text first, then small re-compressed copies of the photos. When the
 * phone is offline (or the Worker is blocked) the channel still opens from this cache, and the
 * same posts can be handed to nearby phones over the offline mesh (meshSync.ts).
 *
 * Bounded: FEED_CACHE_LIMIT bytes in total, least recently used photos are dropped first,
 * then the oldest channel records. Nothing here is secret (public channel posts), so it lives
 * in IndexedDB beside the encrypted vault instead of inside it.
 */
import type { ConnectChannel, ConnectMediaKind, ConnectPost } from './connect';
import { smartFetch } from './native';

export const FEED_CACHE_LIMIT = 50 * 1024 * 1024;
/** Posts kept per channel in the offline cache. */
export const FEED_POSTS_PER_CHANNEL = 40;
const MAX_CHANNELS = 80;
const MAX_IMAGE_SIDE = 720;
const MAX_SOURCE_IMAGE = 6 * 1024 * 1024;
const DB = 'pasargad-feed-cache-1';
const CHANGE_EVENT = 'pasargad-feed-cache';
const MEDIA_KINDS: ConnectMediaKind[] = ['photo', 'video', 'roundvideo', 'voice', 'audio', 'file', 'sticker'];

/** Where a cached channel record came from. */
export type FeedOrigin = 'network' | 'mesh';

export interface FeedChannelRecord {
  channelId: string;
  username: string;
  title: string;
  posts: ConnectPost[];
  /** When these posts were fetched from the internet (by us, or by the phone that shared them). */
  fetchedAt: number;
  /** publishedAt of the newest post, used by the mesh inventory. */
  newestAt: number;
  origin: FeedOrigin;
  /** Phones this record crossed (0 = fetched here). */
  hops: number;
  /** Ed25519 public key (base64url) of the phone that fetched and signed it, for mesh records. */
  signer?: string;
  /** True only when the signature checked out and the signer is one of the user's contacts. */
  verified?: boolean;
  bytes: number;
}

interface ImageRow {
  url: string;
  blob: Blob;
  bytes: number;
  lastUsed: number;
}

let dbPromise: Promise<IDBDatabase> | undefined;

function hasIdb() {
  try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch { return false; }
}

function database() {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('channels', { keyPath: 'channelId' });
      request.result.createObjectStore('images', { keyPath: 'url' });
    };
    request.onerror = () => { dbPromise = undefined; reject(request.error); };
    request.onsuccess = () => resolve(request.result);
  });
  return dbPromise;
}

function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Feed cache transaction aborted'));
    tx.onerror = () => reject(tx.error || new Error('Feed cache transaction failed'));
  });
}

function notifyChange(channelId?: string) {
  if (typeof window === 'undefined') return;
  try { window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { channelId } })); } catch { /* old WebView */ }
}

/** Subscribe to cache changes (a channel saved, photos cached). Returns an unsubscribe function. */
export function onFeedCacheChange(listener: (channelId?: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => listener((event as CustomEvent<{ channelId?: string }>).detail?.channelId);
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}

function safeHttps(value?: string): string | undefined {
  return value && /^https:\/\//i.test(value) ? value : undefined;
}

/** Only well-formed posts are kept; mesh input is untrusted. */
export function sanitizeFeedPost(value: unknown, channelId: string): ConnectPost | null {
  if (!value || typeof value !== 'object') return null;
  const post = value as Partial<ConnectPost>;
  const externalId = String(post.externalId ?? post.id ?? '').slice(0, 64);
  const publishedAt = Number(post.publishedAt);
  if (!externalId || !Number.isFinite(publishedAt)) return null;
  const media = Array.isArray(post.media) ? post.media.slice(0, 10).flatMap((item) => {
    if (!item || typeof item !== 'object' || !MEDIA_KINDS.includes(item.kind)) return [];
    return [{
      kind: item.kind,
      url: safeHttps(item.url),
      fallbackUrl: safeHttps(item.fallbackUrl),
      poster: safeHttps(item.poster),
      duration: typeof item.duration === 'string' ? item.duration.slice(0, 16) : undefined,
      link: safeHttps(item.link),
      name: typeof item.name === 'string' ? item.name.slice(0, 200) : undefined,
      mime: typeof item.mime === 'string' ? item.mime.slice(0, 80) : undefined,
      size: Number.isFinite(item.size) ? Number(item.size) : undefined,
    }];
  }) : [];
  return {
    id: externalId,
    externalId,
    channelId,
    text: typeof post.text === 'string' ? post.text.slice(0, 8000) : '',
    caption: typeof post.caption === 'string' ? post.caption.slice(0, 4000) : undefined,
    publishedAt,
    media,
    views: typeof post.views === 'string' ? post.views.slice(0, 24) : undefined,
    forwardedFrom: typeof post.forwardedFrom === 'string' ? post.forwardedFrom.slice(0, 200) : undefined,
    link: safeHttps(post.link),
  };
}

export async function readFeedChannel(channelId: string): Promise<FeedChannelRecord | undefined> {
  if (!hasIdb()) return undefined;
  try {
    const db = await database();
    return await requested<FeedChannelRecord | undefined>(db.transaction('channels').objectStore('channels').get(channelId));
  } catch { return undefined; }
}

export async function listFeedChannels(): Promise<FeedChannelRecord[]> {
  if (!hasIdb()) return [];
  try {
    const db = await database();
    return await requested<FeedChannelRecord[]>(db.transaction('channels').objectStore('channels').getAll());
  } catch { return []; }
}

async function listImageMeta(db: IDBDatabase): Promise<Array<Pick<ImageRow, 'url' | 'bytes' | 'lastUsed'>>> {
  const rows: Array<Pick<ImageRow, 'url' | 'bytes' | 'lastUsed'>> = [];
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction('images').objectStore('images').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      const value = cursor.value as ImageRow;
      rows.push({ url: value.url, bytes: value.bytes, lastUsed: value.lastUsed });
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
  return rows;
}

/** Bytes used by the cache (channels + photos). */
export async function feedCacheUsage(): Promise<{ bytes: number; channels: number; images: number }> {
  if (!hasIdb()) return { bytes: 0, channels: 0, images: 0 };
  try {
    const db = await database();
    const [channels, images] = await Promise.all([listFeedChannels(), listImageMeta(db)]);
    const bytes = channels.reduce((sum, row) => sum + (row.bytes || 0), 0) + images.reduce((sum, row) => sum + (row.bytes || 0), 0);
    return { bytes, channels: channels.length, images: images.length };
  } catch { return { bytes: 0, channels: 0, images: 0 }; }
}

/** Drop least recently used photos, then the oldest channel records, until under the limit. */
async function evict(extraBytes = 0) {
  const db = await database();
  const [channels, images] = await Promise.all([listFeedChannels(), listImageMeta(db)]);
  let total = extraBytes + channels.reduce((sum, row) => sum + (row.bytes || 0), 0) + images.reduce((sum, row) => sum + (row.bytes || 0), 0);
  const dropImages: string[] = [];
  const dropChannels: string[] = [];
  for (const row of [...images].sort((a, b) => a.lastUsed - b.lastUsed)) {
    if (total <= FEED_CACHE_LIMIT) break;
    dropImages.push(row.url);
    total -= row.bytes || 0;
  }
  const byAge = [...channels].sort((a, b) => a.fetchedAt - b.fetchedAt);
  let count = channels.length;
  for (const row of byAge) {
    if (total <= FEED_CACHE_LIMIT && count <= MAX_CHANNELS) break;
    dropChannels.push(row.channelId);
    total -= row.bytes || 0;
    count -= 1;
  }
  if (!dropImages.length && !dropChannels.length) return;
  const tx = db.transaction(['images', 'channels'], 'readwrite');
  const done = committed(tx);
  for (const url of dropImages) {
    tx.objectStore('images').delete(url);
    revokeObjectUrl(url);
  }
  for (const id of dropChannels) tx.objectStore('channels').delete(id);
  await done;
}

/**
 * Merge posts into the cached record of one channel (newest FEED_POSTS_PER_CHANNEL kept).
 * A mesh copy never replaces posts this phone fetched itself unless it is newer.
 */
export async function saveFeedPosts(
  channel: Pick<ConnectChannel, 'id' | 'username' | 'title'>,
  posts: ConnectPost[],
  meta: { origin: FeedOrigin; fetchedAt?: number; hops?: number; signer?: string; verified?: boolean },
): Promise<FeedChannelRecord | undefined> {
  if (!hasIdb() || !channel.id) return undefined;
  try {
    const existing = await readFeedChannel(channel.id);
    const byId = new Map<string, ConnectPost>();
    for (const post of existing?.posts || []) byId.set(String(post.externalId || post.id), post);
    for (const raw of posts) {
      const post = sanitizeFeedPost(raw, channel.id);
      if (post) byId.set(post.externalId, post);
    }
    const merged = [...byId.values()].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, FEED_POSTS_PER_CHANNEL);
    const fetchedAt = meta.fetchedAt ?? Date.now();
    const newestAt = merged[0]?.publishedAt || 0;
    // A fresh internet copy fetched here is always the best provenance; keep it when a mesh copy adds nothing newer.
    const keepOwn = existing && existing.origin === 'network' && meta.origin === 'mesh' && newestAt <= existing.newestAt;
    const record: FeedChannelRecord = keepOwn ? { ...existing!, posts: merged } : {
      channelId: channel.id,
      username: channel.username || existing?.username || channel.id.replace(/^tg_/i, ''),
      title: channel.title || existing?.title || `@${channel.username}`,
      posts: merged,
      fetchedAt,
      newestAt,
      origin: meta.origin,
      hops: Math.max(0, Math.floor(meta.hops ?? 0)),
      signer: meta.origin === 'mesh' ? meta.signer : undefined,
      verified: meta.origin === 'mesh' ? Boolean(meta.verified) : undefined,
      bytes: 0,
    };
    record.bytes = JSON.stringify(record.posts).length * 2;
    await evict(record.bytes - (existing?.bytes || 0));
    const db = await database();
    const tx = db.transaction('channels', 'readwrite');
    const done = committed(tx);
    tx.objectStore('channels').put(record);
    await done;
    notifyChange(channel.id);
    return record;
  } catch { return undefined; }
}

const objectUrls = new Map<string, string>();

function revokeObjectUrl(url: string) {
  const objectUrl = objectUrls.get(url);
  if (!objectUrl) return;
  objectUrls.delete(url);
  try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
}

/** Downscale and re-encode a photo so one picture stays around 40-120 KB. */
async function compressImage(blob: Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) { bitmap.close?.(); return blob; }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72));
    return small && small.size < blob.size ? small : blob;
  } catch { return blob; }
}

export async function hasFeedImage(url: string): Promise<boolean> {
  if (!hasIdb() || !url) return false;
  try {
    const db = await database();
    const key = await requested<IDBValidKey | undefined>(db.transaction('images').objectStore('images').getKey(url));
    return key !== undefined;
  } catch { return false; }
}

/** Fetch one photo, shrink it and keep it. Returns false when it could not be stored. */
export async function cacheFeedImage(url: string, signal?: { cancelled: boolean }): Promise<boolean> {
  if (!hasIdb() || !safeHttps(url)) return false;
  if (await hasFeedImage(url)) return true;
  try {
    const response = await smartFetch(url, { binary: true, timeoutMs: 15_000, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (signal?.cancelled || !response.ok) return false;
    const source = await response.blob();
    if (!source.size || source.size > MAX_SOURCE_IMAGE) return false;
    const type = source.type || response.headers.get('content-type') || '';
    if (type && !type.startsWith('image/') && type !== 'application/octet-stream') return false;
    const blob = await compressImage(source);
    if (signal?.cancelled) return false;
    await evict(blob.size);
    const db = await database();
    const tx = db.transaction('images', 'readwrite');
    const done = committed(tx);
    tx.objectStore('images').put({ url, blob, bytes: blob.size, lastUsed: Date.now() } satisfies ImageRow);
    await done;
    notifyChange();
    return true;
  } catch { return false; }
}

/** Object URL of a cached photo (or null). Marks it as recently used. */
export async function cachedFeedImageUrl(url: string): Promise<string | null> {
  if (!hasIdb() || !url) return null;
  const known = objectUrls.get(url);
  if (known) return known;
  try {
    const db = await database();
    const row = await new Promise<ImageRow | undefined>((resolve, reject) => {
      const tx = db.transaction('images', 'readwrite');
      const store = tx.objectStore('images');
      const select = store.get(url);
      select.onsuccess = () => {
        const found = select.result as ImageRow | undefined;
        if (found?.blob) store.put({ ...found, lastUsed: Date.now() });
        resolve(found);
      };
      select.onerror = () => reject(select.error);
    });
    if (!row?.blob) return null;
    const existing = objectUrls.get(url);
    if (existing) return existing;
    const objectUrl = URL.createObjectURL(row.blob);
    objectUrls.set(url, objectUrl);
    return objectUrl;
  } catch { return null; }
}

/** Forget everything (e.g. on account wipe). */
export async function clearFeedCache() {
  if (!hasIdb()) return;
  try {
    const db = await database();
    const tx = db.transaction(['images', 'channels'], 'readwrite');
    const done = committed(tx);
    tx.objectStore('images').clear();
    tx.objectStore('channels').clear();
    await done;
    for (const url of [...objectUrls.keys()]) revokeObjectUrl(url);
    notifyChange();
  } catch { /* ignore */ }
}
