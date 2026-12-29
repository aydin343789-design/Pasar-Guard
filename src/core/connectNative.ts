/**
 * Telegram Connect for the Android app: the phone reads public channel pages
 * itself (no VPN) using Google fronting and other routes, falling back to the
 * cloud relay. Media is streamed by the native /_pg_media proxy.
 */
import { nativeBridge } from './native';
import { parseTelegramWidgetHtml, TELEGRAM_CHANNEL_ID_RE, type PublicMirrorResult, type PublicTelegramPost } from './telegramParse';
import { readConnectSnapshot } from './connectChat';
import type {
  ConnectChannel,
  ConnectDiscoveredLink,
  ConnectMedia,
  ConnectPost,
  ConnectRouteProbe,
  ConnectSnapshot,
} from './connect';

const QUERY = '?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';
const MIRROR_HOST = 't-me.translate.goog';
const CHANNELS_KEY = 'pasargad_native_channels_v2';
const channelsKey = (identityId?: string) => (identityId ? `${CHANNELS_KEY}:${identityId}` : CHANNELS_KEY);
const BEST_ROUTE_KEY = 'pasargad_native_best_route_v1';
const STAGGER_MS = 2500;

interface DeviceRoute {
  id: string;
  url: (u: string) => string;
  headers?: Record<string, string>;
  ip?: string;
}

const DEVICE_ROUTES: DeviceRoute[] = [
  { id: 'google-fronted', url: (u) => `https://www.google.com/s/${u}${QUERY}`, headers: { Host: MIRROR_HOST } },
  { id: 'google-edge', url: (u) => `https://www.google.com/s/${u}${QUERY}`, headers: { Host: MIRROR_HOST }, ip: '216.239.38.120' },
  { id: 'google-maps', url: (u) => `https://maps.google.com/s/${u}${QUERY}`, headers: { Host: MIRROR_HOST } },
  { id: 'google-translate', url: (u) => `https://${MIRROR_HOST}/s/${u}${QUERY}` },
  { id: 'direct-tme', url: (u) => `https://t.me/s/${u}` },
];

function normalizeUsername(raw: string): string {
  const username = raw.trim().replace(/^@/, '').toLowerCase();
  if (!TELEGRAM_CHANNEL_ID_RE.test(username)) throw new Error('شناسهٔ کانال عمومی نامعتبر است.');
  return username;
}

async function fetchRoute(route: DeviceRoute, username: string, timeoutMs = 12000): Promise<PublicMirrorResult> {
  const bridge = nativeBridge();
  if (!bridge) throw new Error('native_unavailable');
  const response = await bridge.request({
    url: route.url(username),
    headers: { 'Accept-Language': 'fa,en;q=0.8', ...(route.headers || {}) },
    ip: route.ip,
    timeoutMs,
    followRedirects: route.id === 'direct-tme',
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`${route.id}_http_${response.status}`);
  if (!/tgme_widget_message|tgme_page_title|tgme_channel_info/i.test(response.data)) throw new Error(`${route.id}_not_telegram`);
  return parseTelegramWidgetHtml(response.data, username, route.id);
}

async function fetchViaRelay(cloudUrl: string, username: string): Promise<PublicMirrorResult> {
  const bridge = nativeBridge();
  if (!bridge || !cloudUrl) throw new Error('relay_unavailable');
  const response = await bridge.request({ url: `${cloudUrl}/api/v1/connect/mirror?username=${encodeURIComponent(username)}`, timeoutMs: 15000 });
  const data = JSON.parse(response.data) as PublicMirrorResult & { ok?: boolean };
  if (!data.ok || !Array.isArray(data.posts)) throw new Error('relay_failed');
  return { ...data, route: data.route || 'relay', posts: data.posts.map((p) => ({ ...p, externalId: p.externalId || p.id, channelId: `tg_${username}` })) };
}

/** Start the best route first and add another every few seconds until one answers. */
function raceRoutes(username: string, cloudUrl: string): Promise<PublicMirrorResult> {
  const preferred = localStorage.getItem(BEST_ROUTE_KEY);
  const attempts = [
    ...DEVICE_ROUTES.map((route) => ({ id: route.id, run: () => fetchRoute(route, username) })),
    { id: 'relay', run: () => fetchViaRelay(cloudUrl, username) },
  ].sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));

  return new Promise((resolve, reject) => {
    let next = 0;
    let pending = 0;
    let done = false;
    let timer: number | undefined;
    const failures: string[] = [];
    const start = () => {
      window.clearTimeout(timer);
      if (done || next >= attempts.length) return;
      const attempt = attempts[next];
      next += 1;
      pending += 1;
      attempt.run().then(
        (result) => {
          pending -= 1;
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          localStorage.setItem(BEST_ROUTE_KEY, attempt.id);
          resolve(result);
        },
        (error) => {
          pending -= 1;
          failures.push(`${attempt.id}: ${String((error as Error)?.message || error).slice(0, 140)}`);
          if (done) return;
          if (next < attempts.length) start();
          else if (!pending) {
            done = true;
            reject(new Error(failures.join(' | ') || 'all_routes_failed'));
          }
        },
      );
      if (next < attempts.length) timer = window.setTimeout(start, STAGGER_MS);
    };
    start();
  });
}

