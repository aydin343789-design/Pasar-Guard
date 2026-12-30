import { exportMeshDiagnosticsJson } from './meshDiagnostics';
/**
 * Privacy-preserving transport metrics.
 *
 * This module deliberately stores aggregates, never per-message records. It must
 * not receive or persist message/envelope IDs, mailbox tags, peer identifiers,
 * keys, addresses, names, payloads, or free-form error text.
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
export type RoutePayloadKind = 'text' | 'image' | 'video' | 'file' | 'social' | 'ack' | 'unknown';
export type RouteErrorCode =
  | 'none'
  | 'offline'
  | 'timeout'
  | 'network'
  | 'auth'
  | 'rate_limited'
  | 'invalid_packet'
  | 'replay'
  | 'capacity'
  | 'expired'
  | 'unsupported'
  | 'unknown';

export interface RouteMetricEntry {
  /** Local app session marker; random per app runtime and not tied to a user identity. */
  sessionId: string;
  /** Start time of the local app session. */
  sessionStartedAt: number;
  /** Start of a coarse five-minute aggregation window; not an event timestamp. */
  windowStart: number;
  direction: RouteDirection;
  route: RouteChannel;
  /** Public relay host label only; never a mailbox, peer id, key, or URL path. */
  relayLabel?: string;
  outcome: RouteOutcome;
  payloadKind: RoutePayloadKind;
  errorCode: RouteErrorCode;
  sizeBucket: '0' | '1k' | '10k' | '100k' | '1m' | '10m' | 'large';
  latencyBucket: 'unknown' | '100ms' | '1s' | '5s' | '30s' | 'slow';
  hopBucket: '0' | '1' | '2-3' | '4-7' | '8+';
  retryBucket: '0' | '1' | '2-3' | '4+';
  queueDepthBucket: '0' | '1-5' | '6-20' | '21-100' | '101+';
  count: number;
  totalBytes: number;
}

/** Compatibility name for existing diagnostic UI imports; it is aggregate-only. */
export type RouteLogEntry = RouteMetricEntry;

