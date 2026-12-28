/**
 * Zemzeme / Bitchat-inspired Nostr NIP-01 Ephemeral Relay Transport Layer.
 * Reference: whisperbit-labs/zemzeme-android & Nostr NIP-01 specification.
 *
 * Security & privacy design:
 * - Zero account / phone number / identity correlation: signs events using an
 *   ephemeral secp256k1 keypair via real BIP-340 Schnorr signatures.
 * - Transports ONLY already-E2EE-encrypted GEREH1 ciphertext envelopes inside
 *   ephemeral kind 20077 events tagged with blinded mailbox hashes (`t`).
 * - Verifies SHA-256 event ID and Schnorr signature on every incoming event.
 * - Connects concurrently to public Nostr WebSocket relays + optional local relay.
 */
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from './encoding';

/** Ephemeral NIP-16/NIP-01 kind (20000..29999) — relays do not permanently archive. */
export const NOSTR_EPHEMERAL_KIND = 20077;

export const DEFAULT_NOSTR_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://relay.primal.net',
  'wss://relay.nostr.band',
  'wss://nostr.mom',
  'wss://offchain.pub',
  'wss://nostr.oxtr.dev',
  'wss://relay.current.fyi',
  'wss://nostr.bitcoiner.social',
];

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface NostrRelayStatus {
  url: string;
  connected: boolean;
  connecting: boolean;
  sentCount: number;
  receivedCount: number;
  lastError?: string;
}

export interface NostrPoolSnapshot {
  ephemeralPubkey: string;
  connectedRelays: number;
  totalRelays: number;
  relays: NostrRelayStatus[];
  eventsSent: number;
  eventsReceived: number;
  eventsRejected: number;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Computes canonical NIP-01 event ID: sha256(JSON([0, pubkey, created_at, kind, tags, content])). */
export function computeNostrEventId(event: Omit<NostrEvent, 'id' | 'sig'>): string {
  const serialized = JSON.stringify([
    0,
    event.pubkey,
    event.created_at,
    event.kind,
    event.tags,
    event.content,
  ]);
  return bytesToHex(sha256(utf8ToBytes(serialized)));
}

/** Generates a fresh ephemeral secp256k1 keypair for anonymous Nostr relay transport. */
export function createEphemeralNostrKeyPair(): { privateKeyHex: string; publicKeyHex: string } {
  const priv = schnorr.utils.randomSecretKey();
  const pub = schnorr.getPublicKey(priv);
  return {
    privateKeyHex: bytesToHex(priv),
    publicKeyHex: bytesToHex(pub),
  };
}

/** Builds and Schnorr-signs a spec-compliant NIP-01 ephemeral event. */
export function signNostrEvent(params: {
  privateKeyHex: string;
  mailboxTag: string;
  ciphertextPayload: string;
  kind?: number;
  createdAt?: number;
}): NostrEvent {
  const privBytes = hexToBytes(params.privateKeyHex);
  const pubHex = bytesToHex(schnorr.getPublicKey(privBytes));
  const unsigned: Omit<NostrEvent, 'id' | 'sig'> = {
    pubkey: pubHex,
    created_at: params.createdAt ?? Math.floor(Date.now() / 1000),
    kind: params.kind ?? NOSTR_EPHEMERAL_KIND,
    tags: [['t', params.mailboxTag]],
    content: params.ciphertextPayload,
  };
  const id = computeNostrEventId(unsigned);
  const sig = bytesToHex(schnorr.sign(hexToBytes(id), privBytes));
  return { ...unsigned, id, sig };
}

/** Strictly verifies NIP-01 event ID integrity and BIP-340 Schnorr signature. */
export function verifyNostrEvent(event: NostrEvent): boolean {
  try {
    if (
      !event ||
      typeof event.id !== 'string' ||
      !/^[a-f0-9]{64}$/.test(event.id) ||
      typeof event.pubkey !== 'string' ||
      !/^[a-f0-9]{64}$/.test(event.pubkey) ||
      typeof event.sig !== 'string' ||
      !/^[a-f0-9]{128}$/.test(event.sig) ||
      !Array.isArray(event.tags) ||
      typeof event.content !== 'string'
    ) {
      return false;
    }
    const expectedId = computeNostrEventId({
      pubkey: event.pubkey,
      created_at: event.created_at,
      kind: event.kind,
      tags: event.tags,
      content: event.content,
    });
    if (expectedId !== event.id) return false;
    return schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), hexToBytes(event.pubkey));
  } catch {
    return false;
  }
}

