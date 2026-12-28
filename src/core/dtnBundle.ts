/**
 * Serval Rhizome-inspired Delay-Tolerant Networking (DTN) Bundle Manifest Protocol.
 * Reference: Serval Project — Rhizome store-and-forward bundle specification.
 *
 * Each bundle pairs a compact, Ed25519-signed manifest with an opaque payload
 * (such as an E2EE GEREH1 envelope, signed channel post, or encrypted media blob).
 * Peers perform anti-entropy manifest inventory diffs and only fetch missing or
 * strictly newer bundle versions.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  utf8ToBytes,
} from './encoding';
import type { LocalIdentity } from './types';

export type DtnService = 'meshms' | 'channel' | 'social' | 'asset';

export const DTN_MAX_PAYLOAD_BYTES = 256 * 1024;
export const DTN_DEFAULT_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
export const DTN_MAX_TTL_MS = 31 * 24 * 60 * 60 * 1000; // 31 days

export interface DtnBundleManifest {
  /** 256-bit (64 hex chars) deterministic Bundle ID (BID). */
  id: string;
  /** Strictly increasing version number for bundle updates. */
  version: number;
  /** Rhizome-style service namespace. */
  service: DtnService;
  /** Originating node fingerprint (SID). */
  senderSid: string;
  /** Opaque recipient mailboxTag, or '*' for broadcast/channel bundles. */
  recipientTag: string;
  /** Exact payload byte size. */
  size: number;
  /** SHA-256 hex digest of payload bytes. */
  hash: string;
  /** Priority (0 = background, 1 = normal, 2 = high, 3 = urgent). */
  priority: 0 | 1 | 2 | 3;
  createdAt: number;
  expiresAt: number;
  /** Ed25519 public key (base64url) of bundle signer. */
  pk: string;
  /** Ed25519 signature (base64url) over canonical manifest string. */
  sig: string;
}

export interface DtnBundle {
  manifest: DtnBundleManifest;
  payload: Uint8Array;
}

export interface DtnInventoryEntry {
  id: string;
  version: number;
  service: DtnService;
  size: number;
  expiresAt: number;
}

export interface WireDtnBundle {
  id: string;
  version: number;
  service: DtnService;
  senderSid: string;
  recipientTag: string;
  size: number;
  expiresAt: number;
  manifestJson: string;
  payloadB64: string;
}

function canonicalManifestInput(m: Omit<DtnBundleManifest, 'sig'>): Uint8Array {
  return utf8ToBytes(
    JSON.stringify([
      'pasargad-rhizome-v1',
      m.id,
      m.version,
      m.service,
      m.senderSid,
      m.recipientTag,
      m.size,
      m.hash,
      m.priority,
      m.createdAt,
      m.expiresAt,
      m.pk,
    ])
  );
}

/** Computes a deterministic 64-hex-char Bundle ID from signer pubkey + logical key. */
export function deriveBundleId(senderPubKey: string, logicalName: string): string {
  return bytesToHex(sha256(utf8ToBytes(`rhizome-bid:${senderPubKey}:${logicalName}`)));
}

/** Creates and signs a new Serval Rhizome-style DTN bundle. */
export function createSignedDtnBundle(params: {
  identity: LocalIdentity;
  logicalName: string;
  service: DtnService;
  payload: Uint8Array;
  recipientTag?: string;
  version?: number;
  priority?: 0 | 1 | 2 | 3;
  ttlMs?: number;
}): DtnBundle {
  const {
    identity,
    logicalName,
    service,
    payload,
    recipientTag = '*',
    version = 1,
    priority = 1,
    ttlMs = DTN_DEFAULT_TTL_MS,
  } = params;

  if (payload.length > DTN_MAX_PAYLOAD_BYTES) {
    throw new Error('اندازهٔ بستهٔ DTN از حد مجاز بیشتر است.');
  }
  const now = Date.now();
  const safeTtl = Math.min(DTN_MAX_TTL_MS, Math.max(60_000, ttlMs));
  const id = deriveBundleId(identity.ed25519Public, logicalName);
  const hash = bytesToHex(sha256(payload));

  const unsigned: Omit<DtnBundleManifest, 'sig'> = {
    id,
    version: Math.max(1, Math.floor(version)),
    service,
    senderSid: identity.id,
    recipientTag,
    size: payload.length,
    hash,
    priority,
    createdAt: now,
    expiresAt: now + safeTtl,
    pk: identity.ed25519Public,
  };

  const sig = ed25519.sign(
    canonicalManifestInput(unsigned),
    base64UrlToBytes(identity.ed25519Private)
  );

  return {
    manifest: { ...unsigned, sig: bytesToBase64Url(sig) },
    payload,
  };
}

/**
 * Cryptographically verifies a DTN bundle's manifest signature,
 * expiration window, size ceiling, and SHA-256 payload digest.
 */
