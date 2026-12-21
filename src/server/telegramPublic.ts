/**
 * Non-VPN public Telegram ingestion for Pasargad's server routes.
 *
 * Everything here uses plain HTTPS `fetch` directly to Telegram's public web
 * pages (`https://t.me/s/...`) or Google's public Translate mirror
 * (`https://t-me.translate.goog/s/...`). No SOCKS proxy, HTTP proxy, Xray,
 * Tor, Psiphon, WARP or any other filter-breaker tunnel is used or configured.
 */

export const TELEGRAM_CHANNEL_ID_RE = /^[A-Za-z0-9_]{4,64}$/;
export const TELEGRAM_MAX_POSTS = 100;
const GOOGLE_MIRROR_QUERY = '?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';

export interface PublicMediaItem {
  kind: string;
  url?: string;
  poster?: string;
  link?: string;
  duration?: string;
  name?: string;
  mime?: string;
  size?: number;
}

export interface PublicTelegramPost {
  id: string;
  externalId: string;
  channelId: string;
  text: string;
  caption: string;
  publishedAt: number;
  media: PublicMediaItem[];
  views?: string;
  forwardedFrom?: string;
  replyTo?: { author?: string; text?: string; url?: string };
  link: string;
}

export interface PublicMirrorResult {
  title: string;
  avatarUrl?: string;
  subscribers?: number;
  route: string;
  posts: PublicTelegramPost[];
}

interface TelegramRouteDef {
  id: string;
  url: (username: string) => string;
}

/**
 * Public non-VPN endpoints: Google Translate mirror domain + direct public t.me.
 */
const PUBLIC_ROUTES: TelegramRouteDef[] = [
  {
    id: 'google-fronted',
    url: (u) => `https://t-me.translate.goog/s/${encodeURIComponent(u)}${GOOGLE_MIRROR_QUERY}`,
  },
  {
    id: 'google-translate',
    url: (u) => `https://t-me.translate.goog/s/${encodeURIComponent(u)}?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en`,
  },
  {
    id: 'direct-tme',
    url: (u) => `https://t.me/s/${encodeURIComponent(u)}`,
  },
];

const TG_ENTITIES: Record<string, string> = {
  amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", nbsp: ' ',
  lrm: '\u200E', rlm: '\u200F', zwnj: '\u200C', zwj: '\u200D',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•',
  rlm2: '\u200F',
};

export function decodeHtmlEntities(str: string): string {
  return String(str || '').replace(/&([a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, (full, ent: string) => {
    const low = ent.toLowerCase();
    if (low in TG_ENTITIES) return TG_ENTITIES[low];
    if (low.startsWith('#x')) {
      const code = parseInt(low.slice(2), 16);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full; } catch { return full; }
    }
    if (low.startsWith('#')) {
      const code = parseInt(low.slice(1), 10);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full; } catch { return full; }
    }
    return full;
  });
}