interface RelayEntry {
  url: string;
  ws: WebSocket | null;
  connected: boolean;
  connecting: boolean;
  sentCount: number;
  receivedCount: number;
  lastError?: string;
  reconnectTimer: number | null;
  backoffMs: number;
}

/**
 * Multi-relay NIP-01 WebSocket transport pool for censorship-resistant
 * blind mailbox delivery alongside MQTT and local WebRTC mesh.
 */
export class NostrRelayPool {
  readonly keys = createEphemeralNostrKeyPair();
  private relays = new Map<string, RelayEntry>();
  private subscribedTags = new Set<string>();
  private seenIds = new Set<string>();
  private subId = `pg-${Math.random().toString(16).slice(2, 8)}`;
  private stopped = false;

  private eventsSent = 0;
  private eventsReceived = 0;
  private eventsRejected = 0;

  constructor(
    private handlers: {
      onEnvelope: (mailboxTag: string, payload: string, relayUrl: string, event: NostrEvent) => void;
      onStatus: (snapshot: NostrPoolSnapshot) => void;
    },
    initialRelays: string[] = DEFAULT_NOSTR_RELAYS
  ) {
    for (const url of initialRelays) this.addRelay(url, false);
  }

  private emit() {
    const list: NostrRelayStatus[] = [...this.relays.values()].map((r) => ({
      url: r.url,
      connected: r.connected,
      connecting: r.connecting,
      sentCount: r.sentCount,
      receivedCount: r.receivedCount,
      lastError: r.lastError,
    }));
    this.handlers.onStatus({
      ephemeralPubkey: this.keys.publicKeyHex,
      connectedRelays: list.filter((r) => r.connected).length,
      totalRelays: list.length,
      relays: list,
      eventsSent: this.eventsSent,
      eventsReceived: this.eventsReceived,
      eventsRejected: this.eventsRejected,
    });
  }

