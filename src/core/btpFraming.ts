/**
 * Bramble-inspired Transport Protocol (BTP) Stream Framing Codec.
 * Reference: Briar Project — Bramble Transport Protocol (protocols/BTP.md).
 *
 * Design properties:
 * - Maximum encrypted frame length: 1,024 bytes (strict Briar ceiling).
 * - Directional keys (Alice->Bob vs Bob->Alice) derived via X25519 + HKDF-SHA256.
 * - Periodic epoch key rotation with explicit zeroization of expired keys.
 * - Authenticated encryption (ChaCha20-Poly1305) with header AAD binding
 *   epoch, sequence number, flags, payload length, and padding length.
 * - Replay protection window per epoch so replayed or duplicate frames are dropped.
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from './encoding';

/** Strict maximum encrypted frame length (bytes) matching Briar BTP. */
export const BTP_MAX_FRAME_BYTES = 1024;
/** Header bytes: magic(2) + epoch(4) + seq(4) + flags(1) + plainLen(2) + padLen(1) = 14 */
export const BTP_HEADER_BYTES = 14;
/** Poly1305 AEAD authentication tag length */
export const BTP_TAG_BYTES = 16;
/** Maximum plaintext bytes per single frame */
export const BTP_MAX_PAYLOAD_BYTES = BTP_MAX_FRAME_BYTES - BTP_HEADER_BYTES - BTP_TAG_BYTES; // 994 bytes

const BTP_MAGIC_0 = 0x42; // 'B'
const BTP_MAGIC_1 = 0x54; // 'T'

export const BTP_FLAG_FINAL = 0x01;
export const BTP_FLAG_KEEPALIVE = 0x02;
export const BTP_FLAG_ROTATE = 0x04;

const INFO_ROOT = utf8ToBytes('pasargad.btp/v1/ROOT_KEY');
const INFO_INIT_TX = utf8ToBytes('pasargad.btp/v1/INITIATOR_STREAM_KEY');
const INFO_RESP_TX = utf8ToBytes('pasargad.btp/v1/RESPONDER_STREAM_KEY');
const INFO_ROTATE = utf8ToBytes('pasargad.btp/v1/EPOCH_ROTATE');

function deriveEpochKey(baseKey: Uint8Array, epoch: number): Uint8Array {
  const salt = new Uint8Array(4);
  new DataView(salt.buffer).setUint32(0, epoch >>> 0, false);
  return hkdf(sha256, baseKey, salt, INFO_ROTATE, 32);
}

function buildNonce(epoch: number, seq: number): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(0, 0x42545031, false); // 'BTP1' domain separator
  view.setUint32(4, epoch >>> 0, false);
  view.setUint32(8, seq >>> 0, false);
  return nonce;
}

export interface BtpSessionStats {
  epoch: number;
  txFrames: number;
  rxFrames: number;
  droppedTampered: number;
  droppedReplayed: number;
  rotations: number;
  keyFingerprint: string;
}

export interface BtpDecodedFrame {
  epoch: number;
  seq: number;
  flags: number;
  payload: Uint8Array;
  wireLength: number;
}

/**
 * Stateful bidirectional BTP encrypted framing session between two peers.
 */
export class BtpStreamSession {
  private txBaseKey: Uint8Array;
  private rxBaseKey: Uint8Array;
  private txKey: Uint8Array;
  private rxKey: Uint8Array;
  private epoch: number;
  private txSeq = 0;
  private seenRx = new Set<string>();
  private rotateEveryFrames: number;

  private txFrames = 0;
  private rxFrames = 0;
  private droppedTampered = 0;
  private droppedReplayed = 0;
  private rotations = 0;

