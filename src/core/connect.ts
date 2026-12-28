import { ed25519 } from '@noble/curves/ed25519.js';
import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from './encoding';
import type { LocalIdentity } from './types';
import { nativeBridge } from './native';
import { shrinkImageDataUrl } from './storage';
import { nativeConnectAdd, nativeConnectConfigs, nativeConnectProbe, nativeConnectRefresh, nativeConnectSnapshot } from './connectNative';

export interface ConnectChannel {
  id: string;
  username: string;
  title: string;
  description?: string;
  status: 'active' | 'paused' | 'error';
  lastSyncAt?: number;
  lastError?: string;
  postCount: number;
  /** Primary avatar URL (relay-cached on v1.2+, or direct t.me userpic on legacy workers). */
  avatarUrl?: string;
  /** Secondary fallback avatar URL tried automatically if primary fails to load. */
  fallbackAvatarUrl?: string;
  /** Public subscriber count reported by the source page. */
  subscribers?: number;
  /** Active LML-VPN / relay route used for the last successful sync (e.g. google-fronted). */
  route?: string;
}

export type ConnectMediaKind = 'photo' | 'video' | 'roundvideo' | 'voice' | 'audio' | 'file' | 'sticker';

export interface ConnectMedia {
  kind: ConnectMediaKind;
  url?: string;
  /** Direct CDN fallback URL (when `url` is a worker proxy URL). */
  fallbackUrl?: string;
  /** Video / round-video thumbnail poster URL. */
  poster?: string;
  /** Human-readable duration label, e.g. "01:24". */
  duration?: string;
  /** Original Telegram post URL; opens in browser when file bytes require MTProto. */
  link?: string;
  name?: string;
  mime?: string;
  size?: number;
}

export interface ConnectPost {
  id: string;
  channelId: string;
  externalId: string;
  text: string;
  caption?: string;
  publishedAt: number;
  media: ConnectMedia[];
  views?: string;
  forwardedFrom?: string;
  replyTo?: { author?: string; text?: string; url?: string };
  link?: string;
}

export interface ConnectStatus { enabled: boolean; source: string; message?: string }
export interface ConnectRouteProbe { id: string; ok: boolean; latencyMs: number; error?: string }
export interface ConnectDiscoveredLink { raw: string; source: string; publishedAt: number }
export type ConnectPostsByChannel = Record<string, ConnectPost[]>;
export interface ConnectSnapshot {
  status: ConnectStatus;
  channels: ConnectChannel[];
  posts: ConnectPostsByChannel;
  workerVersion?: string;
  workerOutdated?: boolean;
}

function auth(identity: LocalIdentity) {
  const ts = Date.now();
  const sig = bytesToBase64Url(ed25519.sign(utf8ToBytes(`pasargad-cloud-auth-v1:${ts}`), base64UrlToBytes(identity.ed25519Private)));
  return { pub: identity.ed25519Public, ts, sig };
}
function base(url: string) { return url.replace(/\/+$/, ''); }

/** Same-origin Pasargad server (fetches Telegram via public t.me / Google Translate mirror, never via VPN). */
export function localConnectOrigin(): string {
  if (typeof window !== 'undefined' && !nativeBridge() && window.location?.origin && window.location.origin !== 'null') {
    return window.location.origin;
  }
  return '';
}

const networkUnreachableUntil = new Map<string, number>();
const NETWORK_SKIP_MS = 60_000;

function markNetworkUnreachable(url: string) {
  const origin = localConnectOrigin();
  if (origin && base(url) !== base(origin)) networkUnreachableUntil.set(base(url), Date.now() + NETWORK_SKIP_MS);
}

export function activeConnectBase(url: string): string {
  const origin = localConnectOrigin();
  if (!origin) return base(url);
  const b = base(url) || origin;
  if (base(b) !== base(origin) && (networkUnreachableUntil.get(base(b)) || 0) > Date.now()) return base(origin);
  return base(b) || base(origin);
}

class HttpStatusError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function requestAt<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base(baseUrl)}${path}`, {
    ...init,
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    signal: init?.signal || AbortSignal.timeout(12_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new HttpStatusError(String(data?.message || data?.error || `HTTP ${response.status}`), response.status);
  return data as T;
}

/**
 * Uses the configured cloud relay first. Only when that relay fails at the network
 * level (unreachable host / timeout — not an HTTP status reply) it fails over to
 * Pasargad's same-origin server, which reads Telegram without filter-breaker.
 */
async function request<T>(url: string, path: string, init?: RequestInit): Promise<T> {
  const origin = localConnectOrigin();
  if (origin && activeConnectBase(url) === base(origin)) {
    return requestAt<T>(origin, path, init);
  }
  try {
    return await requestAt<T>(base(url), path, init);
  } catch (err) {
    if (err instanceof HttpStatusError || !origin || base(origin) === base(url)) throw err;
    markNetworkUnreachable(url);
    return requestAt<T>(origin, path, init);
  }
}

export const avatarRelayUrl = (url: string, username: string) => `${base(url)}/api/v1/connect/avatar/${encodeURIComponent(username)}`;
export const directTelegramAvatarUrl = (username: string) => `https://t.me/i/userpic/320/${encodeURIComponent(username)}.jpg`;
export const mediaProxyUrl = (url: string, target: string) => `${base(url)}/api/v1/connect/media?url=${encodeURIComponent(target)}`;

