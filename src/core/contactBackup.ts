import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64UrlToBytes, bytesToBase64Url, randomBytes, utf8ToBytes } from './encoding';
import type { Contact, PhoneBookEntry } from './types';

const AAD = utf8ToBytes('pasargad-contacts-backup-v1');
const ITERATIONS = 180_000;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export interface ContactsBackupData {
  contacts: Contact[];
  phoneBook: PhoneBookEntry[];
}

interface ContactsBackupEnvelope {
  app: 'pasargad-contacts';
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  nonce: string;
  ct: string;
  createdAt: number;
}

function deriveKey(passphrase: string, salt: Uint8Array): Uint8Array {
  if (passphrase.trim().length < 8) throw new Error('رمز پشتیبان باید حداقل ۸ نویسه باشد.');
  return pbkdf2(sha256, utf8ToBytes(passphrase), salt, { c: ITERATIONS, dkLen: 32 });
}

export function exportEncryptedContactsBackup(
  contacts: Contact[],
  phoneBook: PhoneBookEntry[],
  passphrase: string,
): string {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const plain = utf8ToBytes(JSON.stringify({ contacts, phoneBook }));
  const ct = chacha20poly1305(key, nonce, AAD).encrypt(plain);
  const envelope: ContactsBackupEnvelope = {
    app: 'pasargad-contacts',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: bytesToBase64Url(salt),
    nonce: bytesToBase64Url(nonce),
    ct: bytesToBase64Url(ct),
    createdAt: Date.now(),
  };
  return JSON.stringify(envelope);
}

export function importEncryptedContactsBackup(raw: string, passphrase: string): ContactsBackupData {
  if (utf8ToBytes(raw).length > MAX_BACKUP_BYTES) throw new Error('حجم فایل پشتیبان بیش از حد مجاز است.');
  let envelope: ContactsBackupEnvelope;
  try {
    envelope = JSON.parse(raw) as ContactsBackupEnvelope;
  } catch {
    throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  }
  if (envelope.app !== 'pasargad-contacts' || envelope.v !== 1 || envelope.kdf !== 'PBKDF2-SHA256') {
    throw new Error('این فایل، پشتیبان مخاطبین پاسارگاد نیست.');
  }
  if (![120_000, ITERATIONS].includes(envelope.iterations)) throw new Error('تنظیمات رمزنگاری فایل پشتیبان معتبر نیست.');
  try {
    const salt = base64UrlToBytes(envelope.salt);
    const nonce = base64UrlToBytes(envelope.nonce);
    const ciphertext = base64UrlToBytes(envelope.ct);
    if (salt.length !== 16 || nonce.length !== 12 || ciphertext.length < 16) {
      throw new Error('ساختار رمزنگاری فایل پشتیبان ناقص است.');
    }
    if (passphrase.trim().length < 8) throw new Error('رمز پشتیبان باید حداقل ۸ نویسه باشد.');
    const key = pbkdf2(sha256, utf8ToBytes(passphrase), salt, { c: envelope.iterations, dkLen: 32 });
    const plaintext = chacha20poly1305(key, nonce, AAD).decrypt(ciphertext);
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<ContactsBackupData>;
    if (!Array.isArray(parsed.contacts) || !Array.isArray(parsed.phoneBook)
      || parsed.contacts.length > 10_000 || parsed.phoneBook.length > 20_000) {
      throw new Error('فهرست مخاطبین داخل پشتیبان معتبر نیست.');
    }
    const contacts = parsed.contacts.filter((item): item is Contact =>
      Boolean(item && typeof item.id === 'string' && typeof item.displayName === 'string'
        && typeof item.ed25519Public === 'string' && typeof item.x25519Public === 'string'
        && typeof item.mailboxTag === 'string' && item.ratchet && typeof item.ratchet.rootKey === 'string'));
    const phoneBook = parsed.phoneBook.filter((item): item is PhoneBookEntry =>
      Boolean(item && typeof item.id === 'string' && typeof item.name === 'string'
        && typeof item.phone === 'string' && ['device', 'manual', 'imported'].includes(item.source)));
    if (contacts.length !== parsed.contacts.length || phoneBook.length !== parsed.phoneBook.length) {
      throw new Error('بعضی از اطلاعات مخاطبین ناقص یا دستکاری‌شده‌اند؛ چیزی وارد نشد.');
    }
    return { contacts, phoneBook };
  } catch (error) {
    if (error instanceof Error && /رمز|پشتیبان|مخاطب|ساختار|فایل/.test(error.message)) throw error;
    throw new Error('رمز پشتیبان اشتباه است یا فایل آسیب دیده است.');
  }
}
