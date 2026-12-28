/**
 * Globally unique username registry & signed channel subscription helpers.
 *
 * Security & Privacy:
 * - Zero phone number, email, IP, or location data ever sent or stored.
 * - Every username claim and channel subscribe/unsubscribe event is signed
 *   with the user's Ed25519 private key and verified cryptographically.
 * - One Ed25519 public key owns at most one unique username, and each
 *   username can only ever belong to one public key.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from './encoding';
import type { LocalIdentity } from './types';

export const USERNAME_LABEL = 'pasargad-username-v1:';
export const CHSUB_LABEL = 'pasargad-chsub-v1:';
export const USERNAME_RE = /^[a-z0-9._]{3,24}$/;
export const PUBKEY_RE = /^[A-Za-z0-9_-]{43}$/;
export const CHANNEL_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

export interface SignedUsernameClaim {
  username: string;
  ed25519Public: string;
  createdAt: number;
  sig: string;
}

export interface SignedChannelSubscription {
  channelId: string;
  ed25519Public: string;
  active: boolean;
  createdAt: number;
  sig: string;
}

export function normalizeUsername(raw: string): string {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
}

export function validateUsernameFormat(raw: string): { ok: true; username: string } | { ok: false; error: string } {
  const username = normalizeUsername(raw);
  if (username.length < 3 || username.length > 24) {
    return { ok: false, error: 'شناسه کاربری باید بین ۳ تا ۲۴ کاراکتر باشد.' };
  }
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: 'فقط حروف انگلیسی کوچک، عدد، نقطه و زیرخط مجاز است.' };
  }
  if (username.startsWith('.') || username.endsWith('.') || username.includes('..')) {
    return { ok: false, error: 'شناسه نمی‌تواند با نقطه شروع/تمام شود یا دو نقطه پشت‌سرهم داشته باشد.' };
  }
  return { ok: true, username };
}

export function canonicalUsernamePayload(username: string, ed25519Public: string, createdAt: number): Uint8Array {
  return utf8ToBytes(`${USERNAME_LABEL}${JSON.stringify([username, ed25519Public, createdAt])}`);
}

export function signUsernameClaim(identity: LocalIdentity, rawUsername: string, createdAt = Date.now()): SignedUsernameClaim {
  const check = validateUsernameFormat(rawUsername);
  if (!check.ok) throw new Error(check.error);
  const sig = bytesToBase64Url(
    ed25519.sign(
      canonicalUsernamePayload(check.username, identity.ed25519Public, createdAt),
      base64UrlToBytes(identity.ed25519Private),
    ),
  );
  return { username: check.username, ed25519Public: identity.ed25519Public, createdAt, sig };
}

export function verifyUsernameClaim(claim: SignedUsernameClaim): boolean {
  try {
    if (!claim || typeof claim.username !== 'string' || typeof claim.ed25519Public !== 'string' || typeof claim.sig !== 'string') {
      return false;
    }
    const fmt = validateUsernameFormat(claim.username);
    if (!fmt.ok || fmt.username !== claim.username) return false;
    if (!PUBKEY_RE.test(claim.ed25519Public)) return false;
    if (!Number.isSafeInteger(claim.createdAt) || claim.createdAt < 0 || claim.createdAt > Date.now() + 120_000) {
      return false;
    }
    return ed25519.verify(
      base64UrlToBytes(claim.sig),
      canonicalUsernamePayload(claim.username, claim.ed25519Public, claim.createdAt),
      base64UrlToBytes(claim.ed25519Public),
    );
  } catch {
    return false;
  }
}

export function canonicalChannelSubPayload(
  channelId: string,
  ed25519Public: string,
  active: boolean,
  createdAt: number,
): Uint8Array {
  return utf8ToBytes(`${CHSUB_LABEL}${JSON.stringify([channelId, ed25519Public, active, createdAt])}`);
}

export function signChannelSubscription(
  identity: LocalIdentity,
  channelId: string,
  active: boolean,
  createdAt = Date.now(),
): SignedChannelSubscription {
  if (!CHANNEL_ID_RE.test(channelId)) throw new Error('شناسه کانال نامعتبر است.');
  const sig = bytesToBase64Url(
    ed25519.sign(
      canonicalChannelSubPayload(channelId, identity.ed25519Public, active, createdAt),
      base64UrlToBytes(identity.ed25519Private),
    ),
  );
  return { channelId, ed25519Public: identity.ed25519Public, active, createdAt, sig };
}

export function verifyChannelSubscription(sub: SignedChannelSubscription): boolean {
  try {
    if (!sub || typeof sub.channelId !== 'string' || typeof sub.ed25519Public !== 'string' || typeof sub.sig !== 'string') {
      return false;
    }
    if (!CHANNEL_ID_RE.test(sub.channelId) || !PUBKEY_RE.test(sub.ed25519Public) || typeof sub.active !== 'boolean') {
      return false;
    }
    if (!Number.isSafeInteger(sub.createdAt) || sub.createdAt < 0 || sub.createdAt > Date.now() + 120_000) {
      return false;
    }
    return ed25519.verify(
      base64UrlToBytes(sub.sig),
      canonicalChannelSubPayload(sub.channelId, sub.ed25519Public, sub.active, sub.createdAt),
      base64UrlToBytes(sub.ed25519Public),
    );
  } catch {
    return false;
  }
}

/** Client-side API helper: check availability without exposing any private user data. */
export async function checkUsernameAvailability(
  rawUsername: string,
  myPubKey?: string,
): Promise<{ ok: boolean; available: boolean; username: string; ownedByMe?: boolean; error?: string }> {
  const fmt = validateUsernameFormat(rawUsername);
  if (!fmt.ok) return { ok: false, available: false, username: normalizeUsername(rawUsername), error: fmt.error };
  try {
    const params = new URLSearchParams({ u: fmt.username });
    if (myPubKey && PUBKEY_RE.test(myPubKey)) params.set('pk', myPubKey);
    const res = await fetch(`/api/v1/usernames/check?${params.toString()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, available: false, username: fmt.username, error: data?.error || 'بررسی ناموفق بود.' };
    return {
      ok: true,
      available: Boolean(data.available),
      username: data.username || fmt.username,
      ownedByMe: Boolean(data.ownedByMe),
    };
  } catch {
    return { ok: false, available: false, username: fmt.username, error: 'ارتباط با رله بررسی شناسه برقرار نشد.' };
  }
}

/** Client-side API helper: register/update globally unique signed username claim. */
export async function claimUsernameRemote(
  identity: LocalIdentity,
  rawUsername: string,
): Promise<{ ok: true; username: string; claim: SignedUsernameClaim } | { ok: false; error: string; taken?: boolean; offline?: boolean }> {
  const fmt = validateUsernameFormat(rawUsername);
  if (!fmt.ok) return { ok: false, error: fmt.error };
  const claim = signUsernameClaim(identity, fmt.username);
  try {
    const res = await fetch('/api/v1/usernames/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(claim),
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      const taken = res.status === 409 || data?.code === 'USERNAME_TAKEN';
      return {
        ok: false,
        taken,
        error: taken
          ? 'این شناسه کاربری قبلاً توسط شخص دیگری ثبت شده است.'
          : data?.error || 'ثبت شناسه انجام نشد.',
      };
    }
    return { ok: true, username: fmt.username, claim };
  } catch {
    return { ok: false, offline: true, error: 'برای ثبت یکتای شناسه باید به شبکه متصل باشید.' };
  }
}

/** Client-side API helper: fetch real deduplicated subscriber count (privacy-preserving: count only). */
export async function fetchChannelSubscribers(channelId: string): Promise<{ count: number } | null> {
  if (!CHANNEL_ID_RE.test(channelId)) return null;
  try {
    const res = await fetch(`/api/v1/channels/${encodeURIComponent(channelId)}/subscribers`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.ok) return null;
    return {
      count: Number(data.count || 0),
    };
  } catch {
    return null;
  }
}

/** Client-side API helper: submit signed channel subscribe/unsubscribe event. */
export async function submitChannelSubscriptionRemote(
  identity: LocalIdentity,
  channelId: string,
  active: boolean,
): Promise<{ ok: boolean; count?: number; sub: SignedChannelSubscription }> {
  const sub = signChannelSubscription(identity, channelId, active);
  try {
    const res = await fetch(`/api/v1/channels/${encodeURIComponent(channelId)}/subscribers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub),
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) return { ok: false, sub };
    return { ok: true, count: Number(data.count || 0), sub };
  } catch {
    return { ok: false, sub };
  }
}
