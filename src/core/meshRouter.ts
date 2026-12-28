/**
 * Meshtastic-inspired Flooding Mesh Routing Header, Duplicate Suppression,
 * NodeDB, and Multi-Hop Traceroute Engine.
 * Reference: Meshtastic MeshPacket 16-byte cleartext header specification.
 *
 * Header layout (16 bytes):
 *   [0..3]  destinationId (uint32, 0xFFFFFFFF = broadcast)
 *   [4..7]  senderId      (uint32 short node address)
 *   [8..11] packetId      (uint32 unique packet identifier)
 *   [12]    flags: bits 0..2 = hopLimit (0..7), bit 3 = wantAck,
 *                  bit 4 = viaRelay, bits 5..7 = hopStart (0..7)
 *   [13]    channelHash   (1-byte XOR hash of channel name/key)
 *   [14]    nextHop       (last byte of preferred next-hop node ID, 0 = flood)
 *   [15]    relayNode     (last byte of most recent relaying node ID)
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  concatBytes,
  randomBytes,
  utf8ToBytes,
} from './encoding';

export const MESH_HEADER_BYTES = 16;
export const MESH_BROADCAST_ADDR = 0xffffffff;
export const MESH_MAX_HOP_LIMIT = 7; // 3-bit protocol ceiling matching Meshtastic
export const MESH_DEFAULT_HOP_LIMIT = 4;

export type MeshMedium =
  | 'wifi-direct'
  | 'lan'
  | 'webrtc-btp'
  | 'ble-gatt'
  | 'ws-relay'
  | 'nostr'
  | 'mqtt'
  | 'broadcast';

export interface MeshPacketHeader {
  destinationId: number;
  senderId: number;
  packetId: number;
  hopLimit: number; // 0..7
  hopStart: number; // 0..7
  wantAck: boolean;
  viaRelay: boolean;
  channelHash: number; // 0..255
  nextHop: number; // 0..255
  relayNode: number; // 0..255
}

export const MESH_EPHEMERAL_ROTATION_MS = 15 * 60 * 1000; // 15-minute rotating epoch
export const MESH_ACK_MAX_SKEW_MS = 5 * 60 * 1000; // ±5-minute ACK replay freshness window
export const MESH_MAX_PACKET_BYTES = 64 * 1024;
export const MESH_MAX_BLE_PACKET_BYTES = 16 * 1024;

export interface MeshNodeEntry {
  nodeId: string; // 8 hex chars (ephemeral rotating tag)
  shortAddr: number;
  displayName?: string;
  medium: MeshMedium;
  lastHopDistance: number;
  lastSeenAt: number;
  packetsSeen: number;
  lastRttMs?: number;
  stabilityScore?: number; // 0..100
  bandwidthTier?: 'low' | 'medium' | 'high';
}

export interface TracerouteHop {
  nodeId: string;
  medium: MeshMedium;
  ts: number;
  rttMs?: number;
}

export interface TracerouteResult {
  requestId: string;
  targetId: string;
  startedAt: number;
  completedAt?: number;
  forwardPath: TracerouteHop[];
  reversePath: TracerouteHop[];
}

export function nodeIdToUint32(idHex: string): number {
  const clean = idHex.replace(/[^a-f0-9]/gi, '').padEnd(8, '0').slice(0, 8);
  return parseInt(clean, 16) >>> 0;
}

export function uint32ToNodeId(addr: number): string {
  return (addr >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic 8-hex node ID derived from SHA-256(Ed25519 public key).
 * Guarantees TS and Android Kotlin derive identical node addresses and never
 * collapse to 0x00000000 or 0xffffffff (broadcast).
 */