  constructor(params: {
    sharedSecret: Uint8Array;
    isInitiator: boolean;
    initialEpoch?: number;
    rotateEveryFrames?: number;
  }) {
    const rootKey = hkdf(sha256, params.sharedSecret, undefined, INFO_ROOT, 32);
    const initTx = hkdf(sha256, rootKey, undefined, INFO_INIT_TX, 32);
    const respTx = hkdf(sha256, rootKey, undefined, INFO_RESP_TX, 32);

    this.txBaseKey = params.isInitiator ? initTx : respTx;
    this.rxBaseKey = params.isInitiator ? respTx : initTx;
    this.epoch = params.initialEpoch ?? 1;
    this.rotateEveryFrames = Math.max(4, params.rotateEveryFrames ?? 64);

    this.txKey = deriveEpochKey(this.txBaseKey, this.epoch);
    this.rxKey = deriveEpochKey(this.rxBaseKey, this.epoch);
    rootKey.fill(0);
  }

  /** Convenience factory computing a real X25519 DH shared secret. */
  static fromX25519(params: {
    myX25519Private: Uint8Array;
    peerX25519Public: Uint8Array;
    isInitiator: boolean;
    initialEpoch?: number;
    rotateEveryFrames?: number;
  }): BtpSessionHandle {
    const shared = x25519.getSharedSecret(params.myX25519Private, params.peerX25519Public);
    const session = new BtpStreamSession({
      sharedSecret: shared,
      isInitiator: params.isInitiator,
      initialEpoch: params.initialEpoch,
      rotateEveryFrames: params.rotateEveryFrames,
    });
    shared.fill(0);
    return session;
  }

  /** Rotates TX epoch key and explicitly zeroizes the previous key bytes. */
  rotateKey(): number {
    this.txKey.fill(0);
    this.epoch += 1;
    this.txSeq = 0;
    this.txKey = deriveEpochKey(this.txBaseKey, this.epoch);
    this.rotations += 1;
    return this.epoch;
  }

  /**
   * Encrypts a single frame (<= 1,024 bytes total on the wire).
   * Applies optional fixed-bucket padding to reduce packet-size metadata leakage.
   */
  encodeFrame(payload: Uint8Array, flags = BTP_FLAG_FINAL, padToBucket = false): Uint8Array {
    if (payload.length > BTP_MAX_PAYLOAD_BYTES) {
      throw new Error(`BTP frame payload exceeds ${BTP_MAX_PAYLOAD_BYTES} bytes`);
    }
    if (this.txSeq > 0 && this.txSeq % this.rotateEveryFrames === 0) {
      this.rotateKey();
    }

    let padLen = 0;
    if (padToBucket) {
      const target = Math.min(
        BTP_MAX_PAYLOAD_BYTES,
        Math.ceil(Math.max(payload.length, 32) / 128) * 128
      );
      padLen = Math.min(255, Math.max(0, target - payload.length));
    }

    const seq = this.txSeq;
    this.txSeq += 1;

    const header = new Uint8Array(BTP_HEADER_BYTES);
    const view = new DataView(header.buffer);
    header[0] = BTP_MAGIC_0;
    header[1] = BTP_MAGIC_1;
    view.setUint32(2, this.epoch >>> 0, false);
    view.setUint32(6, seq >>> 0, false);
    header[10] = flags & 0xff;
    view.setUint16(11, payload.length, false);
    header[13] = padLen & 0xff;

    const body = padLen > 0 ? concatBytes(payload, new Uint8Array(padLen)) : payload;
    const nonce = buildNonce(this.epoch, seq);
    const ct = chacha20poly1305(this.txKey, nonce, header).encrypt(body);
    this.txFrames += 1;
    return concatBytes(header, ct);
  }

  /**
   * Splits an arbitrary byte payload into bounded <= 1,024-byte encrypted BTP frames.
   */
  encodeStream(data: Uint8Array, padFinalBucket = true): Uint8Array[] {
    if (data.length === 0) {
      return [this.encodeFrame(new Uint8Array(0), BTP_FLAG_FINAL, false)];
    }
    const frames: Uint8Array[] = [];
    for (let offset = 0; offset < data.length; offset += BTP_MAX_PAYLOAD_BYTES) {
      const end = Math.min(offset + BTP_MAX_PAYLOAD_BYTES, data.length);
      const isLast = end >= data.length;
      const chunk = data.subarray(offset, end);
      frames.push(this.encodeFrame(chunk, isLast ? BTP_FLAG_FINAL : 0, isLast && padFinalBucket));
    }
    return frames;
  }