export const ROUTE_LABELS: Record<RouteChannel, string> = {
  mqtt: 'رله MQTT',
  nostr: 'رله Nostr',
  'ws-relay': 'رله داخلی (/ws/mesh)',
  worker: 'ورکر ابری (Cloudflare)',
  'wifi-lan': 'وای‌فای / LAN (WebRTC BTP)',
  bluetooth: 'بلوتوث (BLE GATT)',
  dtn: 'صندوق آفلاین DTN',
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

const STORAGE_KEY = 'pasargad_route_metrics_v1';
const LEGACY_STORAGE_KEY = 'iran_route_log_v1';
const MAX_ENTRIES = 300;
const WINDOW_MS = 5 * 60 * 1000;
const SESSION_STARTED_AT = Date.now();
function createSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* use local fallback */ }
  return `session-${SESSION_STARTED_AT.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
export const CURRENT_ROUTE_SESSION_ID = createSessionId();
export const CURRENT_ROUTE_SESSION_STARTED_AT = SESSION_STARTED_AT;

type Listener = (entries: RouteMetricEntry[]) => void;
const listeners = new Set<Listener>();
let memoryCache: RouteMetricEntry[] | null = null;

function canUseStorage(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage !== null; } catch { return false; }
}

function loadEntries(): RouteMetricEntry[] {
  if (memoryCache) return memoryCache;
  if (!canUseStorage()) return (memoryCache = []);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // Never migrate the old per-message log: even parsing it would retain
      // sensitive identifiers in application memory. Remove it in place.
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return (memoryCache = []);
    }
    const parsed = JSON.parse(raw) as unknown;
    memoryCache = Array.isArray(parsed) ? (parsed.slice(-MAX_ENTRIES) as RouteMetricEntry[]).map((entry) => ({
      ...entry,
      // Entries written before session tagging are historical, never attributed to this launch.
      sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : 'legacy',
      sessionStartedAt: Number.isFinite(entry.sessionStartedAt) ? entry.sessionStartedAt : 0,
    })) : [];
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return memoryCache;
  } catch {
    memoryCache = [];
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* restricted storage */ }
    return memoryCache;
  }
}

function persist(entries: RouteMetricEntry[]) {
  memoryCache = entries.slice(-MAX_ENTRIES);
  if (canUseStorage()) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryCache));
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch { /* keep aggregate metrics in memory */ }
  }
  const snapshot = [...memoryCache].reverse();
  for (const fn of listeners) { try { fn(snapshot); } catch { /* observer isolation */ } }
}

function bucketSize(bytes: number): RouteMetricEntry['sizeBucket'] {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0';
  if (bytes <= 1_024) return '1k';
  if (bytes <= 10_240) return '10k';
  if (bytes <= 102_400) return '100k';
  if (bytes <= 1_048_576) return '1m';
  if (bytes <= 10_485_760) return '10m';
  return 'large';
}
function bucketLatency(ms: number | undefined): RouteMetricEntry['latencyBucket'] {
  if (!Number.isFinite(ms) || ms === undefined || ms < 0) return 'unknown';
  if (ms <= 100) return '100ms'; if (ms <= 1_000) return '1s';
  if (ms <= 5_000) return '5s'; if (ms <= 30_000) return '30s'; return 'slow';
}
function bucketNumber(value: number | undefined, kind: 'hop' | 'retry' | 'queue'): string {
  const n = Number.isFinite(value) && value !== undefined ? Math.max(0, Math.floor(value)) : 0;
  if (kind === 'hop') return n === 0 ? '0' : n === 1 ? '1' : n <= 3 ? '2-3' : n <= 7 ? '4-7' : '8+';
  if (kind === 'retry') return n === 0 ? '0' : n === 1 ? '1' : n <= 3 ? '2-3' : '4+';
  return n === 0 ? '0' : n <= 5 ? '1-5' : n <= 20 ? '6-20' : n <= 100 ? '21-100' : '101+';
}

const ERROR_CODES = new Set<RouteErrorCode>(['none', 'offline', 'timeout', 'network', 'auth', 'rate_limited', 'invalid_packet', 'replay', 'capacity', 'expired', 'unsupported', 'unknown']);

export function recordRouteLog(input: {
  direction: RouteDirection;
  route: RouteChannel;
  relayLabel?: string;
  outcome: RouteOutcome;
  payloadKind?: RoutePayloadKind;
  errorCode?: RouteErrorCode | string;
  sizeBytes?: number;
  latencyMs?: number;
  hops?: number;
  retryCount?: number;
  queueDepth?: number;
  ts?: number;
}): RouteMetricEntry {
  const ts = Number.isFinite(input.ts) ? (input.ts as number) : Date.now();
  const errorCode = input.errorCode && ERROR_CODES.has(input.errorCode as RouteErrorCode)
    ? input.errorCode as RouteErrorCode : input.outcome === 'failed' || input.outcome === 'rejected' ? 'unknown' : 'none';
  const metric: Omit<RouteMetricEntry, 'count' | 'totalBytes'> = {
    sessionId: CURRENT_ROUTE_SESSION_ID,
    sessionStartedAt: CURRENT_ROUTE_SESSION_STARTED_AT,
    windowStart: Math.floor(ts / WINDOW_MS) * WINDOW_MS,
    direction: input.direction,
    route: input.route,
    relayLabel: input.relayLabel?.replace(/^wss?:\/\//i, '').split('/')[0].slice(0, 80) || undefined,
    outcome: input.outcome,
    payloadKind: input.payloadKind || 'unknown',
    errorCode,
    sizeBucket: bucketSize(input.sizeBytes ?? 0),
    latencyBucket: bucketLatency(input.latencyMs),
    hopBucket: bucketNumber(input.hops, 'hop') as RouteMetricEntry['hopBucket'],
    retryBucket: bucketNumber(input.retryCount, 'retry') as RouteMetricEntry['retryBucket'],
    queueDepthBucket: bucketNumber(input.queueDepth, 'queue') as RouteMetricEntry['queueDepthBucket'],
  };
  const current = loadEntries();
  const found = current.find((entry) => Object.keys(metric).every((key) => entry[key as keyof RouteMetricEntry] === metric[key as keyof typeof metric]));
  if (found) {
    const updated = current.map((entry) => entry === found ? { ...entry, count: entry.count + 1, totalBytes: entry.totalBytes + Math.max(0, Math.floor(input.sizeBytes || 0)) } : entry);
    persist(updated);
    return updated.find((entry) => entry === found || entry.windowStart === found.windowStart && entry.direction === found.direction && entry.route === found.route && entry.relayLabel === found.relayLabel && entry.outcome === found.outcome && entry.errorCode === found.errorCode && entry.payloadKind === found.payloadKind && entry.sizeBucket === found.sizeBucket && entry.latencyBucket === found.latencyBucket && entry.hopBucket === found.hopBucket && entry.retryBucket === found.retryBucket && entry.queueDepthBucket === found.queueDepthBucket) as RouteMetricEntry;
  }
  const created: RouteMetricEntry = { ...metric, count: 1, totalBytes: Math.max(0, Math.floor(input.sizeBytes || 0)) };
  persist([...current, created]);
  return created;
}

export function getRouteLog(): RouteMetricEntry[] { return [...loadEntries()].reverse(); }
export function clearRouteLog(): void { persist([]); }
export function subscribeRouteLog(listener: Listener): () => void { listeners.add(listener); listener(getRouteLog()); return () => listeners.delete(listener); }

export function exportRouteLogJson(): string {
  return JSON.stringify({ app: 'پاسارگاد', schema: 'route-metrics-v2', exportedAt: new Date().toISOString(), currentSessionId: CURRENT_ROUTE_SESSION_ID, currentSessionStartedAt: CURRENT_ROUTE_SESSION_STARTED_AT, entries: getRouteLog(), meshDiagnostics: JSON.parse(exportMeshDiagnosticsJson()) }, null, 2);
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