export function verifyDtnBundle(
  bundle: DtnBundle,
  now = Date.now()
): { ok: true } | { ok: false; reason: string } {
  const { manifest: m, payload } = bundle;
  if (!m || !/^[a-f0-9]{64}$/.test(m.id)) return { ok: false, reason: 'INVALID_BID' };
  if (!Number.isSafeInteger(m.version) || m.version < 1) return { ok: false, reason: 'INVALID_VERSION' };
  if (!['meshms', 'channel', 'social', 'asset'].includes(m.service)) return { ok: false, reason: 'INVALID_SERVICE' };
  if (m.expiresAt <= now) return { ok: false, reason: 'EXPIRED' };
  if (m.expiresAt > now + DTN_MAX_TTL_MS + 60_000) return { ok: false, reason: 'TTL_TOO_LONG' };
  if (payload.length !== m.size || m.size > DTN_MAX_PAYLOAD_BYTES) return { ok: false, reason: 'SIZE_MISMATCH' };

  const actualHash = bytesToHex(sha256(payload));
  if (actualHash !== m.hash) return { ok: false, reason: 'PAYLOAD_HASH_MISMATCH' };

  try {
    const valid = ed25519.verify(
      base64UrlToBytes(m.sig),
      canonicalManifestInput(m),
      base64UrlToBytes(m.pk)
    );
    if (!valid) return { ok: false, reason: 'INVALID_SIGNATURE' };
  } catch {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }

  return { ok: true };
}

/** Rhizome version monotonicity: only accept if unseen or strictly newer version. */
export function shouldAcceptBundleUpdate(
  existing: Pick<DtnBundleManifest, 'version' | 'expiresAt'> | undefined,
  incoming: Pick<DtnBundleManifest, 'version' | 'expiresAt'>,
  now = Date.now()
): boolean {
  if (incoming.expiresAt <= now) return false;
  if (!existing || existing.expiresAt <= now) return true;
  return incoming.version > existing.version;
}

/** Anti-entropy diff: returns IDs from peer inventory that are missing or newer locally. */
export function diffBundleInventory(
  local: Map<string, Pick<DtnBundleManifest, 'version' | 'expiresAt'>>,
  remote: DtnInventoryEntry[],
  now = Date.now()
): string[] {
  const wanted: string[] = [];
  for (const item of remote) {
    if (!item || !/^[a-f0-9]{64}$/.test(item.id)) continue;
    if (shouldAcceptBundleUpdate(local.get(item.id), item, now)) {
      wanted.push(item.id);
    }
  }
  return wanted;
}

export function encodeWireBundle(bundle: DtnBundle): WireDtnBundle {
  return {
    id: bundle.manifest.id,
    version: bundle.manifest.version,
    service: bundle.manifest.service,
    senderSid: bundle.manifest.senderSid,
    recipientTag: bundle.manifest.recipientTag,
    size: bundle.manifest.size,
    expiresAt: bundle.manifest.expiresAt,
    manifestJson: JSON.stringify(bundle.manifest),
    payloadB64: bytesToBase64Url(bundle.payload),
  };
}

export function decodeWireBundle(wire: WireDtnBundle): DtnBundle | null {
  try {
    const manifest = JSON.parse(wire.manifestJson) as DtnBundleManifest;
    const payload = base64UrlToBytes(wire.payloadB64);
    const bundle: DtnBundle = { manifest, payload };
    return verifyDtnBundle(bundle).ok ? bundle : null;
  } catch {
    return null;
  }
}

/** Bounded local DTN bundle store with priority eviction & anti-entropy summaries. */
export class DtnBundleStore {
  private bundles = new Map<string, DtnBundle>();
  private maxBundles: number;

  constructor(maxBundles = 200) {
    this.maxBundles = maxBundles;
  }

  put(bundle: DtnBundle, now = Date.now()): { accepted: boolean; reason?: string } {
    const check = verifyDtnBundle(bundle, now);
    if (!check.ok) return { accepted: false, reason: check.reason };
    const existing = this.bundles.get(bundle.manifest.id);
    if (!shouldAcceptBundleUpdate(existing?.manifest, bundle.manifest, now)) {
      return { accepted: false, reason: 'STALE_OR_DUPLICATE_VERSION' };
    }
    this.prune(now);
    if (this.bundles.size >= this.maxBundles && !existing) {
      // Evict lowest priority, then soonest-expiring bundle
      const candidate = [...this.bundles.values()].sort(
        (a, b) => a.manifest.priority - b.manifest.priority || a.manifest.expiresAt - b.manifest.expiresAt
      )[0];
      if (candidate) this.bundles.delete(candidate.manifest.id);
    }
    this.bundles.set(bundle.manifest.id, bundle);
    return { accepted: true };
  }

  get(id: string, now = Date.now()): DtnBundle | undefined {
    const b = this.bundles.get(id);
    if (!b) return undefined;
    if (b.manifest.expiresAt <= now) {
      this.bundles.delete(id);
      return undefined;
    }
    return b;
  }

  listInventory(now = Date.now()): DtnInventoryEntry[] {
    this.prune(now);
    return [...this.bundles.values()].map((b) => ({
      id: b.manifest.id,
      version: b.manifest.version,
      service: b.manifest.service,
      size: b.manifest.size,
      expiresAt: b.manifest.expiresAt,
    }));
  }

  listManifests(now = Date.now()): DtnBundleManifest[] {
    this.prune(now);
    return [...this.bundles.values()]
      .map((b) => b.manifest)
      .sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
  }

  remove(id: string): void {
    this.bundles.delete(id);
  }

  prune(now = Date.now()): number {
    let removed = 0;
    for (const [id, b] of this.bundles) {
      if (b.manifest.expiresAt <= now) {
        this.bundles.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.bundles.clear();
  }

  get size(): number {
    return this.bundles.size;
  }
}
