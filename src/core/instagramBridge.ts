/**
 * Client wrapper for the real server-side Instagram Graph API bridge.
 * User Access Tokens are passed ONLY via Authorization: Bearer header
 * and kept strictly in React memory (never persisted to localStorage).
 */
export interface IgProfile {
  id: string;
  username: string;
  name?: string;
  account_type?: string;
  media_count?: number;
  profile_picture_url?: string;
}

export interface IgMediaItem {
  id: string;
  caption?: string;
  media_type?: 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';
  media_product_type?: 'REELS' | 'FEED' | 'STORY';
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
}

export interface IgStoryItem {
  id: string;
  media_type?: 'IMAGE' | 'VIDEO';
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
}

export interface IgConversationMessage {
  id: string;
  message?: string;
  created_time?: string;
  from?: { id: string; username?: string };
}

export interface IgConversation {
  id: string;
  updated_time?: string;
  participants?: { data?: Array<{ id: string; username?: string; name?: string }> };
  messages?: { data?: IgConversationMessage[] };
}

export function proxyIgMediaUrl(rawUrl: string | undefined, baseUrl: string): string {
  if (!rawUrl || !baseUrl) return '';
  return `${baseUrl.replace(/\\/+$/, '')}/api/v1/instagram/media?url=${encodeURIComponent(rawUrl)}`;
}

async function igFetch<T>(baseUrl: string, path: string, token: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${baseUrl.replace(/\\/+$/, '')}${path}`, {
      ...init,
      headers: {
        ...(init?.headers || {}),
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string } & T;
    if (!res.ok || json.ok === false) {
      return { ok: false, error: json.message || json.error || `خطای سرور (${res.status})` };
    }
    return { ok: true, data: json };
  } catch {
    return { ok: false, error: 'ارتباط با سرور پل اینستاگرام برقرار نشد.' };
  }
}

export async function igLoadProfile(baseUrl: string, token: string) {
  return igFetch<{ profile: IgProfile }>(baseUrl, '/api/v1/instagram/profile', token);
}

export async function igLoadFeed(baseUrl: string, token: string, limit = 20) {
  return igFetch<{ items: IgMediaItem[] }>(baseUrl, `/api/v1/instagram/media-feed?limit=${limit}`, token);
}

export async function igLoadStories(baseUrl: string, token: string, userId: string) {
  return igFetch<{ items: IgStoryItem[] }>(baseUrl, `/api/v1/instagram/stories?userId=${encodeURIComponent(userId)}`, token);
}

export async function igLoadConversations(baseUrl: string, token: string) {
  return igFetch<{ conversations: IgConversation[] }>(baseUrl, '/api/v1/instagram/conversations', token);
}

export async function igSendMessage(baseUrl: string, token: string, recipientId: string, text: string) {
  return igFetch<{ ok: true }>(baseUrl, '/api/v1/instagram/messages/send', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipientId, text }),
  });
}

function isInstagramCdnUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h.endsWith('.cdninstagram.com') || h.endsWith('.fbcdn.net');
  } catch {
    return false;
  }
}

export function resolveBridgeMediaUrl(rawUrl: string | undefined, baseUrl: string, source: 'meta' | 'rss' | 'telegram' = 'meta'): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('/api/')) return rawUrl;
  if (source === 'meta' || isInstagramCdnUrl(rawUrl)) return proxyIgMediaUrl(rawUrl, baseUrl);
  if (source === 'telegram') return `/api/v1/connect/media?url=${encodeURIComponent(rawUrl)}`;
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export function sanitizeExternalLink(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.toString();
  } catch {
    return '';
  }
}

export async function igLoadRssFeed(
  feedUrl: string,
  baseUrl: string
): Promise<{ ok: true; title: string; items: IgMediaItem[] } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${baseUrl.replace(/\\/+$/, '')}/api/v1/instagram/rss-feed?url=${encodeURIComponent(feedUrl.trim())}`, {
      cache: 'no-store',
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      feedTitle?: string;
      items?: IgMediaItem[];
      message?: string;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.message || json.error || `خطای سرور (${res.status})` };
    }
    return {
      ok: true,
      title: json.feedTitle || 'فید اینستاگرام',
      items: Array.isArray(json.items) ? json.items : [],
    };
  } catch {
    return { ok: false, error: 'ارتباط با سرور پل برای دریافت فید برقرار نشد.' };
  }
}

export async function igLoadTelegramMirrorFeed(
  rawUsername: string,
  baseUrl: string
): Promise<{ ok: true; title: string; username: string; items: IgMediaItem[] } | { ok: false; error: string }> {
  const username = rawUsername
    .trim()
    .replace(/^https?:\/\/(?:t\.me|telegram\.me)\/(?:s\/)?/i, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '');
  if (!/^[A-Za-z0-9_]{4,64}$/.test(username)) {
    return { ok: false, error: 'شناسه کانال عمومی تلگرام معتبر نیست (مثال: @my_channel).' };
  }
  try {
    const res = await fetch(`${baseUrl.replace(/\\/+$/, '')}/api/v1/connect/mirror?username=${encodeURIComponent(username)}`, {
      cache: 'no-store',
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      title?: string;
      message?: string;
      error?: string;
      posts?: Array<{
        id: string;
        text?: string;
        caption?: string;
        link?: string;
        publishedAt?: number;
        media?: Array<{ kind?: string; url?: string; poster?: string }>;
      }>;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.message || json.error || `دریافت کانال تلگرام ناموفق بود (${res.status}).` };
    }
    const posts = Array.isArray(json.posts) ? [...json.posts].reverse() : [];
    const items: IgMediaItem[] = posts.map((p) => {
      const firstMedia = p.media?.find((m) => m.url);
      const isVideo = firstMedia?.kind === 'video' || Boolean(firstMedia?.url && /\.(mp4|webm|mov)(?:\?|$)/i.test(firstMedia.url));
      const caption = (p.caption || p.text || '').trim() || 'پست بدون کپشن';
      return {
        id: String(p.id),
        caption,
        media_type: isVideo ? 'VIDEO' : 'IMAGE',
        media_product_type: isVideo ? 'REELS' : 'FEED',
        media_url: firstMedia?.url,
        thumbnail_url: firstMedia?.poster,
        permalink: p.link,
        timestamp: p.publishedAt ? new Date(p.publishedAt).toISOString() : undefined,
      };
    });
    return { ok: true, title: json.title || `@${username}`, username, items };
  } catch {
    return { ok: false, error: 'ارتباط با سرور پل برای دریافت کانال تلگرام برقرار نشد.' };
  }
}
