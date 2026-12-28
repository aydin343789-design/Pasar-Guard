/**
 * Official Meta Instagram Graph API (v21.0) Bridge & Safe Media Stream Proxy.
 * Zero scraping, zero password storage, zero token persistence on disk.
 * Tokens are accepted strictly per-request via Authorization: Bearer header.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';

const IG_GRAPH_BASE = 'https://graph.instagram.com/v21.0';
const ALLOWED_MEDIA_SUFFIXES = ['.cdninstagram.com', '.fbcdn.net'];
const TOKEN_FORMAT_RE = /^[A-Za-z0-9._|-]{24,512}$/;
const NUMERIC_ID_RE = /^\d{3,32}$/;

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!TOKEN_FORMAT_RE.test(token)) return null;
  return token;
}

export function isAllowedInstagramMediaUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    // Block raw IP literals (IPv4/IPv6), localhost, link-local, etc.
    if (net.isIP(host) !== 0 || host === 'localhost') return false;
    return ALLOWED_MEDIA_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export interface IgErrorResult {
  ok: false;
  status: number;
  code: string;
  message: string;
}

async function igGraphGet<T>(path: string, token: string): Promise<{ ok: true; data: T } | IgErrorResult> {
  try {
    const res = await fetch(`${IG_GRAPH_BASE}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { ok: false, status: 502, code: 'BAD_UPSTREAM_JSON', message: 'پاسخ نامعتبر از سرور رسمی اینستاگرام.' };
    }
    if (!res.ok) {
      const errObj = (json.error as { message?: string; code?: number; type?: string } | undefined) || {};
      return {
        ok: false,
        status: res.status === 401 ? 401 : res.status === 403 ? 403 : 502,
        code: String(errObj.type || errObj.code || 'IG_API_ERROR'),
        message: String(errObj.message || 'خطا در ارتباط با API رسمی اینستاگرام.'),
      };
    }
    return { ok: true, data: json as T };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_UNREACHABLE',
      message: 'سرور پل نتوانست به graph.instagram.com متصل شود.',
    };
  }
}

export async function fetchInstagramProfile(token: string) {
  return igGraphGet<{
    id: string;
    username: string;
    name?: string;
    account_type?: string;
    media_count?: number;
    profile_picture_url?: string;
  }>('/me?fields=id,username,name,account_type,media_count,profile_picture_url', token);
}

export async function fetchInstagramMediaFeed(token: string, limit = 20) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  return igGraphGet<{
    data?: Array<{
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
    }>;
  }>(
    `/me/media?fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=${safeLimit}`,
    token
  );
}

export async function fetchInstagramStories(token: string, userId: string) {
  if (!NUMERIC_ID_RE.test(userId)) {
    return { ok: false as const, status: 400, code: 'INVALID_USER_ID', message: 'شناسه حساب اینستاگرام نامعتبر است.' };
  }
  return igGraphGet<{
    data?: Array<{
      id: string;
      media_type?: 'IMAGE' | 'VIDEO';
      media_url?: string;
      thumbnail_url?: string;
      permalink?: string;
      timestamp?: string;
    }>;
  }>(`/${userId}/stories?fields=id,media_type,media_url,thumbnail_url,permalink,timestamp`, token);
}

export async function fetchInstagramConversations(token: string, limit = 15) {
  const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
  return igGraphGet<{
    data?: Array<{
      id: string;
      updated_time?: string;
      participants?: { data?: Array<{ id: string; username?: string; name?: string }> };
      messages?: {
        data?: Array<{
          id: string;
          message?: string;
          created_time?: string;
          from?: { id: string; username?: string };
        }>;
      };
    }>;
  }>(
    `/me/conversations?platform=instagram&fields=id,updated_time,participants,messages.limit(20){id,message,from,created_time}&limit=${safeLimit}`,
    token
  );
}

export async function sendInstagramDirectMessage(token: string, recipientId: string, text: string) {
  if (!NUMERIC_ID_RE.test(recipientId)) {
    return { ok: false as const, status: 400, code: 'INVALID_RECIPIENT', message: 'شناسه گیرنده نامعتبر است.' };
  }
  const cleanText = text.trim().slice(0, 1000);
  if (!cleanText) {
    return { ok: false as const, status: 400, code: 'EMPTY_MESSAGE', message: 'متن پیام نمی‌تواند خالی باشد.' };
  }
  try {
    const res = await fetch(`${IG_GRAPH_BASE}/me/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text: cleanText },
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = (json.error as { message?: string; type?: string } | undefined) || {};
      return {
        ok: false as const,
        status: res.status === 401 ? 401 : res.status === 403 ? 403 : 502,
        code: String(errObj.type || 'IG_SEND_ERROR'),
        message: String(errObj.message || 'ارسال دایرکت ناموفق بود (دسترسی instagram_manage_messages لازم است).'),
      };
    }
    return { ok: true as const, data: json };
  } catch {
    return { ok: false as const, status: 502, code: 'UPSTREAM_UNREACHABLE', message: 'عدم دسترسی به API رسمی اینستاگرام.' };
  }
}

/** Fetches allowed Instagram CDN media safely with manual redirect validation. */
export async function fetchAllowedInstagramMedia(
  initialUrl: string,
  rangeHeader?: string
): Promise<Response | null> {
  let current = initialUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isAllowedInstagramMediaUrl(current)) return null;
    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (compatible; IranBridge/1.0)',
    };
    if (rangeHeader) headers.Range = rangeHeader;
    const upstream = await fetch(current, {
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      const nextLoc = upstream.headers.get('location');
      if (!nextLoc) return null;
      current = new URL(nextLoc, current).toString();
      continue;
    }
    return upstream;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Real Meta-free Bridge: Public RSS / Atom / JSON Feed (strict SSRF protection)
// ---------------------------------------------------------------------------

const MAX_RSS_BYTES = 2 * 1024 * 1024;
const BLOCKED_HOST_SUFFIXES = ['.local', '.localhost', '.internal', '.home', '.arpa'];

export interface FeedMediaItem {
  id: string;
  caption?: string;
  media_type?: 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';
  media_product_type?: 'REELS' | 'FEED' | 'STORY';
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast & reserved
  return false;
}

export function isSafePublicIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) return !isPrivateOrReservedIpv4(ip);
  if (kind === 6) {
    if (ip === '::' || ip === '::1') return false;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return false; // unique local
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return false; // link-local
    if (ip.startsWith('ff')) return false; // multicast
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
    if (mapped) return !isPrivateOrReservedIpv4(mapped[1]);
    return true;
  }
  return false;
}