function mediaUrl(url: string | undefined, cloudUrl: string): string | undefined {
  if (!url || !/^https:\/\/(cdn\d*\.telesco\.pe|t\.me\/i\/userpic)\//i.test(url)) return url;
  const relay = cloudUrl ? `&r=${encodeURIComponent(cloudUrl)}` : '';
  return `${window.location.origin}/_pg_media?u=${encodeURIComponent(url)}${relay}`;
}

function toConnectPosts(posts: PublicTelegramPost[], username: string, cloudUrl: string): ConnectPost[] {
  return posts.map((post) => ({
    ...post,
    id: String(post.externalId || post.id),
    externalId: String(post.externalId || post.id),
    channelId: `tg_${username}`,
    media: (post.media || []).map((item) => ({
      ...item,
      kind: item.kind as ConnectMedia['kind'],
      url: mediaUrl(item.url, cloudUrl),
      poster: mediaUrl(item.poster, cloudUrl),
    })),
  }));
}

function savedChannels(identityId?: string): ConnectChannel[] {
  try {
    const value = JSON.parse(localStorage.getItem(channelsKey(identityId)) || '[]') as ConnectChannel[];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function saveChannel(channel: ConnectChannel, identityId?: string) {
  const list = savedChannels(identityId).filter((c) => c.id !== channel.id);
  localStorage.setItem(channelsKey(identityId), JSON.stringify([channel, ...list].slice(0, 80)));
}

export function nativeConnectForgetChannel(channelId: string, identityId?: string) {
  try {
    const list = savedChannels(identityId).filter((c) => c.id !== channelId);
    localStorage.setItem(channelsKey(identityId), JSON.stringify(list));
  } catch { /* ignore */ }
}

function channelFrom(username: string, data: PublicMirrorResult, cloudUrl: string, previous?: ConnectChannel): ConnectChannel {
  const avatarRelay = cloudUrl
    ? `${cloudUrl.replace(/\/+$/, '')}/api/v1/connect/avatar/${encodeURIComponent(username)}`
    : undefined;
  return {
    ...(previous || {}),
    id: `tg_${username}`,
    username,
    title: data.title && data.title !== `@${username}` ? data.title : previous?.title || `@${username}`,
    status: 'active',
    postCount: data.posts.length,
    subscribers: data.subscribers ?? previous?.subscribers,
    // Do not point Android WebView at the nonexistent local /_pg_media avatar
    // path; the Worker proxy returns image bytes and has the CORS contract.
    avatarUrl: avatarRelay || mediaUrl(data.avatarUrl, cloudUrl) || previous?.avatarUrl,
    route: data.route,
    lastSyncAt: Date.now(),
  };
}

export async function nativeConnectRefresh(cloudUrl: string, channelId: string, identityId?: string) {
  const username = normalizeUsername(channelId.replace(/^tg_/i, ''));
  const data = await raceRoutes(username, cloudUrl);
  const channel = channelFrom(username, data, cloudUrl, savedChannels(identityId).find((c) => c.id === `tg_${username}`));
  saveChannel(channel, identityId);
  return {
    posts: toConnectPosts(data.posts, username, cloudUrl),
    subscribers: channel.subscribers,
    route: channel.route,
    title: channel.title,
    avatarUrl: channel.avatarUrl,
  };
}

export async function nativeConnectAdd(
  cloudUrl: string,
  rawUsername: string,
  identityId?: string,
): Promise<{ channel: ConnectChannel; posts: ConnectPost[] }> {
  const username = normalizeUsername(rawUsername);
  const data = await raceRoutes(username, cloudUrl).catch((error) => {
    const detail = String((error as Error)?.message || error || 'خطای نامشخص');
    throw new Error(`دریافت کانال ناموفق بود. جزئیات مسیرها: ${detail}`);
  });
  const channel = channelFrom(username, data, cloudUrl);
  saveChannel(channel, identityId);
  return { channel, posts: toConnectPosts(data.posts, username, cloudUrl) };
}

export async function nativeConnectSnapshot(
  cloudUrl: string,
  identityId?: string,
  ownedChannels: ConnectChannel[] = [],
): Promise<ConnectSnapshot> {
  const byId = new Map<string, ConnectChannel>();
  for (const channel of ownedChannels) byId.set(channel.id, channel);
  for (const channel of readConnectSnapshot(identityId)?.channels || []) byId.set(channel.id, { ...byId.get(channel.id), ...channel });
  for (const channel of savedChannels(identityId)) byId.set(channel.id, { ...byId.get(channel.id), ...channel });

  const channels = [...byId.values()];
  const posts: Record<string, ConnectPost[]> = {};
  let index = 0;
  const worker = async () => {
    while (index < channels.length) {
      const position = index;
      index += 1;
      const channel = channels[position];
      try {
        const refreshed = await nativeConnectRefresh(cloudUrl, channel.id, identityId);
        posts[channel.id] = refreshed.posts;
        channels[position] = {
          ...channel,
          title: refreshed.title || channel.title,
          avatarUrl: refreshed.avatarUrl || channel.avatarUrl,
          subscribers: refreshed.subscribers ?? channel.subscribers,
          route: refreshed.route || channel.route,
        };
      } catch (error) {
        // Preserve previously saved messages, but expose the actual refresh failure.
        const detail = String((error as Error)?.message || error || 'خطای نامشخص').slice(0, 500);
        const failed = { ...channel, status: 'error' as const, lastError: detail };
        channels[position] = failed;
        saveChannel(failed, identityId);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return {
    status: { enabled: true, source: 'device-fronting' },
    channels,
    posts,
    workerVersion: '1.3.0-device',
  };
}

export async function nativeConnectProbe(cloudUrl: string, rawUsername = 'telegram'): Promise<ConnectRouteProbe[]> {
  const username = normalizeUsername(rawUsername || 'telegram');
  const attempts = [
    ...DEVICE_ROUTES.map((route) => ({ id: route.id, run: () => fetchRoute(route, username, 9000) })),
    { id: 'relay', run: () => fetchViaRelay(cloudUrl, username) },
  ];
  const results = await Promise.all(attempts.map(async ({ id, run }) => {
    const started = performance.now();
    try {
      await run();
      return { id, ok: true, latencyMs: Math.max(1, Math.round(performance.now() - started)) };
    } catch (error) {
      return { id, ok: false, latencyMs: Math.max(1, Math.round(performance.now() - started)), error: String((error as Error)?.message || error).slice(0, 80) };
    }
  }));
  const sorted = results.sort((a, b) => (a.ok === b.ok ? a.latencyMs - b.latencyMs : a.ok ? -1 : 1));
  if (sorted[0]?.ok) localStorage.setItem(BEST_ROUTE_KEY, sorted[0].id);
  return sorted;
}

export async function nativeConnectConfigs(cloudUrl: string, rawUsername: string) {
  const username = normalizeUsername(rawUsername);
  const data = await raceRoutes(username, cloudUrl);
  const links: ConnectDiscoveredLink[] = [];
  const seen = new Set<string>();
  for (const post of data.posts) {
    for (let raw of `${post.text || ''}\n${post.caption || ''}`.match(/(?:vless|vmess|trojan|ss):\/\/[^\s<>"'`\\]+/gi) || []) {
      raw = raw.replace(/[),;]+$/g, '');
      if (seen.has(raw) || links.length >= 60) continue;
      seen.add(raw);
      links.push({ raw: raw.slice(0, 4096), source: `@${username}`, publishedAt: post.publishedAt });
    }
  }
  return { ok: true as const, channel: username, route: data.route, links };
}