  addRelay(rawUrl: string, autoConnect = true): boolean {
    const url = rawUrl.trim();
    if (!/^wss?:\/\//i.test(url)) return false;
    if (this.relays.has(url)) return true;
    const entry: RelayEntry = {
      url,
      ws: null,
      connected: false,
      connecting: false,
      sentCount: 0,
      receivedCount: 0,
      reconnectTimer: null,
      backoffMs: 2500,
    };
    this.relays.set(url, entry);
    if (autoConnect && !this.stopped) this.openRelay(entry);
    if (autoConnect) this.emit();
    return true;
  }

  removeRelay(url: string) {
    const entry = this.relays.get(url);
    if (!entry) return;
    if (entry.reconnectTimer) window.clearTimeout(entry.reconnectTimer);
    try { entry.ws?.close(); } catch { /* noop */ }
    this.relays.delete(url);
    this.emit();
  }

  connect() {
    this.stopped = false;
    for (const entry of this.relays.values()) {
      if (!entry.ws || entry.ws.readyState === WebSocket.CLOSED) {
        this.openRelay(entry);
      }
    }
  }

  private openRelay(entry: RelayEntry) {
    if (this.stopped) return;
    if (entry.reconnectTimer) {
      window.clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
    entry.connecting = true;
    entry.connected = false;
    this.emit();

    let ws: WebSocket;
    try {
      ws = new WebSocket(entry.url);
    } catch {
      entry.connecting = false;
      entry.lastError = 'امکان بازکردن اتصال WebSocket نیست.';
      this.scheduleReconnect(entry);
      return;
    }
    entry.ws = ws;

    const timer = window.setTimeout(() => {
      if (entry.ws === ws && !entry.connected) {
        try { ws.close(); } catch { /* noop */ }
      }
    }, 6000);

    ws.onopen = () => {
      window.clearTimeout(timer);
      entry.connected = true;
      entry.connecting = false;
      entry.lastError = undefined;
      entry.backoffMs = 2500;
      this.sendSub(entry);
      this.emit();
    };

    ws.onmessage = (ev) => {
      this.handleMessage(entry, String(ev.data || ''));
    };

    ws.onerror = () => {
      entry.lastError = 'خطا در ارتباط با رله Nostr';
    };

    ws.onclose = () => {
      window.clearTimeout(timer);
      entry.connected = false;
      entry.connecting = false;
      if (entry.ws === ws) entry.ws = null;
      this.emit();
      if (!this.stopped) this.scheduleReconnect(entry);
    };
  }

  private scheduleReconnect(entry: RelayEntry) {
    if (this.stopped || !this.relays.has(entry.url)) return;
    entry.reconnectTimer = window.setTimeout(() => this.openRelay(entry), entry.backoffMs);
    entry.backoffMs = Math.min(30_000, Math.round(entry.backoffMs * 1.6));
  }

  private sendSub(entry: RelayEntry) {
    if (!entry.ws || entry.ws.readyState !== WebSocket.OPEN) return;
    if (this.subscribedTags.size === 0) return;
    const filter = {
      kinds: [NOSTR_EPHEMERAL_KIND],
      '#t': [...this.subscribedTags].slice(0, 80),
      since: Math.floor(Date.now() / 1000) - 3600,
    };
    try {
      entry.ws.send(JSON.stringify(['REQ', this.subId, filter]));
    } catch { /* noop */ }
  }

  subscribeTags(tags: string[]) {
    let changed = false;
    for (const t of tags) {
      if (t && !this.subscribedTags.has(t)) {
        this.subscribedTags.add(t);
        changed = true;
      }
    }
    if (changed) {
      for (const entry of this.relays.values()) {
        if (entry.connected) this.sendSub(entry);
      }
    }
  }

  publishEncrypted(mailboxTag: string, ciphertextPayload: string): { event: NostrEvent; sentTo: number } {
    const event = signNostrEvent({
      privateKeyHex: this.keys.privateKeyHex,
      mailboxTag,
      ciphertextPayload,
    });
    this.seenIds.add(event.id);
    let sentTo = 0;
    const frame = JSON.stringify(['EVENT', event]);
    for (const entry of this.relays.values()) {
      if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
        try {
          entry.ws.send(frame);
          entry.sentCount += 1;
          sentTo += 1;
        } catch { /* noop */ }
      }
    }
    if (sentTo > 0) this.eventsSent += 1;
    this.emit();
    return { event, sentTo };
  }

  private handleMessage(entry: RelayEntry, raw: string) {
    try {
      const msg = JSON.parse(raw) as unknown[];
      if (!Array.isArray(msg) || msg[0] !== 'EVENT' || !msg[2]) return;
      const event = msg[2] as NostrEvent;
      if (this.seenIds.has(event.id)) return;
      if (!verifyNostrEvent(event)) {
        this.eventsRejected += 1;
        this.emit();
        return;
      }
      this.seenIds.add(event.id);
      if (this.seenIds.size > 4096) {
        const first = this.seenIds.values().next().value;
        if (first) this.seenIds.delete(first);
      }
      const tag = event.tags.find((t) => t[0] === 't' && typeof t[1] === 'string')?.[1] || '';
      entry.receivedCount += 1;
      this.eventsReceived += 1;
      this.emit();
      if (tag && event.content) {
        this.handlers.onEnvelope(tag, event.content, entry.url, event);
      }
    } catch {
      // ignore malformed relay messages
    }
  }

  getSnapshot(): NostrPoolSnapshot {
    const list: NostrRelayStatus[] = [...this.relays.values()].map((r) => ({
      url: r.url,
      connected: r.connected,
      connecting: r.connecting,
      sentCount: r.sentCount,
      receivedCount: r.receivedCount,
      lastError: r.lastError,
    }));
    return {
      ephemeralPubkey: this.keys.publicKeyHex,
      connectedRelays: list.filter((r) => r.connected).length,
      totalRelays: list.length,
      relays: list,
      eventsSent: this.eventsSent,
      eventsReceived: this.eventsReceived,
      eventsRejected: this.eventsRejected,
    };
  }

  close(silent = false) {
    this.stopped = true;
    for (const entry of this.relays.values()) {
      if (entry.reconnectTimer) window.clearTimeout(entry.reconnectTimer);
      try { entry.ws?.close(); } catch { /* noop */ }
      entry.ws = null;
      entry.connected = false;
      entry.connecting = false;
    }
    if (!silent) this.emit();
  }
}