async function resolveAndValidatePublicUrl(raw: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || net.isIP(host) !== 0) return null;
  if (BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return null;
  try {
    const records = await dnsLookup(host, { all: true, verbatim: true });
    if (!records.length) return null;
    if (records.some((r) => !isSafePublicIp(r.address))) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isInteger(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isInteger(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function safeHttpsOrEmpty(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = decodeXmlEntities(raw.trim());
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function extractTagContent(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = re.exec(block);
  return m ? decodeXmlEntities(m[1].trim()) : '';
}

function extractAttrUrl(tagText: string, attrName: string): string | undefined {
  const re = new RegExp(`${attrName}=["']([^"']+)["']`, 'i');
  const m = re.exec(tagText);
  return m ? safeHttpsOrEmpty(m[1]) : undefined;
}

function parseMediaFromHtml(html: string): { mediaUrl?: string; mediaType?: 'IMAGE' | 'VIDEO' } {
  const videoMatch = /<video[^>]+src=["'](https:\/\/[^"']+)["']/i.exec(html)
    || /<source[^>]+src=["'](https:\/\/[^"']+\.(?:mp4|webm|mov)[^"']*)["']/i.exec(html);
  if (videoMatch) {
    const url = safeHttpsOrEmpty(videoMatch[1]);
    if (url) return { mediaUrl: url, mediaType: 'VIDEO' };
  }
  const imgMatch = /<img[^>]+src=["'](https:\/\/[^"']+)["']/i.exec(html);
  if (imgMatch) {
    const url = safeHttpsOrEmpty(imgMatch[1]);
    if (url) return { mediaUrl: url, mediaType: 'IMAGE' };
  }
  return {};
}

export function parseFeedToIgItems(body: string, contentType = ''): { feedTitle: string; items: FeedMediaItem[] } {
  const trimmed = body.trim();
  // 1) JSON Feed 1.0 / 1.1
  if (trimmed.startsWith('{') || contentType.includes('json')) {
    try {
      const json = JSON.parse(trimmed) as {
        title?: string;
        items?: Array<{
          id?: string;
          url?: string;
          external_url?: string;
          title?: string;
          content_text?: string;
          content_html?: string;
          summary?: string;
          image?: string;
          banner_image?: string;
          date_published?: string;
          attachments?: Array<{ url?: string; mime_type?: string }>;
        }>;
      };
      const items: FeedMediaItem[] = (Array.isArray(json.items) ? json.items : []).slice(0, 30).map((it, idx) => {
        const videoAtt = it.attachments?.find((a) => String(a.mime_type || '').startsWith('video/') && a.url);
        const imgAtt = it.attachments?.find((a) => String(a.mime_type || '').startsWith('image/') && a.url);
        const htmlMedia = parseMediaFromHtml(it.content_html || '');
        const rawMedia = videoAtt?.url || imgAtt?.url || it.image || it.banner_image || htmlMedia.mediaUrl;
        const mediaUrl = safeHttpsOrEmpty(rawMedia);
        const isVideo = Boolean(videoAtt?.url) || htmlMedia.mediaType === 'VIDEO' || Boolean(mediaUrl && /\.(mp4|webm|mov)(?:\?|$)/i.test(mediaUrl));
        const permalink = safeHttpsOrEmpty(it.url || it.external_url);
        const caption = stripTags(it.content_text || it.summary || it.content_html || it.title || '').slice(0, 600);
        return {
          id: String(it.id || permalink || `feed-${idx}`),
          caption: caption || 'پست بدون کپشن',
          media_type: isVideo ? 'VIDEO' : 'IMAGE',
          media_product_type: permalink && /\/reel\//i.test(permalink) ? 'REELS' : 'FEED',
          media_url: mediaUrl,
          thumbnail_url: safeHttpsOrEmpty(it.image || it.banner_image),
          permalink,
          timestamp: it.date_published,
        };
      });
      return { feedTitle: stripTags(String(json.title || 'فید اینستاگرام')).slice(0, 120), items };
    } catch {
      return { feedTitle: '', items: [] };
    }
  }

  // 2) RSS 2.0 or Atom XML (pure regex — zero XXE entity expansion)
  const isAtom = /<entry[\s>]/i.test(trimmed) && !/<item[\s>]/i.test(trimmed);
  const channelTitleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(trimmed);
  const feedTitle = channelTitleMatch ? stripTags(channelTitleMatch[1]).slice(0, 120) : 'فید اینستاگرام';
  const blocks = isAtom
    ? trimmed.split(/<entry(?:\s[^>]*)?>/i).slice(1).map((b) => b.split(/<\/entry>/i)[0] || '')
    : trimmed.split(/<item(?:\s[^>]*)?>/i).slice(1).map((b) => b.split(/<\/item>/i)[0] || '');

  const items: FeedMediaItem[] = blocks.slice(0, 30).map((block, idx) => {
    const title = stripTags(extractTagContent(block, 'title'));
    const rawDesc = extractTagContent(block, 'content:encoded')
      || extractTagContent(block, 'content')
      || extractTagContent(block, 'description')
      || extractTagContent(block, 'summary');
    const caption = stripTags(rawDesc || title).slice(0, 600) || 'پست بدون کپشن';
    const guid = stripTags(extractTagContent(block, 'guid') || extractTagContent(block, 'id'));
    const pubDate = stripTags(extractTagContent(block, 'pubDate') || extractTagContent(block, 'published') || extractTagContent(block, 'updated'));

    let permalink: string | undefined;
    const linkTagText = extractTagContent(block, 'link');
    if (linkTagText) permalink = safeHttpsOrEmpty(linkTagText);
    if (!permalink) {
      const linkAttrMatch = /<link\b[^>]*rel=["']alternate["'][^>]*>/i.exec(block) || /<link\b[^>]*>/i.exec(block);
      if (linkAttrMatch) permalink = extractAttrUrl(linkAttrMatch[0], 'href');
    }

    let mediaUrl: string | undefined;
    let thumbnailUrl: string | undefined;
    let isVideo = false;

    const encMatch = /<enclosure\b[^>]*>/i.exec(block);
    if (encMatch) {
      const url = extractAttrUrl(encMatch[0], 'url');
      if (url) {
        mediaUrl = url;
        isVideo = /type=["']video\//i.test(encMatch[0]) || /\.(mp4|webm|mov)(?:\?|$)/i.test(url);
      }
    }
    const mediaContentMatch = /<media:content\b[^>]*>/i.exec(block);
    if (!mediaUrl && mediaContentMatch) {
      const url = extractAttrUrl(mediaContentMatch[0], 'url');
      if (url) {
        mediaUrl = url;
        isVideo = /type=["']video\//i.test(mediaContentMatch[0]) || /medium=["']video["']/i.test(mediaContentMatch[0]) || /\.(mp4|webm|mov)(?:\?|$)/i.test(url);
      }
    }
    const thumbMatch = /<media:thumbnail\b[^>]*>/i.exec(block);
    if (thumbMatch) thumbnailUrl = extractAttrUrl(thumbMatch[0], 'url');

    if (!mediaUrl) {
      const parsedHtml = parseMediaFromHtml(rawDesc);
      mediaUrl = parsedHtml.mediaUrl;
      if (parsedHtml.mediaType === 'VIDEO') isVideo = true;
    }

    return {
      id: guid || permalink || `rss-${idx}`,
      caption,
      media_type: isVideo ? 'VIDEO' : 'IMAGE',
      media_product_type: permalink && /\/reel\//i.test(permalink) ? 'REELS' : 'FEED',
      media_url: mediaUrl,
      thumbnail_url: thumbnailUrl,
      permalink,
      timestamp: pubDate || undefined,
    };
  });

  return { feedTitle, items };
}

export async function fetchInstagramRssFeed(
  initialUrl: string
): Promise<{ ok: true; feedTitle: string; items: FeedMediaItem[] } | IgErrorResult> {
  let current = initialUrl.trim();
  for (let hop = 0; hop < 4; hop += 1) {
    const validated = await resolveAndValidatePublicUrl(current);
    if (!validated) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FEED_URL',
        message: 'آدرس فید باید یک نشانی عمومی HTTPS معتبر باشد.',
      };
    }
    try {
      const upstream = await fetch(validated.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PasargadFeedBridge/1.0)',
          Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, application/json, text/xml;q=0.9',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const nextLoc = upstream.headers.get('location');
        if (!nextLoc) {
          return { ok: false, status: 502, code: 'BAD_REDIRECT', message: 'تغییر مسیر نامعتبر از سرور فید.' };
        }
        current = new URL(nextLoc, validated).toString();
        continue;
      }
      if (!upstream.ok) {
        return { ok: false, status: 502, code: 'FEED_HTTP_ERROR', message: `سرور فید پاسخ ناموفق برگرداند (${upstream.status}).` };
      }
      const declaredLen = Number(upstream.headers.get('content-length') || 0);
      if (declaredLen > MAX_RSS_BYTES) {
        return { ok: false, status: 413, code: 'FEED_TOO_LARGE', message: 'حجم فید بیش از حد مجاز (۲ مگابایت) است.' };
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length > MAX_RSS_BYTES) {
        return { ok: false, status: 413, code: 'FEED_TOO_LARGE', message: 'حجم فید بیش از حد مجاز (۲ مگابایت) است.' };
      }
      const parsed = parseFeedToIgItems(buf.toString('utf8'), upstream.headers.get('content-type') || '');
      if (parsed.items.length === 0) {
        return { ok: false, status: 422, code: 'EMPTY_FEED', message: 'آیتم معتبری در این فید RSS یا JSON یافت نشد.' };
      }
      return { ok: true, feedTitle: parsed.feedTitle, items: parsed.items };
    } catch {
      return { ok: false, status: 502, code: 'FEED_UNREACHABLE', message: 'سرور پل نتوانست به آدرس فید متصل شود.' };
    }
  }
  return { ok: false, status: 502, code: 'TOO_MANY_REDIRECTS', message: 'تعداد تغییر مسیرهای آدرس فید بیش از حد مجاز است.' };
}