export function deriveNodeIdHex(ed25519PublicBase64Url: string): string {
  const pubBytes = base64UrlToBytes(ed25519PublicBase64Url);
  const digest = sha256(pubBytes);
  let addr = new DataView(digest.buffer, digest.byteOffset, 4).getUint32(0, false);
  if (addr === 0 || addr === MESH_BROADCAST_ADDR) {
    addr = new DataView(digest.buffer, digest.byteOffset + 4, 4).getUint32(0, false) || 1;
    if (addr === MESH_BROADCAST_ADDR) addr = MESH_BROADCAST_ADDR - 1;
  }
  return uint32ToNodeId(addr);
}

/**
 * Generates a fresh random 8-hex ephemeral routing ID (never 0x00000000 or 0xffffffff).
 * Prevents passive observers from linking a device across sessions or time buckets.
 */
export function createEphemeralNodeId(): string {
  while (true) {
    const b = randomBytes(4);
    const addr = new DataView(b.buffer).getUint32(0, false);
    if (addr !== 0 && addr !== MESH_BROADCAST_ADDR) {
      return uint32ToNodeId(addr);
    }
  }
}

/**
 * Derives an unlinkable rotating 8-hex routing tag for a given time bucket.
 * Passive observers cannot correlate tags across epochs without knowing the seed.
 */
export function deriveEphemeralRoutingTag(
  seedHex: string,
  nowMs = Date.now(),
  windowMs = MESH_EPHEMERAL_ROTATION_MS
): string {
  const epoch = Math.floor(nowMs / windowMs);
  const digest = sha256(utf8ToBytes(`${epoch}:${seedHex}`));
  let addr = new DataView(digest.buffer, digest.byteOffset, 4).getUint32(0, false);
  if (addr === 0 || addr === MESH_BROADCAST_ADDR) addr = 0x01020304;
  return uint32ToNodeId(addr);
}

/** 1-byte XOR channel hash matching Meshtastic channelHash convention. */
export function computeChannelHash(channelName: string, keyBytes?: Uint8Array): number {
  const name = utf8ToBytes(channelName);
  let hash = 0;
  for (const b of name) hash ^= b;
  if (keyBytes) {
    for (const b of keyBytes) hash ^= b;
  }
  return hash & 0xff;
}

export function encodeMeshHeader(h: MeshPacketHeader): Uint8Array {
  const out = new Uint8Array(MESH_HEADER_BYTES);
  const view = new DataView(out.buffer);
  view.setUint32(0, h.destinationId >>> 0, false);
  view.setUint32(4, h.senderId >>> 0, false);
  view.setUint32(8, h.packetId >>> 0, false);

  const hopLimit = Math.max(0, Math.min(MESH_MAX_HOP_LIMIT, h.hopLimit));
  const hopStart = Math.max(0, Math.min(MESH_MAX_HOP_LIMIT, h.hopStart));
  const flags =
    (hopLimit & 0x07) |
    (h.wantAck ? 0x08 : 0) |
    (h.viaRelay ? 0x10 : 0) |
    ((hopStart & 0x07) << 5);

  out[12] = flags;
  out[13] = h.channelHash & 0xff;
  out[14] = h.nextHop & 0xff;
  out[15] = h.relayNode & 0xff;
  return out;
}

