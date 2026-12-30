/**
 * Bounded, privacy-preserving diagnostics for the native offline mesh agents.
 * Stores coarse five-minute aggregates only: no peer IDs, device names, payloads,
 * message IDs, keys, MAC/IP addresses, SSIDs, or free-form exception text.
 */
export type MeshDiagnosticEvent =
  | 'agent_started' | 'permission_check' | 'permission_blocked' | 'radio_blocked' | 'radio_ready'
  | 'discovery_started' | 'discovery_failed' | 'peer_discovered'
  | 'connection_requested' | 'connection_connected' | 'connection_failed' | 'peer_authenticated' | 'peer_rejected'
  | 'peer_lost' | 'payload_received' | 'payload_sent' | 'payload_failed'
  | 'duplicate_frame' | 'frame_rejected' | 'app_paused' | 'app_resumed'
  | 'discovery_stopped';

export type MeshDiagnosticMedium = 'nearby' | 'bluetooth' | 'wifi' | 'unknown';
export type MeshDiagnosticResult = 'ok' | 'blocked' | 'failed' | 'info';
export type MeshDiagnosticReason =
  | 'none' | 'permission' | 'bluetooth_off' | 'wifi_off' | 'location_off'
  | 'network_online' | 'app_background' | 'locked' | 'no_peer'
  | 'timeout' | 'native_error' | 'capacity' | 'untrusted_peer' | 'unknown'
  | 'gms_missing' | 'already_active' | 'bluetooth_error' | 'radio_error' | 'restart'
  | 'exception' | `nearby_${number}`;

export interface MeshDiagnosticEntry {
  sessionId: string;
  sessionStartedAt: number;
  windowStart: number;
  event: MeshDiagnosticEvent;
  medium: MeshDiagnosticMedium;
  result: MeshDiagnosticResult;
  reason: MeshDiagnosticReason;
  bytesBucket: '0' | '1k' | '10k' | '100k' | '1m' | 'large';
  count: number;
}

const STORAGE_KEY = 'pasargad_mesh_diagnostics_v1';
const MAX_ENTRIES = 120;
const WINDOW_MS = 5 * 60 * 1000;
const SESSION_STARTED_AT = Date.now();
const SESSION_ID = (() => {
  try { return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2); }
  catch { return Math.random().toString(36).slice(2); }
})();
const EVENTS = new Set<MeshDiagnosticEvent>([
  'agent_started','permission_check','permission_blocked','radio_blocked','radio_ready','discovery_started',
  'discovery_failed','peer_discovered','connection_requested','connection_connected',
  'connection_failed','peer_authenticated','peer_rejected','peer_lost','payload_received','payload_sent','payload_failed',
  'duplicate_frame','frame_rejected','app_paused','app_resumed','discovery_stopped',
]);
const REASONS = new Set<MeshDiagnosticReason>([
  'none','permission','bluetooth_off','wifi_off','location_off','network_online',
  'app_background','locked','no_peer','timeout','native_error','capacity','untrusted_peer','unknown',
  'gms_missing','already_active','bluetooth_error','radio_error','restart','exception',
]);
/** Bare Nearby status codes (e.g. nearby_8007) are coarse error codes, allowed by the privacy rules. */
const NEARBY_CODE = /^nearby_\d{1,5}$/;
const isReason = (value: unknown): value is MeshDiagnosticReason =>
  typeof value === 'string' && (REASONS.has(value as MeshDiagnosticReason) || NEARBY_CODE.test(value));
const listeners = new Set<(rows: MeshDiagnosticEntry[]) => void>();
let cache: MeshDiagnosticEntry[] | null = null;

function storageAvailable() {
  try { return typeof localStorage !== 'undefined' && !!localStorage; } catch { return false; }
}
function load(): MeshDiagnosticEntry[] {
  if (cache) return cache;
  if (!storageAvailable()) return (cache = []);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    cache = Array.isArray(parsed) ? parsed.slice(-MAX_ENTRIES).filter((row): row is MeshDiagnosticEntry =>
      !!row && typeof row === 'object' && typeof (row as MeshDiagnosticEntry).sessionId === 'string'
      && Number.isFinite((row as MeshDiagnosticEntry).windowStart)
      && EVENTS.has((row as MeshDiagnosticEntry).event)
      && ['nearby','bluetooth','wifi','unknown'].includes((row as MeshDiagnosticEntry).medium)
      && ['ok','blocked','failed','info'].includes((row as MeshDiagnosticEntry).result)
      && isReason((row as MeshDiagnosticEntry).reason)
      && Number.isFinite((row as MeshDiagnosticEntry).count)
    ) : [];
  } catch { cache = []; }
  return cache;
}
function persist(rows: MeshDiagnosticEntry[]) {
  cache = rows.slice(-MAX_ENTRIES);
  if (storageAvailable()) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cache)); } catch { /* bounded in-memory fallback */ }
  }
  const snapshot = [...cache].reverse();
  for (const listener of listeners) { try { listener(snapshot); } catch { /* isolate observers */ } }
}
function bucketBytes(bytes?: number): MeshDiagnosticEntry['bytesBucket'] {
  const n = Number.isFinite(bytes) ? Math.max(0, bytes || 0) : 0;
  if (!n) return '0'; if (n <= 1024) return '1k'; if (n <= 10240) return '10k';
  if (n <= 102400) return '100k'; if (n <= 1048576) return '1m'; return 'large';
}

export function recordMeshDiagnostic(input: {
  event: MeshDiagnosticEvent;
  medium?: MeshDiagnosticMedium;
  result?: MeshDiagnosticResult;
  reason?: MeshDiagnosticReason;
  bytes?: number;
  at?: number;
}): void {
  if (!EVENTS.has(input.event)) return;
  const at = Number.isFinite(input.at) ? input.at as number : Date.now();
  const entry: Omit<MeshDiagnosticEntry, 'count'> = {
    sessionId: SESSION_ID,
    sessionStartedAt: SESSION_STARTED_AT,
    windowStart: Math.floor(at / WINDOW_MS) * WINDOW_MS,
    event: input.event,
    medium: input.medium || 'unknown',
    result: input.result || 'info',
    reason: isReason(input.reason) ? input.reason : 'none',
    bytesBucket: bucketBytes(input.bytes),
  };
  const rows = load();
  const index = rows.findIndex((row) => Object.keys(entry).every((key) =>
    row[key as keyof MeshDiagnosticEntry] === entry[key as keyof typeof entry]));
  if (index >= 0) {
    const updated = [...rows];
    updated[index] = { ...updated[index], count: updated[index].count + 1 };
    persist(updated);
  } else {
    persist([...rows, { ...entry, count: 1 }]);
  }
}
export function getMeshDiagnostics(): MeshDiagnosticEntry[] { return [...load()].reverse(); }
export function clearMeshDiagnostics(): void { persist([]); }
export function subscribeMeshDiagnostics(listener: (rows: MeshDiagnosticEntry[]) => void): () => void {
  listeners.add(listener); listener(getMeshDiagnostics()); return () => listeners.delete(listener);
}
export function exportMeshDiagnosticsJson() {
  return JSON.stringify({
    app: 'پاسارگاد', schema: 'mesh-diagnostics-v1',
    exportedAt: new Date().toISOString(),
    currentSessionId: SESSION_ID,
    currentSessionStartedAt: SESSION_STARTED_AT,
    retention: { maxAggregateRows: MAX_ENTRIES, windowMinutes: 5 },
    entries: getMeshDiagnostics(),
  }, null, 2);
}