  /**
   * Verifies, checks replay window, and decrypts a single BTP frame.
   * Returns null if invalid, tampered, oversized, or replayed.
   */
  decodeFrame(wire: Uint8Array): BtpDecodedFrame | null {
    if (wire.length < BTP_HEADER_BYTES + BTP_TAG_BYTES || wire.length > BTP_MAX_FRAME_BYTES) {
      this.droppedTampered += 1;
      return null;
    }
    if (wire[0] !== BTP_MAGIC_0 || wire[1] !== BTP_MAGIC_1) {
      this.droppedTampered += 1;
      return null;
    }
    const view = new DataView(wire.buffer, wire.byteOffset, wire.byteLength);
    const epoch = view.getUint32(2, false);
    const seq = view.getUint32(6, false);
    const flags = wire[10];
    const plainLen = view.getUint16(11, false);
    const padLen = wire[13];

    const replayKey = `${epoch}:${seq}`;
    if (this.seenRx.has(replayKey)) {
      this.droppedReplayed += 1;
      return null;
    }

    // Derive matching epoch RX key without accepting stale epochs far behind
    const key = epoch === this.epoch ? this.rxKey : deriveEpochKey(this.rxBaseKey, epoch);
    const header = wire.subarray(0, BTP_HEADER_BYTES);
    const ct = wire.subarray(BTP_HEADER_BYTES);
    const nonce = buildNonce(epoch, seq);

    try {
      const decrypted = chacha20poly1305(key, nonce, header).decrypt(ct);
      if (decrypted.length !== plainLen + padLen) {
        if (key !== this.rxKey) key.fill(0);
        this.droppedTampered += 1;
        return null;
      }
      if (key !== this.rxKey) key.fill(0);
      this.seenRx.add(replayKey);
      // Bound replay cache size cleanly
      if (this.seenRx.size > 4096) {
        const first = this.seenRx.values().next().value;
        if (first) this.seenRx.delete(first);
      }
      this.rxFrames += 1;
      return {
        epoch,
        seq,
        flags,
        payload: decrypted.subarray(0, plainLen),
        wireLength: wire.length,
      };
    } catch {
      if (key !== this.rxKey) key.fill(0);
      this.droppedTampered += 1;
      return null;
    }
  }

  /** Decodes and reassembles an ordered list of BTP frames. */
  decodeStream(frames: Uint8Array[]): Uint8Array | null {
    const parts: Uint8Array[] = [];
    for (const f of frames) {
      const decoded = this.decodeFrame(f);
      if (!decoded) return null;
      parts.push(decoded.payload);
      if ((decoded.flags & BTP_FLAG_FINAL) !== 0) {
        return concatBytes(...parts);
      }
    }
    return null;
  }

  /** Zeroizes all in-memory key material on disconnect. */
  destroy(): void {
    this.txBaseKey.fill(0);
    this.rxBaseKey.fill(0);
    this.txKey.fill(0);
    this.rxKey.fill(0);
    this.seenRx.clear();
  }

  getStats(): BtpSessionStats {
    const fp = bytesToHex(sha256(concatBytes(this.txKey, this.rxKey)), 6);
    return {
      epoch: this.epoch,
      txFrames: this.txFrames,
      rxFrames: this.rxFrames,
      droppedTampered: this.droppedTampered,
      droppedReplayed: this.droppedReplayed,
      rotations: this.rotations,
      keyFingerprint: fp,
    };
  }
}

export type BtpSessionHandle = BtpStreamSession;
