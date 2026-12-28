/**
 * Multi-region public relay catalog & pure client-side WebSocket RTT probing.
 *
 * STRICT PRIVACY:
 * - Zero GPS, zero navigator.geolocation, zero IP/geo lookup services.
 * - Latency is measured purely by timing WebSocket open/close from this device.
 * - Users may pick a region preset manually or stay on "auto" (fastest RTT first).
 */
import type { BlindRelayNode, RelayRegion } from './types';

export interface RegionOption {
  id: RelayRegion;
  label: string;
  shortLabel: string;
}

export const RELAY_REGION_OPTIONS: RegionOption[] = [
  { id: 'auto', label: 'خودکار (سریع‌ترین پینگ)', shortLabel: 'خودکار' },
  { id: 'me', label: 'خاورمیانه و اطراف', shortLabel: 'خاورمیانه' },
  { id: 'eu', label: 'اروپا', shortLabel: 'اروپا' },
  { id: 'asia', label: 'آسیا و اقیانوسیه', shortLabel: 'آسیا' },
  { id: 'us', label: 'آمریکا', shortLabel: 'آمریکا' },
  { id: 'global', label: 'جهانی (چندمنطقه‌ای)', shortLabel: 'جهانی' },
];

export interface RelayProbeResult {
  url: string;
  latencyMs: number | null;
  reachable: boolean;
  checkedAt: number;
}

export interface RegionalRelayEntry {
  url: string;
  name: string;
  region: RelayRegion;
  kind: 'mqtt-websocket' | 'nostr-relay';
  note: string;
}

/** Real public MQTT-over-WebSocket brokers across diverse global networks. */
export const REGIONAL_MQTT_BROKERS: RegionalRelayEntry[] = [
  {
    url: 'wss://broker.emqx.io:8084/mqtt',
    name: 'رله عمومی EMQX (جهانی / اروپا-آسیا)',
    region: 'global',
    kind: 'mqtt-websocket',
    note: 'بروکر اصلی پرتراکم با شبکهٔ توزیع‌شده برای تحویل فوری پیام‌ها و ریلزها.',
  },
  {
    url: 'wss://broker.hivemq.com:8884/mqtt',
    name: 'رله عمومی HiveMQ (اروپا / جهانی)',
    region: 'eu',
    kind: 'mqtt-websocket',
    note: 'بروکر اروپایی هم‌زمان با EMQX برای پوشش پایدار.',
  },
  {
    url: 'wss://test.mosquitto.org:8081/mqtt',
    name: 'رله عمومی Mosquitto (اروپا)',
    region: 'eu',
    kind: 'mqtt-websocket',
    note: 'رلهٔ پشتیبان متن‌باز Eclipse برای تاب‌آوری در زمان اختلال.',
  },
  {
    url: 'wss://broker-cn.emqx.io:8084/mqtt',
    name: 'رله عمومی EMQX آسیا',
    region: 'asia',
    kind: 'mqtt-websocket',
    note: 'مسیر آسیایی مستقل برای کاربران شرق و جنوب‌شرق.',
  },
  {
    url: 'wss://public.mqtthq.com:8084/mqtt',
    name: 'رله عمومی MQTTHQ (آمریکا)',
    region: 'us',
    kind: 'mqtt-websocket',
    note: 'نقطهٔ پشتیبان در آمریکای شمالی برای دور زدن محدودیت‌های منطقه‌ای.',
  },
];

/** Real public Nostr NIP-01 relays used for decentralized ephemeral fan-out. */
export const REGIONAL_NOSTR_RELAYS: RegionalRelayEntry[] = [
  { url: 'wss://relay.damus.io', name: 'Nostr Damus (آمریکا)', region: 'us', kind: 'nostr-relay', note: 'رلهٔ عمومی پرسرعت NIP-01' },
  { url: 'wss://nos.lol', name: 'Nostr nos.lol (اروپا)', region: 'eu', kind: 'nostr-relay', note: 'رلهٔ عمومی اروپایی' },
  { url: 'wss://relay.snort.social', name: 'Nostr Snort (اروپا)', region: 'eu', kind: 'nostr-relay', note: 'رلهٔ عمومی مقاوم در برابر فیلتر' },
  { url: 'wss://relay.primal.net', name: 'Nostr Primal (جهانی)', region: 'global', kind: 'nostr-relay', note: 'کلاستر توزیع‌شدهٔ جهانی' },
  { url: 'wss://relay.nostr.band', name: 'Nostr Band (اروپا)', region: 'eu', kind: 'nostr-relay', note: 'رلهٔ عمومی پشتیبان' },
  { url: 'wss://nostr.mom', name: 'Nostr Mom (اروپا)', region: 'eu', kind: 'nostr-relay', note: 'رلهٔ عمومی کم‌مصرف' },
  { url: 'wss://offchain.pub', name: 'Nostr Offchain (آمریکا)', region: 'us', kind: 'nostr-relay', note: 'رلهٔ عمومی آمریکای شمالی' },
  { url: 'wss://nostr.oxtr.dev', name: 'Nostr Oxtr (اروپا)', region: 'eu', kind: 'nostr-relay', note: 'رلهٔ عمومی اروپایی' },
  { url: 'wss://relay.current.fyi', name: 'Nostr Current (آسیا/جهانی)', region: 'asia', kind: 'nostr-relay', note: 'رلهٔ پشتیبان جهانی' },
  { url: 'wss://nostr.bitcoiner.social', name: 'Nostr Bitcoiner (آمریکا)', region: 'us', kind: 'nostr-relay', note: 'رلهٔ عمومی مقاوم' },
];

