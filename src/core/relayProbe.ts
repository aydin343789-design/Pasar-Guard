/**
 * Client-side WebSocket / HTTP RTT probing and manual regional ranking.
 *
 * Privacy guarantees:
 * - Zero GPS, zero navigator.geolocation, zero IP/geo lookup services.
 * - Latency is measured solely by timing handshake open/close from this device.
 */
import type { BlindRelayNode, RelayRegion } from './types';

export interface RegionOption {
  id: RelayRegion;
  label: string;
  shortLabel: string;
}

export const RELAY_REGION_OPTIONS: RegionOption[] = [
  { id: 'auto', label: 'خودکار (سریع‌ترین پینگ)', shortLabel: 'خودکار' },
  { id: 'me', label: 'نزدیک خاورمیانه (اروپا / جهانی)', shortLabel: 'خاورمیانه' },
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

export function regionLabel(region?: RelayRegion): string {
  return RELAY_REGION_OPTIONS.find((r) => r.id === (region || 'global'))?.shortLabel || 'جهانی';
}

export function probeWebSocketLatency(url: string, timeoutMs = 5000): Promise<RelayProbeResult> {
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
      const subprotocols = /\/mqtt$/i.test(url) ? ['mqtt'] : undefined;
      ws = subprotocols ? new WebSocket(url, subprotocols) : new WebSocket(url);
      ws.onopen = () => finish(true);
      ws.onerror = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export async function probeHttpRelayLatency(url: string, timeoutMs = 5000): Promise<RelayProbeResult> {
  const checkedAt = Date.now();
  if (!/^https:\/\//i.test(url) || url.includes('YOUR-RELAY')) {
    return { url, latencyMs: null, reachable: false, checkedAt };
  }
  const target = url.includes('script.google.com')
    ? `${url}${url.includes('?') ? '&' : '?'}action=health`
    : `${url.replace(/\/+$/, '')}/health`;
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target, { method: 'GET', credentials: 'omit', signal: controller.signal });
    const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start));
    return { url, latencyMs: res.ok ? elapsed : null, reachable: res.ok, checkedAt };
  } catch {
    return { url, latencyMs: null, reachable: false, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeRelayBatch(
  relays: Array<Pick<BlindRelayNode, 'url' | 'kind'>>,
  timeoutMs = 5000,
): Promise<Record<string, RelayProbeResult>> {
  const seen = new Set<string>();
  const unique = relays.filter((item) => {
    if (!item.url || seen.has(item.url) || item.url.includes('.invalid') || item.url.includes('YOUR-RELAY')) return false;
    if (!/^(wss?|https):\/\//i.test(item.url)) return false;
    seen.add(item.url);
    return true;
  });
  const results = await Promise.all(unique.map(async (item) => {
    const res = /^https:\/\//i.test(item.url)
      ? await probeHttpRelayLatency(item.url, timeoutMs)
      : await probeWebSocketLatency(item.url, timeoutMs);
    return [item.url, res] as const;
  }));
  return Object.fromEntries(results);
}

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