export function decodeMeshHeader(bytes: Uint8Array): MeshPacketHeader | null {
  if (bytes.length < MESH_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = bytes[12];
  return {
    destinationId: view.getUint32(0, false),
    senderId: view.getUint32(4, false),
    packetId: view.getUint32(8, false),
    hopLimit: flags & 0x07,
    wantAck: (flags & 0x08) !== 0,
    viaRelay: (flags & 0x10) !== 0,
    hopStart: (flags >>> 5) & 0x07,
    channelHash: bytes[13],
    nextHop: bytes[14],
    relayNode: bytes[15],
  };
}

export function createPacketId(): number {
  const b = randomBytes(4);
  return new DataView(b.buffer).getUint32(0, false);
}

export function packMeshPacket(header: MeshPacketHeader, payload: Uint8Array): Uint8Array {
  return concatBytes(encodeMeshHeader(header), payload);
}

export function unpackMeshPacket(frame: Uint8Array): { header: MeshPacketHeader; payload: Uint8Array } | null {
  const header = decodeMeshHeader(frame);
  if (!header) return null;
  return { header, payload: frame.subarray(MESH_HEADER_BYTES) };
}

export interface RouteDecision {
  action: 'drop_duplicate' | 'deliver_only' | 'deliver_and_forward' | 'forward_only';
  updatedHeader?: MeshPacketHeader;
  hopsTaken: number;
}

/**
 * Meshtastic-style Flooding Router with bounded duplicate suppression cache,
 * NodeDB tracking, and multi-hop traceroute records.
 */
export class MeshFloodRouter {
  readonly myAddr: number;
  readonly myNodeId: string;
  private seen = new Map<string, number>(); // "sender:packetId" -> expiresAt
  private nodes = new Map<string, MeshNodeEntry>();
  private traces = new Map<string, TracerouteResult>();
  private maxSeen: number;
  private seenTtlMs: number;

  forwardedCount = 0;
  duplicatesSuppressed = 0;
  deliveredCount = 0;

  constructor(myNodeIdHex: string, options?: { maxSeen?: number; seenTtlMs?: number }) {
    this.myAddr = nodeIdToUint32(myNodeIdHex);
    this.myNodeId = uint32ToNodeId(this.myAddr);
    this.maxSeen = options?.maxSeen ?? 2048;
    this.seenTtlMs = options?.seenTtlMs ?? 10 * 60 * 1000;
  }

  private dedupKey(senderId: number, packetId: number): string {
    return `${uint32ToNodeId(senderId)}:${packetId >>> 0}`;
  }

  private pruneSeen(now: number) {
    for (const [k, exp] of this.seen) {
      if (exp <= now) this.seen.delete(k);
    }
    while (this.seen.size > this.maxSeen) {
      const oldest = this.seen.keys().next().value;
      if (!oldest) break;
      this.seen.delete(oldest);
    }
  }

  /** Creates a new outgoing packet header originating from this node. */
  createHeader(params?: {
    destinationId?: number;
    hopLimit?: number;
    wantAck?: boolean;
    channelHash?: number;
  }): MeshPacketHeader {
    const hop = Math.max(0, Math.min(MESH_MAX_HOP_LIMIT, params?.hopLimit ?? MESH_DEFAULT_HOP_LIMIT));
    const packetId = createPacketId();
    // Pre-mark our own packet so echoes returning via flood are suppressed
    this.seen.set(this.dedupKey(this.myAddr, packetId), Date.now() + this.seenTtlMs);
    return {
      destinationId: params?.destinationId ?? MESH_BROADCAST_ADDR,
      senderId: this.myAddr,
      packetId,
      hopLimit: hop,
      hopStart: hop,
      wantAck: Boolean(params?.wantAck),
      viaRelay: false,
      channelHash: params?.channelHash ?? computeChannelHash('pasargad-mesh'),
      nextHop: 0,
      relayNode: this.myAddr & 0xff,
    };
  }

  /** Evaluates an incoming packet header and returns whether to deliver/forward/drop. */
  processIncoming(
    header: MeshPacketHeader,
    medium: MeshMedium,
    senderDisplayName?: string,
    now = Date.now()
  ): RouteDecision {
    this.pruneSeen(now);
    const key = this.dedupKey(header.senderId, header.packetId);
    if (this.seen.has(key)) {
      this.duplicatesSuppressed += 1;
      return { action: 'drop_duplicate', hopsTaken: Math.max(0, header.hopStart - header.hopLimit) };
    }
    this.seen.set(key, now + this.seenTtlMs);

    const hopsTaken = Math.max(0, header.hopStart - header.hopLimit);
    const senderHex = uint32ToNodeId(header.senderId);
    if (header.senderId !== this.myAddr) {
      const existing = this.nodes.get(senderHex);
      this.nodes.set(senderHex, {
        nodeId: senderHex,
        shortAddr: header.senderId,
        displayName: senderDisplayName || existing?.displayName,
        medium,
        lastHopDistance: hopsTaken,
        lastSeenAt: now,
        packetsSeen: (existing?.packetsSeen || 0) + 1,
        lastRttMs: existing?.lastRttMs,
      });
    }

    const isForMe = header.destinationId === this.myAddr || header.destinationId === MESH_BROADCAST_ADDR;
    const canForward = header.hopLimit > 0 && header.destinationId !== this.myAddr;

    if (isForMe) this.deliveredCount += 1;

    if (canForward) {
      this.forwardedCount += 1;
      const updatedHeader: MeshPacketHeader = {
        ...header,
        hopLimit: header.hopLimit - 1,
        viaRelay: true,
        relayNode: this.myAddr & 0xff,
      };
      return {
        action: isForMe ? 'deliver_and_forward' : 'forward_only',
        updatedHeader,
        hopsTaken,
      };
    }

    return {
      action: isForMe ? 'deliver_only' : 'drop_duplicate',
      hopsTaken,
    };
  }

  recordTracerouteStart(targetId: string): TracerouteResult {
    const requestId = bytesToHex(randomBytes(6));
    const entry: TracerouteResult = {
      requestId,
      targetId,
      startedAt: Date.now(),
      forwardPath: [{ nodeId: this.myNodeId, medium: 'broadcast', ts: Date.now() }],
      reversePath: [],
    };
    this.traces.set(requestId, entry);
    return entry;
  }

  recordTracerouteReply(params: {
    requestId: string;
    fromNodeId: string;
    medium: MeshMedium;
    forwardPath: TracerouteHop[];
    reversePath: TracerouteHop[];
  }): TracerouteResult | null {
    const existing = this.traces.get(params.requestId);
    const now = Date.now();
    const rttMs = existing ? Math.max(1, now - existing.startedAt) : undefined;
    const result: TracerouteResult = {
      requestId: params.requestId,
      targetId: params.fromNodeId,
      startedAt: existing?.startedAt ?? now,
      completedAt: now,
      forwardPath: params.forwardPath,
      reversePath: [
        ...params.reversePath,
        { nodeId: this.myNodeId, medium: params.medium, ts: now, rttMs },
      ],
    };
    this.traces.set(params.requestId, result);
    const node = this.nodes.get(params.fromNodeId);
    if (node && rttMs !== undefined) {
      node.lastRttMs = rttMs;
    }
    return result;
  }

  /** Computes a composite privacy-safe link-quality score (no per-device RSSI logged/exposed). */
  scoreNode(entry: MeshNodeEntry, now = Date.now()): number {
    const ageSec = Math.max(0, (now - entry.lastSeenAt) / 1000);
    const freshness = ageSec < 15 ? 30 : ageSec < 60 ? 22 : ageSec < 300 ? 12 : 2;
    const mediumBonus =
      entry.medium === 'wifi-direct' ? 28
        : entry.medium === 'lan' || entry.medium === 'webrtc-btp' ? 25
          : entry.medium === 'ble-gatt' ? 16
            : entry.medium === 'broadcast' ? 18
              : 12;
    const hopPenalty = entry.lastHopDistance * 7;
    const rttPenalty = entry.lastRttMs ? Math.min(18, entry.lastRttMs / 50) : 0;
    const stability = entry.stabilityScore !== undefined ? (entry.stabilityScore / 100) * 20 : 10;
    return Math.round(Math.max(0, freshness + mediumBonus + stability - hopPenalty - rttPenalty));
  }

  /** Updates or inserts privacy-safe link telemetry for a discovered neighbor (zero MAC/RSSI). */
  updateNodeMetrics(
    nodeIdHex: string,
    medium: MeshMedium,
    metrics: { rttMs?: number; stabilityScore?: number; displayName?: string; hopDistance?: number },
    now = Date.now()
  ): MeshNodeEntry {
    const addr = nodeIdToUint32(nodeIdHex);
    const nodeId = uint32ToNodeId(addr);
    const existing = this.nodes.get(nodeId);
    const bandwidthTier: 'low' | 'medium' | 'high' =
      medium === 'wifi-direct' || medium === 'lan' || medium === 'webrtc-btp'
        ? 'high'
        : medium === 'ble-gatt'
          ? 'low'
          : 'medium';
    const next: MeshNodeEntry = {
      nodeId,
      shortAddr: addr,
      displayName: metrics.displayName || existing?.displayName,
      medium,
      lastHopDistance: metrics.hopDistance ?? existing?.lastHopDistance ?? 1,
      lastSeenAt: now,
      packetsSeen: (existing?.packetsSeen || 0) + 1,
      lastRttMs: metrics.rttMs ?? existing?.lastRttMs,
      stabilityScore: metrics.stabilityScore ?? existing?.stabilityScore ?? 75,
      bandwidthTier,
    };
    this.nodes.set(nodeId, next);
    return next;
  }

  /** Selects the highest-scoring next-hop candidate (excluding optional broken mediums). */
  selectBestNextHop(excludeMediums: MeshMedium[] = [], now = Date.now()): MeshNodeEntry | null {
    const excluded = new Set(excludeMediums);
    const ranked = [...this.nodes.values()]
      .filter((n) => !excluded.has(n.medium))
      .sort((a, b) => this.scoreNode(b, now) - this.scoreNode(a, now));
    return ranked[0] || null;
  }

  /** Returns alternate relay paths sorted by quality score for failover. */
  selectAlternateRoutes(primaryMedium?: MeshMedium, now = Date.now()): MeshNodeEntry[] {
    return [...this.nodes.values()]
      .filter((n) => n.medium !== primaryMedium)
      .sort((a, b) => this.scoreNode(b, now) - this.scoreNode(a, now));
  }

  getNodes(): MeshNodeEntry[] {
    return [...this.nodes.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  getTraces(): TracerouteResult[] {
    return [...this.traces.values()].sort((a, b) => (b.completedAt || b.startedAt) - (a.completedAt || a.startedAt)).slice(0, 12);
  }

  getStats() {
    return {
      myNodeId: this.myNodeId,
      knownNodes: this.nodes.size,
      seenCacheSize: this.seen.size,
      forwardedCount: this.forwardedCount,
      duplicatesSuppressed: this.duplicatesSuppressed,
      deliveredCount: this.deliveredCount,
    };
  }
}

// ---------------------------------------------------------------------------
// End-to-End Sealed Multi-Hop Relay Frame (A -> B -> C)
// Immutable core is Ed25519-signed by origin A; intermediate hop B verifies
// signature + TTL + duplicate cache, decrements hopLimit, appends hopTrace,
// and forwards opaque ciphertext WITHOUT being able to read plaintext.
// ---------------------------------------------------------------------------
export interface RoutedMeshFrame {
  v: 1;
  sourceNodeId: string;
  targetNodeId: string; // 8-hex node ID or 'ffffffff' for broadcast
  packetId: string; // unique hex id
  hopStart: number;
  hopLimit: number;
  ttlExpiresAt: number;
  /** Opaque encrypted ciphertext payload (GEREH1:... or BTP base64url). */
  payloadB64: string;
  senderPubKey: string; // Ed25519 public key (base64url)
  signature: string; // Ed25519 signature over immutable core
  hopTrace: Array<{ nodeId: string; medium: MeshMedium; ts: number }>;
}

function routedCoreBytes(f: Pick<RoutedMeshFrame, 'v' | 'sourceNodeId' | 'targetNodeId' | 'packetId' | 'hopStart' | 'ttlExpiresAt' | 'payloadB64' | 'senderPubKey'>): Uint8Array {
  return utf8ToBytes(
    JSON.stringify([
      'iran-routed-mesh-v1',
      f.v,
      f.sourceNodeId,
      f.targetNodeId,
      f.packetId,
      f.hopStart,
      f.ttlExpiresAt,
      f.payloadB64,
      f.senderPubKey,
    ])
  );
}

export function createRoutedFrame(params: {
  sourceNodeId: string;
  targetNodeId: string;
  senderEd25519Public: string;
  senderEd25519Private: string;
  opaquePayload: Uint8Array;
  originMedium: MeshMedium;
  hopLimit?: number;
  ttlMs?: number;
  packetId?: string;
  now?: number;
}): RoutedMeshFrame {
  const now = params.now ?? Date.now();
  const hop = Math.max(1, Math.min(MESH_MAX_HOP_LIMIT, params.hopLimit ?? MESH_DEFAULT_HOP_LIMIT));
  const packetId = params.packetId || bytesToHex(randomBytes(6));
  const payloadB64 = bytesToBase64Url(params.opaquePayload);
  const ttlExpiresAt = now + (params.ttlMs ?? 24 * 60 * 60 * 1000);
  const core = {
    v: 1 as const,
    sourceNodeId: params.sourceNodeId.slice(0, 8),
    targetNodeId: params.targetNodeId.slice(0, 8),
    packetId,
    hopStart: hop,
    ttlExpiresAt,
    payloadB64,
    senderPubKey: params.senderEd25519Public,
  };
  const sig = ed25519.sign(routedCoreBytes(core), base64UrlToBytes(params.senderEd25519Private));
  return {
    ...core,
    hopLimit: hop,
    signature: bytesToBase64Url(sig),
    hopTrace: [{ nodeId: core.sourceNodeId, medium: params.originMedium, ts: now }],
  };
}

export function verifyRoutedFrame(
  frame: RoutedMeshFrame,
  now = Date.now()
): { ok: true } | { ok: false; reason: string } {
  if (!frame || frame.v !== 1) return { ok: false, reason: 'BAD_VERSION' };
  if (!frame.sourceNodeId || !frame.targetNodeId || !frame.packetId) return { ok: false, reason: 'MISSING_FIELDS' };
  if (frame.ttlExpiresAt <= now) return { ok: false, reason: 'TTL_EXPIRED' };
  if (frame.hopLimit < 0 || frame.hopLimit > MESH_MAX_HOP_LIMIT) return { ok: false, reason: 'BAD_HOP_LIMIT' };
  if (!Array.isArray(frame.hopTrace) || frame.hopTrace.length > MESH_MAX_HOP_LIMIT + 2) {
    return { ok: false, reason: 'BAD_HOP_TRACE' };
  }
  try {
    const valid = ed25519.verify(
      base64UrlToBytes(frame.signature),
      routedCoreBytes(frame),
      base64UrlToBytes(frame.senderPubKey)
    );
    if (!valid) return { ok: false, reason: 'INVALID_SIGNATURE' };
  } catch {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }
  return { ok: true };
}

/**
 * Processes an incoming multi-hop RoutedMeshFrame at node B (or final node C).
 * Enforces signature verification, TTL, loop prevention, hopLimit, and dedup.
 */
export function evaluateRoutedHop(params: {
  frame: RoutedMeshFrame;
  myNodeId: string;
  incomingMedium: MeshMedium;
  seenKeys: Set<string>;
  now?: number;
}):
  | { action: 'deliver'; payload: Uint8Array; hopsTaken: number }
  | { action: 'forward'; nextFrame: RoutedMeshFrame; hopsTaken: number }
  | { action: 'deliver_and_forward'; payload: Uint8Array; nextFrame: RoutedMeshFrame; hopsTaken: number }
  | { action: 'drop'; reason: string } {
  const { frame, myNodeId, incomingMedium, seenKeys } = params;
  const now = params.now ?? Date.now();
  const cleanMyId = myNodeId.slice(0, 8);

  const check = verifyRoutedFrame(frame, now);
  if (!check.ok) return { action: 'drop', reason: check.reason };

  const dedupKey = `${frame.sourceNodeId}:${frame.packetId}`;
  if (seenKeys.has(dedupKey)) return { action: 'drop', reason: 'DUPLICATE' };

  // Loop prevention: drop if our node already appears in hopTrace
  if (frame.hopTrace.some((h) => h.nodeId === cleanMyId)) {
    return { action: 'drop', reason: 'LOOP_DETECTED' };
  }

  seenKeys.add(dedupKey);
  const hopsTaken = Math.max(1, frame.hopStart - frame.hopLimit + 1);
  const isForMe = frame.targetNodeId === cleanMyId || frame.targetNodeId === 'ffffffff';
  const payload = base64UrlToBytes(frame.payloadB64);

  if (frame.hopLimit <= 0 || frame.targetNodeId === cleanMyId) {
    return isForMe
      ? { action: 'deliver', payload, hopsTaken }
      : { action: 'drop', reason: 'HOP_LIMIT_EXHAUSTED' };
  }

  const nextFrame: RoutedMeshFrame = {
    ...frame,
    hopLimit: frame.hopLimit - 1,
    hopTrace: [...frame.hopTrace, { nodeId: cleanMyId, medium: incomingMedium, ts: now }],
  };

  if (isForMe) {
    return { action: 'deliver_and_forward', payload, nextFrame, hopsTaken };
  }
  return { action: 'forward', nextFrame, hopsTaken };
}

// ---------------------------------------------------------------------------
// Signed End-to-End Delivery Receipt (ACK: C -> B -> A)
// Proves the intended recipient verified and accepted the packet offline.
// ---------------------------------------------------------------------------
export interface MeshDeliveryReceipt {
  v: 1;
  type: 'ack';
  packetId: string;
  originNodeId: string; // original sender ephemeral/routing ID
  recipientNodeId: string; // final receiver ID
  recipientPubKey: string; // Ed25519 public key of C
  hopsTaken: number;
  medium: MeshMedium;
  ackedAt: number;
  nonce?: string; // random replay-protection nonce
  signature: string; // Ed25519 signature by C over receipt core
}

function receiptCoreBytes(r: Omit<MeshDeliveryReceipt, 'signature'>): Uint8Array {
  return utf8ToBytes(
    JSON.stringify([
      'iran-mesh-ack-v1',
      r.v,
      r.packetId,
      r.originNodeId,
      r.recipientNodeId,
      r.recipientPubKey,
      r.hopsTaken,
      r.medium,
      r.ackedAt,
      ...(r.nonce ? [r.nonce] : []),
    ])
  );
}

export function createDeliveryReceipt(params: {
  frame: RoutedMeshFrame;
  recipientNodeId: string;
  recipientEd25519Public: string;
  recipientEd25519Private: string;
  hopsTaken: number;
  medium: MeshMedium;
  now?: number;
}): MeshDeliveryReceipt {
  const core: Omit<MeshDeliveryReceipt, 'signature'> = {
    v: 1,
    type: 'ack',
    packetId: params.frame.packetId,
    originNodeId: params.frame.sourceNodeId.slice(0, 8),
    recipientNodeId: params.recipientNodeId.slice(0, 8),
    recipientPubKey: params.recipientEd25519Public,
    hopsTaken: Math.max(1, params.hopsTaken),
    medium: params.medium,
    ackedAt: params.now ?? Date.now(),
    nonce: bytesToHex(randomBytes(12)),
  };
  const sig = ed25519.sign(receiptCoreBytes(core), base64UrlToBytes(params.recipientEd25519Private));
  return { ...core, signature: bytesToBase64Url(sig) };
}

export function verifyDeliveryReceipt(
  receipt: MeshDeliveryReceipt,
  expectedOriginNodeId?: string,
  expectedRecipientNodeId?: string,
  options?: { seenAckNonces?: Set<string>; now?: number; maxSkewMs?: number }
): { ok: true } | { ok: false; reason: string } {
  if (!receipt || receipt.v !== 1 || receipt.type !== 'ack') {
    return { ok: false, reason: 'BAD_ACK_FORMAT' };
  }
  const now = options?.now ?? Date.now();
  const maxSkewMs = options?.maxSkewMs ?? MESH_ACK_MAX_SKEW_MS;
  if (!Number.isFinite(receipt.ackedAt) || Math.abs(now - receipt.ackedAt) > maxSkewMs) {
    return { ok: false, reason: 'ACK_TIMESTAMP_OUT_OF_WINDOW' };
  }
  if (expectedOriginNodeId && receipt.originNodeId !== expectedOriginNodeId.slice(0, 8)) {
    return { ok: false, reason: 'ORIGIN_MISMATCH' };
  }
  const derivedRecipient = (() => {
    try { return deriveNodeIdHex(receipt.recipientPubKey); } catch { return ''; }
  })();
  if (!derivedRecipient || derivedRecipient !== receipt.recipientNodeId.slice(0, 8)) {
    return { ok: false, reason: 'RECIPIENT_ID_MISMATCH' };
  }
  if (expectedRecipientNodeId && receipt.recipientNodeId !== expectedRecipientNodeId.slice(0, 8)) {
    return { ok: false, reason: 'RECIPIENT_MISMATCH' };
  }
  if (options?.seenAckNonces && receipt.nonce) {
    const replayKey = `${receipt.packetId}:${receipt.nonce}`;
    if (options.seenAckNonces.has(replayKey)) {
      return { ok: false, reason: 'ACK_REPLAYED' };
    }
  }
  try {
    const valid = ed25519.verify(
      base64UrlToBytes(receipt.signature),
      receiptCoreBytes({
        v: receipt.v,
        type: receipt.type,
        packetId: receipt.packetId,
        originNodeId: receipt.originNodeId,
        recipientNodeId: receipt.recipientNodeId,
        recipientPubKey: receipt.recipientPubKey,
        hopsTaken: receipt.hopsTaken,
        medium: receipt.medium,
        ackedAt: receipt.ackedAt,
        nonce: receipt.nonce,
      }),
      base64UrlToBytes(receipt.recipientPubKey)
    );
    if (!valid) return { ok: false, reason: 'INVALID_ACK_SIGNATURE' };
  } catch {
    return { ok: false, reason: 'INVALID_ACK_SIGNATURE' };
  }
  if (options?.seenAckNonces && receipt.nonce) {
    options.seenAckNonces.add(`${receipt.packetId}:${receipt.nonce}`);
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Constant-Bucket Wire Padding (Metadata Privacy)
// Hides exact plaintext message length inside uniform power-of-two/fixed buckets.
// Format: [4B big-endian plaintextLen][plaintext bytes][random filler bytes]
// ---------------------------------------------------------------------------
export const MESH_PADDING_BUCKETS = [256, 512, 1024, 2048, 4096] as const;

export function padMeshPayload(payload: Uint8Array, minBucket = 256): Uint8Array {
  const needed = 4 + payload.length;
  let targetSize = MESH_PADDING_BUCKETS.find((b) => b >= Math.max(minBucket, needed));
  if (!targetSize) {
    // Round up to next 1024-byte boundary for larger payloads
    targetSize = Math.ceil(needed / 1024) * 1024;
  }
  const out = new Uint8Array(targetSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.length, false);
  out.set(payload, 4);
  if (needed < targetSize) {
    out.set(randomBytes(targetSize - needed), needed);
  }
  return out;
}

export function unpadMeshPayload(padded: Uint8Array): Uint8Array | null {
  if (padded.length < 4) return null;
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const len = view.getUint32(0, false);
  if (4 + len > padded.length) return null;
  return padded.slice(4, 4 + len);
}