export function regionLabel(region?: RelayRegion): string {
  return RELAY_REGION_OPTIONS.find((r) => r.id === (region || 'global'))?.shortLabel || 'جهانی';
}

/**
 * Measure pure WebSocket handshake RTT without sending any user data or
 * querying any location/IP API. Works only in environments with WebSocket.
 */
export function probeWebSocketLatency(url: string, timeoutMs = 4500): Promise<RelayProbeResult> {
  const checkedAt = Date.now();
  if (!/^wss?:\/\//i.test(url) || url.includes('.invalid') || typeof WebSocket === 'undefined') {
    return Promise.resolve({ url, latencyMs: null, reachable: false, checkedAt });
  }
  return new Promise((resolve) => {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let settled = false;
    let ws: WebSocket | null = null;
    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start));
      try { ws?.close(); } catch { /* noop */ }
      resolve({ url, latencyMs: reachable ? elapsed : null, reachable, checkedAt });
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const subprotocols = url.includes('/mqtt') ? ['mqtt'] : undefined;
      ws = subprotocols ? new WebSocket(url, subprotocols) : new WebSocket(url);
      ws.onopen = () => finish(true);
      ws.onerror = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

/** Measure real HTTP health RTT for personal blind relay nodes. */
export async function probePersonalRelayLatency(url: string, timeoutMs = 4500): Promise<RelayProbeResult> {
  const checkedAt = Date.now();
  const healthUrl = url.endsWith('/health') ? url : `${url.replace(/\/$/, '')}/health`;
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
    const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start));
    return { url, latencyMs: res.ok ? elapsed : null, reachable: res.ok, checkedAt };
  } catch {
    return { url, latencyMs: null, reachable: false, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}

/** Probe a batch of relay URLs concurrently (WebSocket + personal HTTP relays). */
export async function probeRelayBatch(urls: string[], timeoutMs = 4500): Promise<Record<string, RelayProbeResult>> {
  const unique = [...new Set(urls.filter((u) => (
    (/^wss?:\/\//i.test(u) || u.startsWith('/api/v1/relay/node/')) && !u.includes('.invalid')
  )))];
  const entries = await Promise.all(unique.map(async (url) => {
    const result = url.startsWith('/api/v1/relay/node/')
      ? await probePersonalRelayLatency(url, timeoutMs)
      : await probeWebSocketLatency(url, timeoutMs);
    return [url, result] as const;
  }));
  return Object.fromEntries(entries);
}

/**
 * Rank relays purely by preferred manual region + measured client-side RTT.
 * Zero geolocation or IP data is ever consulted.
 */
export function rankRelaysByRegionAndLatency<T extends Pick<BlindRelayNode, 'url' | 'latencyMs' | 'region' | 'enabled'>>(
  relays: T[],
  preferredRegion: RelayRegion = 'auto',
  probes?: Record<string, RelayProbeResult>,
): T[] {
  return [...relays].sort((a, b) => {
    const aProbe = probes?.[a.url];
    const bProbe = probes?.[b.url];
    const aReach = aProbe ? aProbe.reachable : true;
    const bReach = bProbe ? bProbe.reachable : true;
    if (aReach !== bReach) return aReach ? -1 : 1;

    if (preferredRegion !== 'auto') {
      const aMatch = a.region === preferredRegion || (preferredRegion === 'me' && (a.region === 'eu' || a.region === 'global'));
      const bMatch = b.region === preferredRegion || (preferredRegion === 'me' && (b.region === 'eu' || b.region === 'global'));
      if (aMatch !== bMatch) return aMatch ? -1 : 1;
      const aExact = a.region === preferredRegion;
      const bExact = b.region === preferredRegion;
      if (aExact !== bExact) return aExact ? -1 : 1;
    }

    const aMs = aProbe?.latencyMs ?? (a.latencyMs > 0 ? a.latencyMs : 9999);
    const bMs = bProbe?.latencyMs ?? (b.latencyMs > 0 ? b.latencyMs : 9999);
    return aMs - bMs;
  });
}