function formatTelegramHtmlToText(rawHtml: string): string {
  if (!rawHtml) return '';
  let out = String(rawHtml);
  out = out.replace(/<i[^>]*class="[^"]*emoji[^"]*"[^>]*>\s*<b>([\s\S]*?)<\/b>\s*<\/i>/gi, '$1');
  out = out.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const code = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
    return `\n\`\`\`\n${code}\n\`\`\`\n`;
  });
  out = out.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
    const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''));
    return code.includes('\n') ? `\n\`\`\`\n${code}\n\`\`\`\n` : `\`${code}\``;
  });
  out = out.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const lines = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).split('\n');
    return '\n' + lines.map((l) => `> ${l.trim()}`).join('\n') + '\n';
  });
  out = out.replace(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, labelHtml: string) => {
    const cleanHref = decodeHtmlEntities(href)
      .replace(/^https?:\/\/t-me\.translate\.goog\//i, 'https://t.me/')
      .replace(/([?&])_x_tr_[^&#]*&?/gi, '$1')
      .replace(/[?&]$/g, '');
    const label = decodeHtmlEntities(labelHtml.replace(/<[^>]+>/g, '')).trim();
    if (!cleanHref.startsWith('http://') && !cleanHref.startsWith('https://')) return label;
    if (!label || label === cleanHref || label.replace(/^@/, '') === cleanHref.replace(/^https?:\/\/t\.me\//, '')) return label || cleanHref;
    if (cleanHref.startsWith('https://t.me/') && label.startsWith('@')) return label;
    return `[${label}](${cleanHref})`;
  });
  out = out.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div)>/gi, '\n');
  out = out.replace(/<(?:b|strong)(?:\s[^>]*)?>([\s\S]*?)<\/(?:b|strong)>/gi, (_m, inner: string) => {
    const t = inner.trim();
    return t && !t.includes('\n') ? `**${t}**` : t;
  });
  out = out.replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(decodeHtmlEntities(out))
    .replace(/\r\n|\r/g, '\n')
    .split(/(```[\s\S]*?```)/g)
    .map((seg) => seg.startsWith('```')
      ? seg
      : seg.split('\n').map((line) => line.replace(/^[ \t]+|[ \t]+$/g, '')).join('\n'))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripTelegramHtml(value: string): string {
  return String(value || '').replace(/<br\s*\/?>(?=.)/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

function parseCount(value: string): number | undefined {
  const m = /^([\d.,]+)\s*([KkMm]?)/.exec(String(value || '').trim());
  if (!m) return undefined;
  const base = Number(m[1].replace(/,/g, ''));
  const mult = { K: 1e3, M: 1e6 }[m[2].toUpperCase() as 'K' | 'M'] || 1;
  return Number.isFinite(base) ? Math.round(base * mult) : undefined;
}

function parseSize(value: string): number | undefined {
  const m = /([\d.]+)\s*(KB|MB|GB|B)/i.exec(String(value || ''));
  if (!m) return undefined;
  const mult: Record<string, number> = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
  return Math.round(Number(m[1]) * (mult[m[2].toUpperCase()] || 1));
}

export function cleanStoredTelegramText(raw: string): string {
  return decodeHtmlEntities(String(raw || ''))
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r\n|\r/g, '\n')
    .replace(/(?:n\/){2,}/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeExternalUrl(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/^https?:\/\/t-me\.translate\.goog\//i, 'https://t.me/')
    .replace(/^https?:\/\/cdn(\d*)\.telesco\.pe\//i, 'https://cdn$1.telesco.pe/');
}

export function parseTelegramWidgetHtml(html: string, username: string, routeId: string): PublicMirrorResult {
  const titleMatch = /<meta\s+property="og:title"\s+content="([^"]*)"/i.exec(html);
  const title = titleMatch ? decodeHtmlEntities(stripTelegramHtml(titleMatch[1])) : `@${username}`;
  const ogImg = /<meta\s+property="og:image"\s+content="([^"]+)"/i.exec(html)?.[1];
  const pagePhoto = /tgme_page_photo_image[\s\S]{0,260}?<img[^>]+src="([^"]+)"/i.exec(html)?.[1];
  const rawAvatar = decodeHtmlEntities(pagePhoto || ogImg || '');
  const avatarUrl = rawAvatar ? normalizeExternalUrl(rawAvatar) : undefined;
  const subMatch = /<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">subscribers?/i.exec(html);
  const subscribers = subMatch ? parseCount(subMatch[1]) : undefined;
  const channelId = `tg_${username.toLowerCase()}`;
  const posts: PublicTelegramPost[] = [];

  for (const block of html.split('data-post="').slice(1).slice(-TELEGRAM_MAX_POSTS)) {
    const ref = /^([^"]+)"/.exec(block)?.[1];
    if (!ref) continue;
    const externalId = ref.split('/').pop();
    if (!externalId) continue;
    const link = `https://t.me/${username}/${externalId}`;

    const textOpen = block.indexOf('tgme_widget_message_text');
    let rawTextHtml = '';
    if (textOpen >= 0) {
      const start = block.indexOf('>', textOpen);
      if (start >= 0) {
        let depth = 1;
        let pos = start + 1;
        while (pos < block.length && depth > 0) {
          const nextOpen = block.indexOf('<div', pos);
          const nextClose = block.indexOf('</div>', pos);
          if (nextClose < 0) break;
          if (nextOpen >= 0 && nextOpen < nextClose) {
            depth += 1;
            pos = nextOpen + 4;
          } else {
            depth -= 1;
            if (depth === 0) {
              rawTextHtml = block.slice(start + 1, nextClose);
              break;
            }
            pos = nextClose + 6;
          }
        }
      }
    }
    const text = formatTelegramHtmlToText(rawTextHtml);

    const views = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_views[^>]*>([^<]+)</i.exec(block)?.[1] || '')) || undefined;
    const forwardedFrom = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_forwarded_from_name[^>]*>([\s\S]*?)<\/(?:a|span|div)>/i.exec(block)?.[1] || '')) || undefined;
    const replyHref = /tgme_widget_message_reply[^>]+href="([^"]+)"/i.exec(block)?.[1];
    const replyIdx = block.indexOf('tgme_widget_message_reply');
    const replySlice = replyIdx >= 0 ? block.slice(replyIdx, replyIdx + 800) : '';
    const replyAuthor = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_author_name[^>]*>([\s\S]*?)<\/(?:a|span|div)>/i.exec(replySlice.slice(0, 600))?.[1] || ''));
    const replyText = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_metatext[^>]*>([\s\S]*?)<\/div>/i.exec(replySlice)?.[1] || ''));
    const replyTo = block.includes('tgme_widget_message_reply') && (replyAuthor || replyText)
      ? { author: replyAuthor || undefined, text: replyText || undefined, url: replyHref ? decodeHtmlEntities(replyHref) : undefined }
      : undefined;

    const media: PublicMediaItem[] = [];

    for (const tag of block.match(/<a[^>]*tgme_widget_message_photo_wrap[^>]*>/gi) || []) {
      const url = /background-image:url\('([^']+)'\)/i.exec(tag)?.[1];
      if (url) media.push({ kind: 'photo', url: normalizeExternalUrl(url), link, mime: 'image/jpeg' });
    }

    const videoSections = block.split(/tgme_widget_message_(round)?video_wrap/i);
    const seenVideos = new Set<string>();
    const videoMatches = [...block.matchAll(/<video\b([^>]*)>/gi)];
    const thumbMatches = [...block.matchAll(/tgme_widget_message_(?:round)?video_thumb[^>]*style="[^"]*background-image:url\('([^']+)'\)/gi)].map((m) => normalizeExternalUrl(m[1]));
    const durMatches = [...block.matchAll(/message_video_duration[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
    let vidIdx = 0;
    for (const vm of videoMatches) {
      const attrs = vm[1] || '';
      if (/\bblured\b/i.test(attrs)) continue;
      const src = /\ssrc="([^"]+)"/i.exec(attrs)?.[1];
      const cleanSrc = src ? normalizeExternalUrl(src) : '';
      if (cleanSrc && seenVideos.has(cleanSrc)) continue;
      if (cleanSrc) seenVideos.add(cleanSrc);
      const isRound = videoSections.length > 1 && block.includes('tgme_widget_message_roundvideo_wrap') && /\broundvideo\b/i.test(block.slice(Math.max(0, (vm.index || 0) - 260), (vm.index || 0) + 80));
      media.push({
        kind: isRound ? 'roundvideo' : 'video',
        url: cleanSrc || undefined,
        poster: thumbMatches[vidIdx] || undefined,
        duration: durMatches[vidIdx] || undefined,
        link,
        mime: 'video/mp4',
      });
      vidIdx += 1;
    }
    if (vidIdx === 0 && thumbMatches.length > 0) {
      for (let i = 0; i < thumbMatches.length; i += 1) {
        media.push({ kind: 'video', poster: thumbMatches[i], duration: durMatches[i] || undefined, link, mime: 'video/mp4', name: 'ویدئو تلگرام' });
      }
    }

    for (const am of block.matchAll(/<audio\b[^>]*\ssrc="([^"]+)"/gi)) {
      const audioSrc = normalizeExternalUrl(am[1]);
      const dur = /tgme_widget_message_voice_duration[^>]*>([^<]+)</i.exec(block)?.[1]?.trim();
      media.push({ kind: block.includes('tgme_widget_message_voice') ? 'voice' : 'audio', url: audioSrc, duration: dur || undefined, link, mime: audioSrc.includes('.ogg') ? 'audio/ogg' : 'audio/mpeg' });
    }

    const stickerUrl = /tgme_widget_message_sticker[^>]*background-image:url\('([^']+)'\)/i.exec(block)?.[1];
    if (stickerUrl) {
      media.push({ kind: 'sticker', url: normalizeExternalUrl(stickerUrl), link, mime: 'image/webp', name: 'استیکر' });
    }

    for (const doc of block.split('tgme_widget_message_document_wrap').slice(1)) {
      const isAudioDoc = /^[\s\S]{0,160}accent_bg\s+audio/i.test(doc);
      const name = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_document_title[^>]*>([\s\S]*?)<\/div>/i.exec(doc)?.[1] || ''));
      const sizeLabel = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_document_extra[^>]*>([\s\S]*?)<\/div>/i.exec(doc)?.[1] || ''));
      const docHref = /^"[^>]*href="([^"]+)"/i.exec(doc)?.[1];
      const rawDocLink = docHref ? decodeHtmlEntities(docHref) : link;
      const finalLink = normalizeExternalUrl(rawDocLink).replace(/[?&]_x_tr_[^#]*/i, '');
      media.push({ kind: isAudioDoc ? 'audio' : 'file', name: name || (isAudioDoc ? 'فایل صوتی تلگرام' : 'فایل تلگرام'), link: finalLink, size: parseSize(sizeLabel) });
    }

    const time = /<time[^>]+datetime="([^"]+)"/i.exec(block)?.[1];
    const publishedAt = time ? Date.parse(time) : Date.now();
    if (text || media.length) {
      posts.push({
        id: externalId,
        externalId,
        channelId,
        text: text.slice(0, 12000),
        caption: '',
        publishedAt: Number.isFinite(publishedAt) ? publishedAt : Date.now(),
        media: media.slice(0, 12),
        ...(views ? { views } : {}),
        ...(forwardedFrom ? { forwardedFrom } : {}),
        ...(replyTo ? { replyTo } : {}),
        link,
      });
    }
  }

  return { title, avatarUrl, subscribers, route: routeId, posts };
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchHtmlDirectly(url: string, timeoutMs = 9000): Promise<string> {
  // Plain HTTPS fetch: no `agent`, no `dispatcher`, no proxy settings of any kind.
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'fa,en;q=0.8',
    },
    redirect: 'follow',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const html = await response.text();
  if (!/tgme_/i.test(html)) throw new Error('not_telegram_widget');
  return html;
}