const workerVersionCache = new Map<string, { version: string; at: number }>();

/** Detect live worker capabilities so older deployed workers (1.1.0-connect) keep showing avatars cleanly. */
export async function detectConnectWorkerVersion(url: string): Promise<string> {
  if (nativeBridge()) return '1.3.0-device';
  const key = base(url);
  const hit = workerVersionCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.version;
  if (localConnectOrigin() && activeConnectBase(key) === base(localConnectOrigin())) {
    return '1.3.0';
  }
  try {
    const res = await fetch(`${key}/api/v1/health`, { credentials: 'omit', signal: AbortSignal.timeout(4000) });
    const body = (await res.json().catch(() => ({}))) as { version?: string };
    const version = String(body.version || '');
    if (version) workerVersionCache.set(key, { version, at: Date.now() });
    return version;
  } catch {
    if (localConnectOrigin()) return '1.3.0';
    return '';
  }
}

export const workerSupportsAvatarProxy = (version: string) => /^1\.[2-9]\.|^[2-9]\./.test(version);
export const workerSupportsMediaProxy = (version: string) => /^1\.[3-9]\.|^[2-9]\./.test(version);

export function resolveChannelAvatars(url: string, channel: Pick<ConnectChannel, 'username' | 'avatarUrl'>, version: string) {
  const direct = directTelegramAvatarUrl(channel.username);
  const relay = avatarRelayUrl(url, channel.username);
  // Older APK snapshots used a local /_pg_media path that is not an avatar
  // endpoint. Repair those records through the real relay avatar proxy.
  if (channel.avatarUrl?.includes('/_pg_media')) return { avatarUrl: relay, fallbackAvatarUrl: direct };
  // If worker itself already returned a concrete https:// avatar (e.g. cdn*.telesco.pe), prefer it.
  if (channel.avatarUrl && /^https:\/\//i.test(channel.avatarUrl) && !channel.avatarUrl.includes('/connect/avatar/')) {
    return {
      avatarUrl: workerSupportsMediaProxy(version) ? mediaProxyUrl(url, channel.avatarUrl) : channel.avatarUrl,
      fallbackAvatarUrl: direct,
    };
  }
  if (workerSupportsAvatarProxy(version)) {
    return { avatarUrl: relay, fallbackAvatarUrl: direct };
  }
  // Live worker is still legacy 1.1.0-connect where /connect/avatar/ returns 404 -> use t.me directly first!
  return { avatarUrl: direct, fallbackAvatarUrl: relay };
}

export const connectStatus = (url: string) => request<{ ok: true; status: ConnectStatus }>(url, '/api/v1/connect/status');
export const connectListChannels = (url: string) => request<{ ok: true; channels: ConnectChannel[] }>(url, '/api/v1/connect/channels');
export const connectListPosts = (url: string, channelId: string, before?: number) => request<{ ok: true; posts: ConnectPost[]; nextBefore?: number; subscribers?: number; route?: string; avatarUrl?: string; title?: string }>(url, `/api/v1/connect/channels/${encodeURIComponent(channelId)}/posts${before ? `?before=${before}` : ''}`);
export const connectAddChannel = async (url: string, identity: LocalIdentity, username: string): Promise<{ ok: true; channel: ConnectChannel }> => {
  const post = () => request<{ ok: true; channel: ConnectChannel }>(url, '/api/v1/connect/channels', { method: 'POST', body: JSON.stringify({ ...auth(identity), username }) });
  if (!nativeBridge()) return post();
  const channel = await nativeConnectAdd(base(url), username);
  void post().catch(() => {}); // keep the shared relay list in sync when it is reachable
  return { ok: true, channel };
};
export const connectSyncChannel = (url: string, identity: LocalIdentity, channelId: string) => request<{ ok: true; imported: number; route?: string; title?: string; subscribers?: number; avatarUrl?: string; channel?: ConnectChannel }>(url, `/api/v1/connect/channels/${encodeURIComponent(channelId)}/sync`, { method: 'POST', body: JSON.stringify(auth(identity)) });
export const connectProbeRoutes = (url: string, username = 'telegram') => nativeBridge() ? nativeConnectProbe(base(url), username).then((routes) => ({ ok: true as const, channel: username, routes })) : request<{ ok: true; channel: string; routes: ConnectRouteProbe[] }>(url, `/api/v1/connect/routes?username=${encodeURIComponent(username)}`);
export const connectFetchMirror = (url: string, username: string, route?: string) => request<{ ok: true; title: string; subscribers?: number; avatarUrl?: string; route?: string; posts: ConnectPost[] }>(url, `/api/v1/connect/mirror?username=${encodeURIComponent(username)}${route ? `&route=${encodeURIComponent(route)}` : ''}`);
export const connectFetchConfigs = (url: string, channel: string) => nativeBridge() ? nativeConnectConfigs(base(url), channel) : request<{ ok: true; channel: string; route?: string; links: ConnectDiscoveredLink[] }>(url, `/api/v1/connect/configs?channel=${encodeURIComponent(channel)}`);

