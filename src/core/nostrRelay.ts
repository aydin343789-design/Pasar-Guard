/**
 * Store-and-forward pool over many independent NIP-01 WebSocket relays
 * (public Nostr relays and self-hosted Pasargad relays from /relay).
 *
 * - Carries only already end-to-end encrypted payloads, tagged with a hashed mailbox.
 * - Every event is signed by a throwaway key, so relays cannot link two messages.
 * - An event stays pending per relay until that relay confirms it (NIP-20 OK), and is
 *   re-sent as soon as a blocked or offline relay becomes reachable again.
 * - Events are stored by relays for a week, so the recipient may be offline.
 */
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from './encoding';

/** Regular (stored) event kind used for sealed Pasargad envelopes. */
export const SEALED_KIND = 4077;
export const SEALED_TTL_S = 7 * 24 * 3600;
/** Public relays commonly reject bigger events. */
export const PUBLIC_RELAY_MAX_BYTES = 60_000;
export const PERSONAL_RELAY_MAX_BYTES = 480_000;
const SYNC_KEY = 'pasargad_relay_sync_v1';
const MAX_PENDING = 200;

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface PoolRelayConfig { url: string; personal: boolean }

export interface PoolRelayStatus {
  url: string;
  connected: boolean;
  connecting: boolean;
  accepted: number;
  received: number;
  lastError?: string;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function eventId(event: Omit<NostrEvent, 'id' | 'sig'>): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]))));
}

export function sealEvent(mailboxTag: string, content: string, now = Date.now()): NostrEvent {
  const secret = schnorr.utils.randomSecretKey();
  const created = Math.floor(now / 1000);
  const unsigned = {
    pubkey: bytesToHex(schnorr.getPublicKey(secret)),
    created_at: created,
    kind: SEALED_KIND,
    tags: [['t', mailboxTag], ['expiration', String(created + SEALED_TTL_S)]],
    content,
  };
  const id = eventId(unsigned);
  return { ...unsigned, id, sig: bytesToHex(schnorr.sign(hexToBytes(id), secret)) };
}

export function verifyEvent(event: NostrEvent): boolean {
  try {
    if (!/^[a-f0-9]{64}$/.test(event.id) || !/^[a-f0-9]{64}$/.test(event.pubkey) || !/^[a-f0-9]{128}$/.test(event.sig)) return false;
    if (!Array.isArray(event.tags) || typeof event.content !== 'string') return false;
    return eventId(event) === event.id && schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), hexToBytes(event.pubkey));
  } catch { return false; }
}

interface Entry extends PoolRelayStatus {
  personal: boolean;
  ws: WebSocket | null;
  timer: ReturnType<typeof setTimeout> | null;
  backoffMs: number;
}

interface Pending { event: NostrEvent; bytes: number; accepted: Set<string>; rejected: Set<string> }