/**
 * Receives Telegram public channel data WITHOUT filter-breaker:
 *  1. Direct public web preview (`t.me/s/<user>`) for exact original text
 *  2. Google Translate public mirror (`t-me.translate.goog/s/<user>`) as alternative route
 */
export async function fetchTelegramPublicChannel(rawUsername: string, preferredRoute?: string): Promise<PublicMirrorResult> {
  const username = rawUsername.trim().replace(/^@/, '').toLowerCase();
  if (!TELEGRAM_CHANNEL_ID_RE.test(username)) throw new Error('bad_channel_username');

  const ordered = preferredRoute
    ? [...PUBLIC_ROUTES.filter((r) => r.id === preferredRoute), ...PUBLIC_ROUTES.filter((r) => r.id !== preferredRoute)]
    : [
        PUBLIC_ROUTES.find((r) => r.id === 'direct-tme')!,
        PUBLIC_ROUTES.find((r) => r.id === 'google-fronted')!,
        PUBLIC_ROUTES.find((r) => r.id === 'google-translate')!,
      ];

  let lastError: unknown = null;
  for (const route of ordered) {
    try {
      const html = await fetchHtmlDirectly(route.url(username));
      return parseTelegramWidgetHtml(html, username, route.id);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('all_telegram_routes_failed');
}

export async function probeTelegramPublicRoutes(rawUsername = 'telegram') {
  const clean = rawUsername.trim().replace(/^@/, '').toLowerCase();
  const username = TELEGRAM_CHANNEL_ID_RE.test(clean) ? clean : 'telegram';
  const results = await Promise.all(PUBLIC_ROUTES.map(async (route) => {
    const started = Date.now();
    try {
      await fetchHtmlDirectly(route.url(username), 8000);
      return { id: route.id, ok: true, latencyMs: Math.max(1, Date.now() - started) };
    } catch (err) {
      return { id: route.id, ok: false, latencyMs: Math.max(1, Date.now() - started), error: String((err as Error)?.message || err).slice(0, 80) };
    }
  }));
  return results.sort((a, b) => (a.ok === b.ok ? a.latencyMs - b.latencyMs : a.ok ? -1 : 1));
}
