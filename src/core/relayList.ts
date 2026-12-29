import { base64UrlToBytes, bytesToBase64Url, bytesToHex, bytesToUtf8, randomBytes, utf8ToBytes } from './encoding';
import type { BlindRelayNode, RelayRegion } from './types';

const PACK_PREFIX = 'PGR1.';

/**
 * Public store-and-forward NIP-01 relays verified with real EVENT + REQ roundtrip
 * across independent operators and regions so blocking a few cannot stop delivery.
 */
const PUBLIC_STORE_RELAYS: Array<[string, string, RelayRegion]> = [
  ['nos.lol', 'nos.lol', 'eu'],
  ['relay.primal.net', 'Primal', 'global'],
  ['relay.snort.social', 'Snort', 'eu'],
  ['relay.nostr.com', 'Nostr.com', 'global'],
  ['relay.ditto.pub', 'Ditto', 'global'],
  ['offchain.pub', 'Offchain', 'us'],
  ['nostr.mom', 'Nostr Mom', 'eu'],
  ['nostr.bitcoiner.social', 'Bitcoiner', 'us'],
  ['bitcoiner.social', 'Bitcoiner 2', 'us'],
  ['relay.nostr.net', 'Nostr.net', 'eu'],
  ['purplerelay.com', 'Purple Relay', 'global'],
  ['nostr.data.haus', 'Data Haus', 'eu'],
  ['soloco.nl', 'Soloco', 'eu'],
  ['relay.nostr.wirednet.jp', 'WiredNet JP', 'asia'],
  ['nostr.kloudcover.com', 'KloudCover', 'us'],
  ['relay.wavlake.com', 'Wavlake', 'us'],
  ['relay.zone667.com', 'Zone667', 'eu'],
  ['relay.nostrcheck.me', 'NostrCheck', 'eu'],
  ['relay.laantungir.net', 'Laantungir', 'eu'],
  ['nostr.21crypto.ch', '21Crypto CH', 'eu'],
  ['nostr-01.yakihonne.com', 'YakiHonne 1', 'asia'],
  ['nostr-02.yakihonne.com', 'YakiHonne 2', 'asia'],
  ['relay.satlantis.io', 'Satlantis', 'global'],
  ['relay.damus.io', 'Damus', 'us'],
];

const node = (
  id: string,
  name: string,
  url: string,
  kind: BlindRelayNode['kind'],
  isPublic: boolean,
  region: RelayRegion = 'global',
  note?: string,
): BlindRelayNode => ({
  id,
  name,
  url,
  kind,
  region,
  isPublic,
  enabled: true,
  latencyMs: 0,
  storedCount: 0,
  ...(note ? { note } : {}),
});

export const EXTRA_PUBLIC_RELAYS: BlindRelayNode[] = [
  node('relay-mqtt-emqx-asia', 'رله عمومی آسیا (EMQX CN)', 'wss://broker-cn.emqx.io:8084/mqtt', 'mqtt-websocket', true, 'asia', 'مسیر مستقل شرق آسیا برای دور زدن محدودیت‌های منطقه‌ای.'),
  node('relay-mqtt-dashboard', 'رله عمومی پشتیبان (MQTT Dashboard)', 'wss://mqtt-dashboard.com:8884/mqtt', 'mqtt-websocket', true, 'eu', 'بروکر هم‌زمان اروپایی برای تحویل فوری پیام و ریلز.'),
  node('relay-mqtt-dashboard-alt', 'رله عمومی پشتیبان ۲ (HiveMQ Alt)', 'wss://mqttdashboard.com:8884/mqtt', 'mqtt-websocket', true, 'global', 'دامنهٔ مستقل پشتیبان HiveMQ.'),
  ...PUBLIC_STORE_RELAYS.map(([host, name, region]) =>
    node(`relay-store-${host}`, `صندوق عمومی ${name}`, `wss://${host}`, 'nostr-relay', true, region)
  ),
];

/**
 * Accepts wss:// relays (and ws:// for localhost testing) as well as https:// Google Apps Script
 * blind mailboxes. Clear-text ws:// to remote hosts is blocked on Android.
 */
export function normalizeRelayUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    const isAppsScript = url.protocol === 'https:' && (url.hostname === 'script.google.com' || url.pathname.endsWith('/exec'));
    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && local) && !isAppsScript) return null;
    if (url.username || url.password) return null;
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch { return null; }
}

/** Classifies a personal relay URL into Google Apps Script, MQTT broker, or store-and-forward relay. */
export function makePersonalRelay(url: string): BlindRelayNode {
  const parsed = new URL(url);
  if (parsed.protocol === 'https:') {
    return node(`relay-own-${bytesToHex(randomBytes(6))}`, `Google Apps Script (${parsed.host})`, url, 'google-apps-script', false, 'global');
  }
  const mqtt = /\/mqtt$/i.test(parsed.pathname);
  return node(`relay-own-${bytesToHex(randomBytes(6))}`, parsed.host, url, mqtt ? 'mqtt-websocket' : 'personal-relay', false, 'global');
}

export function encodeRelayPack(urls: string[]): string {
  return PACK_PREFIX + bytesToBase64Url(utf8ToBytes(JSON.stringify(urls)));
}

export function decodeRelayPack(text: string): string[] | null {
  const code = text.trim();
  if (!code.startsWith(PACK_PREFIX) || code.length > 16_000) return null;
  try {
    const list = JSON.parse(bytesToUtf8(base64UrlToBytes(code.slice(PACK_PREFIX.length)))) as unknown;
    if (!Array.isArray(list)) return null;
    return [...new Set(list.map((item) => normalizeRelayUrl(String(item))).filter((url): url is string => Boolean(url)))].slice(0, 40);
  } catch { return null; }
}
