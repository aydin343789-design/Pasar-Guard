/**
 * Real persistent delivery & receive route logger for Iran Messenger.
 * Records the exact transport path(s) used for every message and file:
 *   - MQTT WebSocket Relay
 *   - Nostr NIP-01 Relay
 *   - Local WebSocket Mesh Relay (/ws/mesh)
 *   - Cloudflare Worker Inbox
 *   - Wi-Fi / LAN Direct (WebRTC BTP)
 *   - Bluetooth LE (BLE GATT)
 *   - Serval Rhizome DTN Bundle
 *   - Browser Offline Bus (BroadcastChannel)
 *   - Manual Packet / QR
 */

export type RouteChannel =
  | 'mqtt'
  | 'nostr'
  | 'ws-relay'
  | 'worker'
  | 'wifi-lan'
  | 'bluetooth'
  | 'dtn'
  | 'broadcast'
  | 'manual';

export type RouteDirection = 'send' | 'receive' | 'retry' | 'forward';
export type RouteOutcome = 'delivered' | 'relayed' | 'queued' | 'failed' | 'rejected';
export type RoutePayloadKind = 'text' | 'image' | 'file' | 'voice' | 'reaction' | 'ack';

export interface RouteLogEntry {
  id: string;
  ts: number;
  direction: RouteDirection;
  route: RouteChannel;
  outcome: RouteOutcome;
  envelopeId: string;
  chatTitle?: string;
  payloadKind: RoutePayloadKind;
  sizeBytes: number;
  cipher?: string;
  hops?: number;
  detail?: string;
}

export const ROUTE_LABELS: Record<RouteChannel, string> = {
  mqtt: 'رله MQTT',
  nostr: 'رله Nostr',
  'ws-relay': 'رله داخلی (/ws/mesh)',
  worker: 'ورکر ابری (Cloudflare)',
  'wifi-lan': 'وای‌فای / LAN (WebRTC BTP)',
  bluetooth: 'بلوتوث (BLE GATT)',
  dtn: 'صندوق آفلاین DTN (Serval)',
  broadcast: 'باس محلی آفلاین',
  manual: 'بسته دستی / QR',
};

export const OUTCOME_LABELS: Record<RouteOutcome, string> = {
  delivered: 'تحویل شد',
  relayed: 'ارسال شد',
  queued: 'در صف آفلاین',
  failed: 'ناموفق',
  rejected: 'رد شد',
};

export const DIRECTION_LABELS: Record<RouteDirection, string> = {
  send: 'ارسال',
  receive: 'دریافت',
  retry: 'تلاش مجدد',
  forward: 'بازپخش',
};

const STORAGE_KEY = 'iran_route_log_v1';
const MAX_ENTRIES = 300;

type Listener = (entries: RouteLogEntry[]) => void;

const listeners = new Set<Listener>();
let memoryCache: RouteLogEntry[] | null = null;

function canUseStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function loadEntries(): RouteLogEntry[] {
  if (memoryCache) return memoryCache;
  if (!canUseStorage()) {
    memoryCache = [];
    return memoryCache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryCache = [];
      return memoryCache;
    }
    const parsed = JSON.parse(raw) as unknown;
    memoryCache = Array.isArray(parsed) ? (parsed as RouteLogEntry[]).slice(-MAX_ENTRIES) : [];
    return memoryCache;
  } catch {
    memoryCache = [];
    return memoryCache;
  }
}

function persist(entries: RouteLogEntry[]) {
  memoryCache = entries.slice(-MAX_ENTRIES);
  if (canUseStorage()) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryCache));
    } catch {
      // keep in memory even if storage quota is full
    }
  }
  const snapshot = [...memoryCache].reverse();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

export function recordRouteLog(entry: Omit<RouteLogEntry, 'id' | 'ts'> & { ts?: number }): RouteLogEntry {
  const full: RouteLogEntry = {
    ...entry,
    id: `rl-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 7)}`,
    ts: entry.ts ?? Date.now(),
    envelopeId: (entry.envelopeId || '').slice(0, 16),
    detail: entry.detail?.slice(0, 180),
  };
  const current = loadEntries();
  persist([...current, full]);
  return full;
}

export function getRouteLog(): RouteLogEntry[] {
  return [...loadEntries()].reverse();
}

export function clearRouteLog(): void {
  persist([]);
}

export function subscribeRouteLog(listener: Listener): () => void {
  listeners.add(listener);
  listener(getRouteLog());
  return () => {
    listeners.delete(listener);
  };
}

export function exportRouteLogJson(): string {
  return JSON.stringify(
    {
      app: 'ایران',
      exportedAt: new Date().toISOString(),
      count: loadEntries().length,
      entries: getRouteLog(),
    },
    null,
    2
  );
}

export function mapTransportToRoute(transport: string): RouteChannel {
  if (transport === 'nearby') return 'broadcast';
  if (transport === 'mesh') return 'wifi-lan';
  if (transport === 'manual') return 'manual';
  if (transport === 'bluetooth') return 'bluetooth';
  if (transport === 'worker') return 'worker';
  if (transport === 'nostr') return 'nostr';
  if (transport === 'dtn') return 'dtn';
  if (transport === 'ws-relay') return 'ws-relay';
  return 'mqtt';
}
