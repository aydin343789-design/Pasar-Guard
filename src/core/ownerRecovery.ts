import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { deriveFingerprint, deriveMailboxTag } from './crypto';
import { base64UrlToBytes, bytesToBase64Url, randomBytes, utf8ToBytes } from './encoding';
import type { LocalIdentity } from './types';

const LOOKUP_PREFIX = 'pasargad-owner-recovery-lookup-v1:';
const AAD = utf8ToBytes('pasargad-owner-identity-recovery-v1');
const KDF_ITERATIONS = 120_000;
const MAX_RECOVERY_CIPHERTEXT = 128 * 1024;

export interface OwnerRecoveryBundle {
  v: 1;
  salt: string;
  nonce: string;
  ct: string;
}

export function createOwnerRecoveryCode(): string {
  // 192 bits from the platform CSPRNG; the code is never sent to the Worker.
  return bytesToBase64Url(randomBytes(24));
}

export function ownerRecoveryLookup(code: string): string {
  return bytesToBase64Url(sha256(utf8ToBytes(LOOKUP_PREFIX + normalizeRecoveryCode(code))));
}

function normalizeRecoveryCode(code: string): string {
  const clean = code.trim().replace(/\s+/g, '');
  if (!/^[A-Za-z0-9_-]{32}$/.test(clean)) throw new Error('کد بازیابی باید ۳۲ نویسه باشد.');
  return clean;
}

function deriveRecoveryKey(code: string, salt: Uint8Array): Uint8Array {
  return pbkdf2(sha256, utf8ToBytes(normalizeRecoveryCode(code)), salt, {
    c: KDF_ITERATIONS,
    dkLen: 32,
  });
}

export function encryptOwnerIdentity(identity: LocalIdentity, code: string): OwnerRecoveryBundle {
  assertOwnerIdentity(identity);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = deriveRecoveryKey(code, salt);
  const ct = chacha20poly1305(key, nonce, AAD).encrypt(utf8ToBytes(JSON.stringify(identity)));
  return {
    v: 1,
    salt: bytesToBase64Url(salt),
    nonce: bytesToBase64Url(nonce),
    ct: bytesToBase64Url(ct),
  };
}

export function decryptOwnerIdentity(bundle: OwnerRecoveryBundle, code: string): LocalIdentity {
  if (!bundle || bundle.v !== 1) throw new Error('نسخهٔ پشتیبان معتبر نیست.');
  const salt = base64UrlToBytes(bundle.salt);
  const nonce = base64UrlToBytes(bundle.nonce);
  const ct = base64UrlToBytes(bundle.ct);
  if (salt.length !== 16 || nonce.length !== 12 || ct.length < 16 || ct.length > MAX_RECOVERY_CIPHERTEXT) {
    throw new Error('ساختار پشتیبان بازیابی معتبر نیست.');
  }
  const key = deriveRecoveryKey(code, salt);
  const plain = chacha20poly1305(key, nonce, AAD).decrypt(ct);
  const identity = JSON.parse(new TextDecoder().decode(plain)) as LocalIdentity;
  assertOwnerIdentity(identity);
  return identity;
}

export function assertOwnerIdentity(identity: LocalIdentity): void {
  const expectedOwnerPublicKey = '2Oi-qhUNAI9CJyHfrUSqhcG9_4UIWAw6Y298_aHnlI4';
  if (!identity || identity.ed25519Public !== expectedOwnerPublicKey) {
    throw new Error('این پشتیبان متعلق به هویت مالک پاسارگاد نیست.');
  }
  const privateKey = base64UrlToBytes(identity.ed25519Private);
  const publicKey = base64UrlToBytes(identity.ed25519Public);
  if (privateKey.length !== 32 || publicKey.length !== 32) throw new Error('کلیدهای هویت ناقص هستند.');
  const derivedPublic = ed25519.getPublicKey(privateKey);
  if (bytesToBase64Url(derivedPublic) !== identity.ed25519Public) {
    throw new Error('کلید خصوصی با شناسهٔ مالک مطابقت ندارد.');
  }
  const xPrivate = ed25519.utils.toMontgomerySecret(privateKey);
  const xPublic = ed25519.utils.toMontgomery(publicKey);
  if (bytesToBase64Url(xPrivate) !== identity.x25519Private
    || bytesToBase64Url(xPublic) !== identity.x25519Public
    || identity.id !== deriveFingerprint(identity.ed25519Public)
    || identity.mailboxTag !== deriveMailboxTag(identity.x25519Public)) {
    throw new Error('اطلاعات رمزنگاری هویت مالک ناسازگار است.');
  }
}
