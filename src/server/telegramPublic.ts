/**
 * Non-VPN public Telegram ingestion for Pasargad's server routes.
 *
 * Everything here uses plain HTTPS `fetch` directly to Telegram's public web
 * pages (`https://t.me/s/...`) or Google's public Translate mirror
 * (`https://t-me.translate.goog/s/...`). No SOCKS proxy, HTTP proxy, Xray,
 * Tor, Psiphon, WARP or any other filter-breaker tunnel is used or configured.
 */

import {
  cleanStoredTelegramText,
  parseTelegramWidgetHtml,
  TELEGRAM_CHANNEL_ID_RE,
  type PublicMirrorResult,
  type PublicTelegramPost,
} from '../core/telegramParse';

export { cleanStoredTelegramText, TELEGRAM_CHANNEL_ID_RE, type PublicMirrorResult, type PublicTelegramPost };

const GOOGLE_MIRROR_QUERY = '?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';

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