/** Run the same ingest path used for the first import, then re-read the cached posts. */
export async function connectRefreshChannel(
  url: string,
  identity: LocalIdentity,
  channelId: string,
): Promise<{ posts: ConnectPost[]; subscribers?: number; route?: string; title?: string; avatarUrl?: string }> {
  if (nativeBridge()) return nativeConnectRefresh(base(url), channelId);
  const username = channelId.replace(/^tg_/i, '');
  const [version, synced, response, mirror] = await Promise.all([
    detectConnectWorkerVersion(url),
    connectSyncChannel(url, identity, channelId).catch(() => null),
    connectListPosts(url, channelId).catch(() => null),
    connectFetchMirror(url, username).catch(() => null),
  ]);
  if (!response && !mirror) throw new Error('دریافت کانال از تمام مسیرها ممکن نشد.');
  const exactPosts = mirror?.posts?.length ? mirror.posts : response?.posts || [];
  const posts = workerSupportsMediaProxy(version)
    ? exactPosts.map((post) => withProxiedMedia(url, post))
    : exactPosts;
  return {
    posts,
    subscribers: response?.subscribers ?? mirror?.subscribers ?? synced?.subscribers,
    route: response?.route ?? mirror?.route ?? synced?.route,
    title: response?.title ?? mirror?.title ?? synced?.title,
    avatarUrl: response?.avatarUrl ?? mirror?.avatarUrl ?? synced?.avatarUrl,
  };
}

function shouldProxyTelegramMedia(target: string): boolean {
  return /^https:\/\/(?:cdn\d*\.telesco\.pe|t\.me\/i\/userpic)\//i.test(target);
}

function withProxiedMedia(relayUrl: string, post: ConnectPost): ConnectPost {
  return {
    ...post,
    media: (post.media || []).map((item) => {
      const next = { ...item };
      if (next.url && shouldProxyTelegramMedia(next.url)) {
        next.fallbackUrl = next.url;
        next.url = mediaProxyUrl(relayUrl, next.url);
      }
      if (next.poster && shouldProxyTelegramMedia(next.poster)) {
        next.poster = mediaProxyUrl(relayUrl, next.poster);
      }
      return next;
    }),
  };
}

export async function connectListSnapshot(url: string): Promise<ConnectSnapshot> {
  if (nativeBridge()) return nativeConnectSnapshot(base(url));
  const resolvedBase = activeConnectBase(url);
  const [version, statusResponse, channelResponse] = await Promise.all([
    detectConnectWorkerVersion(resolvedBase),
    connectStatus(resolvedBase),
    connectListChannels(resolvedBase),
  ]);
  const useMediaProxy = workerSupportsMediaProxy(version);
  const entries = await Promise.all(channelResponse.channels.map(async (channel) => {
    const postResponse = await connectListPosts(resolvedBase, channel.id);
    let exactPosts = postResponse.posts;
    if (!workerSupportsMediaProxy(version)) {
      const mirror = await connectFetchMirror(resolvedBase, channel.username).catch(() => null);
      if (mirror?.posts?.length) exactPosts = mirror.posts;
    }
    return [channel, { ...postResponse, posts: exactPosts }] as const;
  }));
  const channels = entries.map(([channel, response]) => {
    const avatars = resolveChannelAvatars(resolvedBase, {
      username: channel.username,
      avatarUrl: response.avatarUrl || channel.avatarUrl,
    }, version);
    const displayTitle = response.title && response.title !== `@${channel.username}`
      ? response.title
      : channel.title;
    return {
      ...channel,
      title: displayTitle,
      avatarUrl: avatars.avatarUrl,
      fallbackAvatarUrl: avatars.fallbackAvatarUrl,
      subscribers: response.subscribers ?? channel.subscribers,
      route: response.route ?? channel.route,
    };
  });
  return {
    status: statusResponse.status,
    channels,
    workerVersion: version || undefined,
    workerOutdated: Boolean(version && !workerSupportsMediaProxy(version)),
    posts: Object.fromEntries(entries.map(([channel, response]) => [
      channel.id,
      useMediaProxy ? response.posts.map((p) => withProxiedMedia(resolvedBase, p)) : response.posts,
    ])),
  };
}

/** Turn the avatar URL (or its fallback) into a data URL so it persists offline and across restarts. */
export async function avatarToDataUrl(avatarUrl: string, fallbackUrl?: string): Promise<string | null> {
  for (const target of [avatarUrl, fallbackUrl]) {
    if (!target) continue;
    try {
      const response = await fetch(target, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) });
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!blob.type.startsWith('image/') || blob.size > 160_000) continue;
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
      if (dataUrl) return await shrinkImageDataUrl(dataUrl).catch(() => dataUrl);
    } catch {
      // Try next avatar candidate
    }
  }
  return null;
}
