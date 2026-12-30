import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToBase64Url, base64UrlToBytes, randomBytes, utf8ToBytes } from './encoding';

/** Contract-only protocol. It does not open radios or register a native transport. */
export const NATIVE_MESH_PROTOCOL = 'pasargad-native-mesh-v1';
export const SESSION_ALIAS_BYTES = 16;
export const ACK_MAX_SKEW_MS = 5 * 60 * 1000;

export interface NativeMeshSession {
  version: typeof NATIVE_MESH_PROTOCOL;
  alias: string;
  expiresAt: number;
}

export interface NativeMeshChallenge {
  version: typeof NATIVE_MESH_PROTOCOL;
  sessionAlias: string;
  packetDigest: string;
  expiresAt: number;
  signer: string;
  signature: string;
}

export interface NativeMeshAck {
  version: typeof NATIVE_MESH_PROTOCOL;
  packetDigest: string;
  sessionAlias: string;
  acceptedAt: number;
  status: 'accepted' | 'duplicate' | 'rejected';
  signer: string;
  signature: string;
}

function canonicalChallenge(challenge: Omit<NativeMeshChallenge, 'signature'>): Uint8Array {
  return utf8ToBytes([
    challenge.version, challenge.sessionAlias, challenge.packetDigest, String(challenge.expiresAt), challenge.signer,
  ].join('|'));
}

function canonicalAck(ack: Omit<NativeMeshAck, 'signature'>): Uint8Array {
  return utf8ToBytes([
    ack.version, ack.packetDigest, ack.sessionAlias, String(ack.acceptedAt), ack.status, ack.signer,
  ].join('|'));
}

function isAlias(value: string): boolean {
  try { return base64UrlToBytes(value).length === SESSION_ALIAS_BYTES; } catch { return false; }
}

export function createNativeMeshSession(now = Date.now(), ttlMs = 15 * 60 * 1000): NativeMeshSession {
  return {
    version: NATIVE_MESH_PROTOCOL,
    alias: bytesToBase64Url(randomBytes(SESSION_ALIAS_BYTES)),
    expiresAt: now + Math.max(1_000, Math.min(ttlMs, 60 * 60 * 1000)),
  };
}

export function signNativeMeshChallenge(params: {
  sessionAlias: string;
  packetDigest: string;
  expiresAt: number;
  signer: string;
  privateKey: string;
}): NativeMeshChallenge {
  if (!isAlias(params.sessionAlias) || !/^[a-f0-9]{64}$/.test(params.packetDigest)
    || !Number.isSafeInteger(params.expiresAt)) throw new Error('invalid_mesh_challenge');
  const unsigned: Omit<NativeMeshChallenge, 'signature'> = {
    version: NATIVE_MESH_PROTOCOL,
    sessionAlias: params.sessionAlias,
    packetDigest: params.packetDigest,
    expiresAt: params.expiresAt,
    signer: params.signer,
  };
  return { ...unsigned, signature: bytesToBase64Url(ed25519.sign(canonicalChallenge(unsigned), base64UrlToBytes(params.privateKey))) };
}

export function verifyNativeMeshChallenge(
  challenge: NativeMeshChallenge,
  expectedSigner: string,
  now = Date.now(),
  seen = new Set<string>(),
): { ok: true } | { ok: false; reason: 'MALFORMED' | 'STALE' | 'REPLAY' | 'BAD_SIGNATURE' } {
  if (challenge.version !== NATIVE_MESH_PROTOCOL || !isAlias(challenge.sessionAlias)
    || !/^[a-f0-9]{64}$/.test(challenge.packetDigest) || challenge.signer !== expectedSigner
    || !Number.isSafeInteger(challenge.expiresAt)) return { ok: false, reason: 'MALFORMED' };
  if (challenge.expiresAt <= now || challenge.expiresAt > now + 60 * 60 * 1000) return { ok: false, reason: 'STALE' };
  const replayKey = [challenge.packetDigest, challenge.sessionAlias, challenge.signature].join('|');
  if (seen.has(replayKey)) return { ok: false, reason: 'REPLAY' };
  try {
    const { signature: _signature, ...unsigned } = challenge;
    if (!ed25519.verify(base64UrlToBytes(challenge.signature), canonicalChallenge(unsigned), base64UrlToBytes(expectedSigner))) {
      return { ok: false, reason: 'BAD_SIGNATURE' };
    }
  } catch {
    return { ok: false, reason: 'BAD_SIGNATURE' };
  }
  seen.add(replayKey);
  return { ok: true };
}

export function signNativeMeshAck(params: {
  packetDigest: string;
  sessionAlias: string;
  acceptedAt?: number;
  status: NativeMeshAck['status'];
  signer: string;
  privateKey: string;
}): NativeMeshAck {
  if (!isAlias(params.sessionAlias)) throw new Error('invalid_session_alias');
  const unsigned: Omit<NativeMeshAck, 'signature'> = {
    version: NATIVE_MESH_PROTOCOL,
    packetDigest: params.packetDigest,
    sessionAlias: params.sessionAlias,
    acceptedAt: params.acceptedAt ?? Date.now(),
    status: params.status,
    signer: params.signer,
  };
  const signature = ed25519.sign(canonicalAck(unsigned), base64UrlToBytes(params.privateKey));
  return { ...unsigned, signature: bytesToBase64Url(signature) };
}

export function verifyNativeMeshAck(
  ack: NativeMeshAck,
  expectedSigner: string,
  now = Date.now(),
  seen = new Set<string>(),
): { ok: true } | { ok: false; reason: 'MALFORMED' | 'STALE' | 'REPLAY' | 'BAD_SIGNATURE' } {
  if (ack.version !== NATIVE_MESH_PROTOCOL || !isAlias(ack.sessionAlias) || !ack.packetDigest || ack.signer !== expectedSigner) return { ok: false, reason: 'MALFORMED' };
  if (Math.abs(now - ack.acceptedAt) > ACK_MAX_SKEW_MS) return { ok: false, reason: 'STALE' };
  const replayKey = `${ack.packetDigest}|${ack.sessionAlias}|${ack.acceptedAt}|${ack.signature}`;
  if (seen.has(replayKey)) return { ok: false, reason: 'REPLAY' };
  try {
    const { signature: _signature, ...unsigned } = ack;
    const valid = ed25519.verify(base64UrlToBytes(ack.signature), canonicalAck(unsigned), base64UrlToBytes(expectedSigner));
    if (!valid) return { ok: false, reason: 'BAD_SIGNATURE' };
  } catch {
    return { ok: false, reason: 'BAD_SIGNATURE' };
  }
  seen.add(replayKey);
  return { ok: true };
}

/** Wire envelope intentionally contains no MAC/IP/RSSI/SSID/device-name fields. */
export interface NativeMeshWireContract {
  version: typeof NATIVE_MESH_PROTOCOL;
  sessionAlias: string;
  packetDigest: string;
  ciphertext: string;
  ackRequested: boolean;
}

export function validateNativeMeshWire(value: unknown): value is NativeMeshWireContract {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<NativeMeshWireContract>;
  return item.version === NATIVE_MESH_PROTOCOL && typeof item.sessionAlias === 'string' && isAlias(item.sessionAlias)
    && typeof item.packetDigest === 'string' && item.packetDigest.length >= 16
    && typeof item.ciphertext === 'string' && item.ciphertext.length > 0
    && typeof item.ackRequested === 'boolean';
}
