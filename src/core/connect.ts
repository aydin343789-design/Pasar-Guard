import type { LocalIdentity } from './types';
import { nativeBridge } from './native';
import { shrinkImageDataUrl } from './storage';
import {
  nativeConnectAdd,
  nativeConnectConfigs,
  nativeConnectForgetChannel,
  nativeConnectProbe,
  nativeConnectRefresh,
  nativeConnectSnapshot,
} from './connectNative';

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

/**
 * Adds a public Telegram channel strictly on THIS user's device using the stateless mirror.
 * Never pushes the user's channel subscriptions to any shared relay list.
 */
export const connectAddChannel = async (
  url: string,
  identity: LocalIdentity,
  username: string,
): Promise<{ ok: true; channel: ConnectChannel; posts: ConnectPost[] }> => {
  const clean = username.trim().replace(/^@/, '').toLowerCase();
  if (nativeBridge()) {
    const added = await nativeConnectAdd(base(url), clean, identity.id);
    return { ok: true, channel: added.channel, posts: added.posts };
  }
  const resolvedBase = activeConnectBase(url);
  const [version, mirror] = await Promise.all([
    detectConnectWorkerVersion(resolvedBase),
    connectFetchMirror(resolvedBase, clean),
  ]);
  const avatars = resolveChannelAvatars(resolvedBase, { username: clean, avatarUrl: mirror.avatarUrl }, version);
  const posts = (workerSupportsMediaProxy(version)
    ? mirror.posts.map((post) => withProxiedMedia(resolvedBase, post))
    : mirror.posts).map((post) => ({
    ...post,
    id: String(post.externalId || post.id),
    externalId: String(post.externalId || post.id),
    channelId: `tg_${clean}`,
  }));
  const channel: ConnectChannel = {
    id: `tg_${clean}`,
    username: clean,
    title: mirror.title && mirror.title !== `@${clean}` ? mirror.title : `@${clean}`,
    status: 'active',
    lastSyncAt: Date.now(),
    postCount: posts.length,
    avatarUrl: avatars.avatarUrl,
    fallbackAvatarUrl: avatars.fallbackAvatarUrl,
    subscribers: mirror.subscribers,
    route: mirror.route,
  };
  return { ok: true, channel, posts };
};

export const connectForgetLocalChannel = (channelId: string, identityId?: string) => {
  if (nativeBridge()) nativeConnectForgetChannel(channelId, identityId);
};

export const connectProbeRoutes = (url: string, username = 'telegram') => nativeBridge() ? nativeConnectProbe(base(url), username).then((routes) => ({ ok: true as const, channel: username, routes })) : request<{ ok: true; channel: string; routes: ConnectRouteProbe[] }>(url, `/api/v1/connect/routes?username=${encodeURIComponent(username)}`);
export const connectFetchMirror = (url: string, username: string, route?: string) => request<{ ok: true; title: string; subscribers?: number; avatarUrl?: string; route?: string; posts: ConnectPost[] }>(url, `/api/v1/connect/mirror?username=${encodeURIComponent(username)}${route ? `&route=${encodeURIComponent(route)}` : ''}`);
export const connectFetchConfigs = (url: string, channel: string) => nativeBridge() ? nativeConnectConfigs(base(url), channel) : request<{ ok: true; channel: string; route?: string; links: ConnectDiscoveredLink[] }>(url, `/api/v1/connect/configs?channel=${encodeURIComponent(channel)}`);

/** Refresh one locally subscribed Telegram channel via stateless mirror without touching shared channel storage. */
export async function connectRefreshChannel(
  url: string,
  identity: LocalIdentity,
  channelId: string,
): Promise<{ posts: ConnectPost[]; subscribers?: number; route?: string; title?: string; avatarUrl?: string }> {
  if (nativeBridge()) return nativeConnectRefresh(base(url), channelId, identity.id);
  const username = channelId.replace(/^tg_/i, '');
  const resolvedBase = activeConnectBase(url);
  const [version, mirror] = await Promise.all([
    detectConnectWorkerVersion(resolvedBase),
    connectFetchMirror(resolvedBase, username).catch(() => null),
  ]);
  if (!mirror) throw new Error('دریافت کانال از تمام مسیرها ممکن نشد.');
  const posts = (workerSupportsMediaProxy(version)
    ? mirror.posts.map((post) => withProxiedMedia(resolvedBase, post))
    : mirror.posts).map((post) => ({
    ...post,
    id: String(post.externalId || post.id),
    externalId: String(post.externalId || post.id),
    channelId: `tg_${username}`,
  }));
  return {
    posts,
    subscribers: mirror.subscribers,
    route: mirror.route,
    title: mirror.title,
    avatarUrl: mirror.avatarUrl,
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

/**
 * Refreshes ONLY the Telegram channels already subscribed on THIS device.
 * Never fetches or exposes channels added by other users on the Worker.
 */
export async function connectListSnapshot(
  url: string,
  ownedChannels: ConnectChannel[] = [],
  identityId?: string,
): Promise<ConnectSnapshot> {
  if (nativeBridge()) return nativeConnectSnapshot(base(url), identityId, ownedChannels);
  const resolvedBase = activeConnectBase(url);
  const [version, statusResponse] = await Promise.all([
    detectConnectWorkerVersion(resolvedBase),
    connectStatus(resolvedBase),
  ]);
  if (!ownedChannels.length) {
    return {
      status: statusResponse.status,
      channels: [],
      workerVersion: version || undefined,
      workerOutdated: Boolean(version && !workerSupportsMediaProxy(version)),
      posts: {},
    };
  }
  const useMediaProxy = workerSupportsMediaProxy(version);
  const entries = await Promise.all(ownedChannels.map(async (channel) => {
    const mirror = await connectFetchMirror(resolvedBase, channel.username).catch(() => null);
    return [channel, mirror] as const;
  }));
  const channels = entries.map(([channel, mirror]) => {
    if (!mirror) return channel;
    const avatars = resolveChannelAvatars(resolvedBase, {
      username: channel.username,
      avatarUrl: mirror.avatarUrl || channel.avatarUrl,
    }, version);
    const displayTitle = mirror.title && mirror.title !== `@${channel.username}`
      ? mirror.title
      : channel.title;
    return {
      ...channel,
      status: 'active' as const,
      lastSyncAt: Date.now(),
      postCount: mirror.posts.length,
      title: displayTitle,
      avatarUrl: avatars.avatarUrl,
      fallbackAvatarUrl: avatars.fallbackAvatarUrl,
      subscribers: mirror.subscribers ?? channel.subscribers,
      route: mirror.route ?? channel.route,
    };
  });
  return {
    status: statusResponse.status,
    channels,
    workerVersion: version || undefined,
    workerOutdated: Boolean(version && !workerSupportsMediaProxy(version)),
    posts: Object.fromEntries(
      entries
        .filter(([, mirror]) => Boolean(mirror))
        .map(([channel, mirror]) => {
          const normalized = (mirror!.posts || []).map((post) => ({
            ...post,
            id: String(post.externalId || post.id),
            externalId: String(post.externalId || post.id),
            channelId: channel.id,
          }));
          return [
            channel.id,
            useMediaProxy ? normalized.map((p) => withProxiedMedia(resolvedBase, p)) : normalized,
          ];
        }),
    ),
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