export class NostrRelayPool {
  private entries = new Map<string, Entry>();
  private tags: string[] = [];
  private seen = new Set<string>();
  private pending = new Map<string, Pending>();
  private byEventId = new Map<string, string>();
  private stopped = true;
  private sync: Record<string, number> = {};
  private syncTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private handlers: {
    onEnvelope: (mailboxTag: string, payload: string, relayUrl: string) => void;
    onStatus: (relays: PoolRelayStatus[]) => void;
    onAccepted?: (key: string, relayUrl: string) => void;
  }) {
    try { this.sync = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}') as Record<string, number>; } catch { /* start from a full week */ }
  }

  /** Applies the enabled relay list without dropping healthy connections. */
  setRelays(relays: PoolRelayConfig[]) {
    const wanted = new Map(relays.map((relay) => [relay.url, relay]));
    for (const [url, entry] of this.entries) {
      if (!wanted.has(url)) { this.entries.delete(url); this.drop(entry); }
    }
    for (const { url, personal } of wanted.values()) {
      const existing = this.entries.get(url);
      if (existing) { existing.personal = personal; continue; }
      const entry: Entry = { url, personal, connected: false, connecting: false, accepted: 0, received: 0, ws: null, timer: null, backoffMs: 2500 };
      this.entries.set(url, entry);
      if (!this.stopped) this.open(entry);
    }
    this.emit();
  }

  /** Opens all relays now, skipping any back-off wait (used when the network returns). */
  connect() {
    this.stopped = false;
    for (const entry of this.entries.values()) if (!entry.ws) this.open(entry);
  }

  close() {
    this.stopped = true;
    for (const entry of this.entries.values()) this.drop(entry);
    if (this.syncTimer) { clearTimeout(this.syncTimer); this.syncTimer = null; this.saveSync(); }
    this.emit();
  }

  subscribeTags(tags: string[]) {
    const next = [...new Set(tags.filter(Boolean))].slice(0, 100);
    if (next.join() === this.tags.join()) return;
    this.tags = next;
    for (const entry of this.entries.values()) this.subscribe(entry);
  }

  connectedCount() { return [...this.entries.values()].filter((entry) => entry.connected).length; }

  /**
   * Queues a sealed payload for every relay; `key` makes repeated calls idempotent.
   * Returns how many relays got it for the first time in this call.
   */
  publish(key: string, mailboxTag: string, payload: string): number {
    let item = this.pending.get(key);
    if (!item) {
      const event = sealEvent(mailboxTag, payload);
      item = { event, bytes: payload.length + 600, accepted: new Set(), rejected: new Set() };
      this.pending.set(key, item);
      this.byEventId.set(event.id, key);
      this.seen.add(event.id);
      while (this.pending.size > MAX_PENDING) this.forget(this.pending.keys().next().value as string);
    }
    let sent = 0;
    for (const entry of this.entries.values()) if (this.push(entry, item)) sent += 1;
    return sent;
  }

  /** Called once the recipient's signed receipt arrives. */
  forget(key: string) {
    const item = this.pending.get(key);
    if (!item) return;
    this.pending.delete(key);
    this.byEventId.delete(item.event.id);
  }

  private push(entry: Entry, item: Pending): boolean {
    if (!entry.connected || !entry.ws || item.accepted.has(entry.url) || item.rejected.has(entry.url)) return false;
    if (item.bytes > (entry.personal ? PERSONAL_RELAY_MAX_BYTES : PUBLIC_RELAY_MAX_BYTES)) return false;
    try { entry.ws.send(JSON.stringify(['EVENT', item.event])); return true; } catch { return false; }
  }

  private drop(entry: Entry) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    const ws = entry.ws;
    entry.ws = null;
    entry.connected = false;
    entry.connecting = false;
    try { ws?.close(); } catch { /* already closed */ }
  }

  private open(entry: Entry) {
    if (this.stopped || this.entries.get(entry.url) !== entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    let ws: WebSocket;
    try { ws = new WebSocket(entry.url); } catch { entry.lastError = 'نشانی رله معتبر نیست.'; return this.emit(); }
    entry.ws = ws;
    entry.connecting = true;
    const timeout = setTimeout(() => { if (entry.ws === ws && !entry.connected) ws.close(); }, 9000);
    let openedAt = 0;
    ws.onopen = () => {
      clearTimeout(timeout);
      if (entry.ws !== ws) return ws.close();
      openedAt = Date.now();
      entry.connected = true;
      entry.connecting = false;
      entry.lastError = undefined;
      this.subscribe(entry);
      for (const item of this.pending.values()) this.push(entry, item);
      this.emit();
    };
    ws.onmessage = (message) => { if (entry.ws === ws) this.receive(entry, String(message.data)); };
    ws.onerror = () => { entry.lastError = 'اتصال برقرار نشد.'; };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (entry.ws !== ws) return;
      entry.ws = null;
      entry.connected = false;
      entry.connecting = false;
      if (openedAt && Date.now() - openedAt > 30_000) entry.backoffMs = 2500;
      // Blocked relays are tried less and less often, which protects the battery.
      if (!this.stopped) entry.timer = setTimeout(() => this.open(entry), entry.backoffMs * (0.8 + Math.random() * 0.4));
      entry.backoffMs = Math.min(5 * 60_000, entry.backoffMs * 1.8);
      this.emit();
    };
    this.emit();
  }

  private subscribe(entry: Entry) {
    if (!entry.connected || !entry.ws || !this.tags.length) return;
    const week = Math.floor(Date.now() / 1000) - SEALED_TTL_S;
    // One hour overlap covers clock differences between phones.
    const since = Math.max(week, (this.sync[`${entry.url}#${this.tags[0]}`] || 0) - 3600);
    try { entry.ws.send(JSON.stringify(['REQ', 'pasargad', { kinds: [SEALED_KIND], '#t': this.tags, since }])); } catch { /* reconnect resubscribes */ }
  }

  private receive(entry: Entry, raw: string) {
    let frame: unknown[];
    try { frame = JSON.parse(raw) as unknown[]; } catch { return; }
    if (!Array.isArray(frame)) return;
    if (frame[0] === 'EVENT') {
      const event = frame[2] as NostrEvent;
      if (!event || event.kind !== SEALED_KIND || this.seen.has(event.id) || !verifyEvent(event)) return;
      this.seen.add(event.id);
      if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value as string);
      const tag = event.tags.find((item) => item[0] === 't')?.[1];
      if (!tag || !this.tags.includes(tag)) return;
      entry.received += 1;
      this.emit();
      this.handlers.onEnvelope(tag, event.content, entry.url);
    } else if (frame[0] === 'EOSE') {
      this.sync[`${entry.url}#${this.tags[0]}`] = Math.floor(Date.now() / 1000);
      if (!this.syncTimer) this.syncTimer = setTimeout(() => { this.syncTimer = null; this.saveSync(); }, 2000);
    } else if (frame[0] === 'OK') {
      const key = this.byEventId.get(String(frame[1]));
      const item = key && this.pending.get(key);
      if (!key || !item) return;
      const reason = String(frame[3] || '');
      if (frame[2] === true || reason.startsWith('duplicate')) {
        item.accepted.add(entry.url);
        entry.accepted += 1;
        this.handlers.onAccepted?.(key, entry.url);
      } else {
        entry.lastError = `رله پیام را نپذیرفت: ${reason.slice(0, 80)}`;
        if (!reason.startsWith('rate-limited')) item.rejected.add(entry.url);
      }
      this.emit();
    }
  }

  private saveSync() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(this.sync)); } catch { /* optional */ } }

  private emit() {
    this.handlers.onStatus([...this.entries.values()].map(({ url, connected, connecting, accepted, received, lastError }) => ({ url, connected, connecting, accepted, received, lastError })));
  }
}
