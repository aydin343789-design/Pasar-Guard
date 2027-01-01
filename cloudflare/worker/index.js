/**
 * Pasargad Cloud Relay — content-blind Cloudflare Worker.
 *
 * Gives the serverless messenger three optional cloud services:
 *   1. Offline mailboxes: sealed GEREH1 ciphertext for peers who were offline.
 *   2. Web Push: a content-free "new message" notification when the app is closed.
 *   3. Reel media cache: encrypted (ChaCha20-Poly1305) reel chunks for کوروش.
 *
 * The worker never sees plaintext messages, names or phone numbers. Identities
 * are proven with Ed25519 signatures (WebCrypto not required: @noble/curves).
 *
 * Bindings: DB (D1), PUSH (KV). Secrets: VAPID_PRIVATE, VAPID_PUBLIC. Var: VAPID_SUBJECT.
 */
import { ed25519 } from '@noble/curves/ed25519.js';

const VERSION = '1.9.0-membership';
const AUTH_LABEL = 'pasargad-cloud-auth-v1:';
const OWNER_PUBKEY = '2Oi-qhUNAI9CJyHfrUSqhcG9_4UIWAw6Y298_aHnlI4';
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const MAX_WIRE = 400 * 1024;
const MAX_INBOX_PER_BOX = 300;
const INBOX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BLOB_TTL_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_BLOB = 64 * 1024 * 1024;
const PIECE = 96 * 1024;
const PUSH_TTL_S = 60; // KV minimum expiration TTL: 1 push per minute per mailbox
const PUSH_EXPIRY_S = 60 * 24 * 60 * 60;

const PUB = /^[A-Za-z0-9_-]{43}$/;
const BOX = /^[A-Za-z0-9_-]{32}$/;
const ENV_ID = /^[a-f0-9]{24}$/;
const BLOB_ID = /^[a-f0-9]{64}$/;
const CHANNEL_ID = /^[A-Za-z0-9_-]{1,96}$/;
const MAX_REEL_WIRE = 240 * 1024;
const MAX_CHANNEL_WIRE = 240 * 1024;
const CONNECT_ID = /^[a-z0-9][a-z0-9_-]{3,63}$/i;
const CONNECT_POST_ID = /^[A-Za-z0-9:_-]{1,160}$/;
const CONNECT_SYNC_LOCK_MS = 30 * 1000;
const CONNECT_MAX_POSTS = 100;
const CONNECT_DIRECT_FALLBACK = true;
const MAX_OWNER_RECOVERY_CT = 128 * 1024;
const MEMBERSHIP_LABEL = 'pasargad-membership-v1:';
const MEMBERSHIP_TARGET = /^[A-Za-z0-9_-]{32}$/;
const MEMBERSHIP_MAX_TARGETS = 50;
const MEMBERSHIP_OPS_PER_MINUTE = 30; // per key
const MEMBERSHIP_JOINS_PER_HOUR_PER_IP = 200; // new subscriptions per network address

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function b64urlToBytes(value) {
  const clean = String(value || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isBase64Url(value, minBytes, maxBytes) {
  const text = String(value || '');
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return false;
  try {
    const bytes = b64urlToBytes(text);
    return bytes.length >= minBytes && bytes.length <= maxBytes;
  } catch {
    return false;
  }
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function boxFor(pub) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`pasargad-inbox-v1:${pub}`));
  return bytesToB64url(new Uint8Array(digest)).slice(0, 32);
}

/** Verify { pub, ts, sig } over `pasargad-cloud-auth-v1:<ts>` signed by pub. */
async function authenticate(source) {
  const pub = String(source.pub || '');
  const ts = Number(source.ts);
  const sig = String(source.sig || '');
  if (!PUB.test(pub) || !Number.isSafeInteger(ts) || Math.abs(Date.now() - ts) > AUTH_WINDOW_MS || !sig) return null;
  try {
    const ok = ed25519.verify(b64urlToBytes(sig), encoder.encode(`${AUTH_LABEL}${ts}`), b64urlToBytes(pub));
    return ok ? pub : null;
  } catch {
    return null;
  }
}

async function handleOwnerRecoverySave(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub || pub !== OWNER_PUBKEY) return json({ error: 'unauthorized' }, 401);
  const lookup = String(body.lookup || '');
  const bundle = body.bundle;
  if (!/^[A-Za-z0-9_-]{43}$/.test(lookup)
    || !bundle || bundle.v !== 1
    || !isBase64Url(bundle.salt, 16, 16)
    || !isBase64Url(bundle.nonce, 12, 12)
    || !isBase64Url(bundle.ct, 16, MAX_OWNER_RECOVERY_CT)) {
    return json({ error: 'bad_recovery_bundle' }, 400);
  }
  const existing = await env.DB.prepare('SELECT owner_pub FROM owner_recovery WHERE lookup = ?')
    .bind(lookup).first();
  if (existing && existing.owner_pub !== pub) return json({ error: 'recovery_record_conflict' }, 409);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO owner_recovery (lookup, owner_pub, bundle_json, updated_at) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(lookup) DO UPDATE SET bundle_json = excluded.bundle_json, updated_at = excluded.updated_at ' +
    'WHERE owner_recovery.owner_pub = excluded.owner_pub'
  ).bind(lookup, pub, JSON.stringify({ v: 1, salt: bundle.salt, nonce: bundle.nonce, ct: bundle.ct }), now).run();
  return json({ ok: true, stored: true });
}

async function handleOwnerRecoveryLoad(request, env) {
  const body = await readJson(request);
  const lookup = String(body?.lookup || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(lookup)) return json({ error: 'bad_lookup' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rateKey = `owner-recovery-rate:${ip}`;
  const used = Number(await env.PUSH.get(rateKey).catch(() => '0')) || 0;
  if (used >= 12) return json({ error: 'rate_limited' }, 429);
  await env.PUSH.put(rateKey, String(used + 1), { expirationTtl: 60 }).catch(() => {});
  const row = await env.DB.prepare(
    'SELECT owner_pub, bundle_json, updated_at FROM owner_recovery WHERE lookup = ?'
  ).bind(lookup).first();
  if (!row || row.owner_pub !== OWNER_PUBKEY) return json({ error: 'recovery_not_found' }, 404);
  try {
    const bundle = JSON.parse(String(row.bundle_json || ''));
    if (bundle?.v !== 1) return json({ error: 'recovery_record_invalid' }, 500);
    return json({ ok: true, bundle, updatedAt: row.updated_at || null });
  } catch {
    return json({ error: 'recovery_record_invalid' }, 500);
  }
}

async function readJson(request) {
  if (Number(request.headers.get('content-length') || 0) > 512 * 1024) return null;
  try { return await request.json(); } catch { return null; }
}

async function vapidJwt(endpoint, env) {
  const url = new URL(endpoint);
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = { aud: `${url.protocol}//${url.host}`, exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:admin@pasargad.app' };
  const unsigned = `${bytesToB64url(encoder.encode(JSON.stringify(header)))}.${bytesToB64url(encoder.encode(JSON.stringify(payload)))}`;
  const key = await crypto.subtle.importKey('pkcs8', b64urlToBytes(env.VAPID_PRIVATE),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned));
  return `${unsigned}.${bytesToB64url(new Uint8Array(signature))}`;
}

async function sendPush(subscription, env) {
  const jwt = await vapidJwt(subscription.endpoint, env);
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}`,
      TTL: '86400',
      Urgency: 'high',
      Topic: 'pasargad',
    },
    // Empty payload: the service worker shows a generic, content-free notification.
  });
}

async function handleInboxStore(request, env) {
  const body = await readJson(request);
  if (!body || !BOX.test(String(body.box || '')) || !ENV_ID.test(String(body.id || ''))) return json({ error: 'bad_request' }, 400);
  const wire = String(body.wire || '');
  if (!wire.startsWith('GEREH1:') || wire.length > MAX_WIRE) return json({ error: 'bad_wire' }, 400);
  const now = Date.now();
  await env.DB.prepare('DELETE FROM inbox WHERE expires < ?').bind(now).run();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM inbox WHERE box = ?').bind(body.box).first();
  if (count && count.n >= MAX_INBOX_PER_BOX) {
    await env.DB.prepare('DELETE FROM inbox WHERE box = ? AND env_id IN (SELECT env_id FROM inbox WHERE box = ? ORDER BY created ASC LIMIT ?)')
      .bind(body.box, body.box, Math.ceil(MAX_INBOX_PER_BOX / 10)).run();
  }
  await env.DB.prepare('INSERT OR IGNORE INTO inbox (box, env_id, wire, created, expires) VALUES (?, ?, ?, ?, ?)')
    .bind(body.box, body.id, wire, now, now + INBOX_TTL_MS).run();
  return json({ ok: true, stored: true });
}

async function handleInboxDrain(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const box = await boxFor(pub);
  const rows = await env.DB.prepare('SELECT env_id, wire FROM inbox WHERE box = ? AND expires > ? ORDER BY created ASC LIMIT 200')
    .bind(box, Date.now()).all();
  const messages = (rows.results || []).map((row) => ({ id: row.env_id, wire: row.wire }));
  if (messages.length) {
    await env.DB.prepare('DELETE FROM inbox WHERE box = ? AND expires > ?').bind(box, Date.now()).run();
  }
  return json({ ok: true, messages });
}

async function handlePushSubscribe(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const subscription = body.subscription || {};
  let endpoint;
  try { endpoint = new URL(subscription.endpoint); } catch { return json({ error: 'bad_subscription' }, 400); }
  if (endpoint.protocol !== 'https:' || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
    return json({ error: 'bad_subscription' }, 400);
  }
  const box = await boxFor(pub);
  await env.PUSH.put(`sub:${box}`, JSON.stringify({ endpoint: subscription.endpoint,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } }), { expirationTtl: PUSH_EXPIRY_S });
  return json({ ok: true });
}

async function handlePushUnsubscribe(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  await env.PUSH.delete(`sub:${await boxFor(pub)}`);
  return json({ ok: true });
}

let firebaseAccessToken = null;
let firebaseAccessTokenExpiry = 0;

function pemPkcs8Bytes(pem) {
  const clean = String(pem || '').replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  return Uint8Array.from(atob(clean), (ch) => ch.charCodeAt(0));
}

async function getFirebaseAccessToken(serviceAccount) {
  if (firebaseAccessToken && firebaseAccessTokenExpiry > Date.now() + 60_000) return firebaseAccessToken;
  const now = Math.floor(Date.now() / 1000);
  const header = bytesToB64url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = bytesToB64url(encoder.encode(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = header + '.' + claims;
  const key = await crypto.subtle.importKey('pkcs8', pemPkcs8Bytes(serviceAccount.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned));
  const assertion = unsigned + '.' + bytesToB64url(new Uint8Array(signature));
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error('firebase_oauth_failed');
  firebaseAccessToken = result.access_token;
  firebaseAccessTokenExpiry = Date.now() + Math.max(60, Number(result.expires_in) || 3600) * 1000;
  return firebaseAccessToken;
}

async function sendFcmToken(token, env) {
  const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}');
  if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('firebase_service_account_invalid');
  }
  const accessToken = await getFirebaseAccessToken(serviceAccount);
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(serviceAccount.project_id)}/messages:send`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: 'پاسارگاد', body: 'پیام جدید دریافت شد' },
          android: { priority: 'high', notification: { channel_id: 'pasargad_messages', sound: 'default' } },
          data: { type: 'pasargad_new_message' },
        },
      }),
      signal: AbortSignal.timeout(10000),
    },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = String(result?.error?.details?.[0]?.errorCode || result?.error?.status || '');
    if (detail === 'UNREGISTERED' || result?.error?.status === 'NOT_FOUND') {
      await env.DB.prepare('DELETE FROM fcm_tokens WHERE token = ?').bind(token).run();
      return false;
    }
    throw new Error('fcm_send_failed_' + (result?.error?.status || response.status));
  }
  return true;
}

async function handleFcmRegister(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const token = String(body.token || '');
  if (token.length < 40 || token.length > 4096 || !/^[A-Za-z0-9_:\-:.]+$/.test(token)) {
    return json({ error: 'bad_fcm_token' }, 400);
  }
  const box = await boxFor(pub);
  await env.DB.prepare(
    'INSERT INTO fcm_tokens (box, token, updated_at) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET box = excluded.box, updated_at = excluded.updated_at'
  ).bind(box, token, Date.now()).run();
  return json({ ok: true, registered: true });
}

async function handlePushNotify(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const box = String(body.box || '');
  if (!BOX.test(box)) return json({ error: 'bad_box' }, 400);
  const rateKey = `rl:${box}`;
  if (await env.PUSH.get(rateKey)) return json({ ok: true, delivered: false, rateLimited: true });
  await env.PUSH.put(rateKey, '1', { expirationTtl: PUSH_TTL_S });
  let webDelivered = false;
  let fcmDelivered = 0;
  const raw = env.VAPID_PRIVATE && env.VAPID_PUBLIC ? await env.PUSH.get(`sub:${box}`) : null;
  if (raw) {
    try {
      const response = await sendPush(JSON.parse(raw), env);
      if (response.status === 404 || response.status === 410) await env.PUSH.delete(`sub:${box}`);
      else webDelivered = response.ok;
    } catch { /* FCM may still deliver even if Web Push fails. */ }
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const rows = await env.DB.prepare('SELECT token FROM fcm_tokens WHERE box = ? LIMIT 20').bind(box).all();
    for (const row of rows.results || []) {
      try { if (await sendFcmToken(row.token, env)) fcmDelivered += 1; }
      catch { console.error('FCM delivery failed'); }
    }
  }
  return json({ ok: true, delivered: webDelivered || fcmDelivered > 0, webDelivered, fcmDelivered });
}


async function handleReelsList(url, env) {
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 30)));
  const before = Number(url.searchParams.get('before') || 0);
  const now = Date.now();
  const query = before > 0
    ? 'SELECT id, author_pub, blob_id, mime, caption, wire, created, expires FROM reels WHERE expires > ? AND created < ? ORDER BY created DESC LIMIT ?'
    : 'SELECT id, author_pub, blob_id, mime, caption, wire, created, expires FROM reels WHERE expires > ? ORDER BY created DESC LIMIT ?';
  const rows = before > 0
    ? await env.DB.prepare(query).bind(now, before, limit).all()
    : await env.DB.prepare(query).bind(now, limit).all();
  return json({ ok: true, reels: rows.results || [] });
}

async function handleReelPublish(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const id = String(body.id || '');
  const blobId = String(body.blobId || '');
  const wire = String(body.wire || '');
  if (!ENV_ID.test(id) || !BLOB_ID.test(blobId) || !wire.startsWith('GEREH1:') || wire.length > MAX_REEL_WIRE) {
    return json({ error: 'bad_reel' }, 400);
  }
  const blob = await env.DB.prepare('SELECT id FROM blob_meta WHERE id = ? AND expires > ? AND by = ?')
    .bind(blobId, Date.now(), pub).first();
  if (!blob) return json({ error: 'blob_not_owned' }, 403);
  const mime = String(body.mime || 'video/mp4').slice(0, 64);
  const caption = String(body.caption || '').slice(0, 500);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO reels (id, author_pub, blob_id, mime, caption, wire, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, pub, blobId, mime, caption, wire, now, now + BLOB_TTL_MS).run();
  return json({ ok: true, id });
}

async function handleChannelMessagesList(url, env, channelId) {
  if (!CHANNEL_ID.test(channelId)) return json({ error: 'bad_channel' }, 400);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
  const before = Number(url.searchParams.get('before') || 0);
  const now = Date.now();
  const query = before > 0
    ? 'SELECT channel_id, env_id, author_pub, wire, created FROM channel_messages WHERE channel_id = ? AND expires > ? AND created < ? ORDER BY created DESC LIMIT ?'
    : 'SELECT channel_id, env_id, author_pub, wire, created FROM channel_messages WHERE channel_id = ? AND expires > ? ORDER BY created DESC LIMIT ?';
  const rows = before > 0
    ? await env.DB.prepare(query).bind(channelId, now, before, limit).all()
    : await env.DB.prepare(query).bind(channelId, now, limit).all();
  return json({ ok: true, messages: rows.results || [] });
}

async function handleChannelMessagePublish(request, env, channelId) {
  if (!CHANNEL_ID.test(channelId)) return json({ error: 'bad_channel' }, 400);
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const id = String(body.id || '');
  const wire = String(body.wire || '');
  if (!ENV_ID.test(id) || !wire.startsWith('GEREH1:') || wire.length > MAX_CHANNEL_WIRE) {
    return json({ error: 'bad_channel_message' }, 400);
  }
  const now = Date.now();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO channel_messages (channel_id, env_id, author_pub, wire, created, expires) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(channelId, id, pub, wire, now, now + INBOX_TTL_MS).run();
  return json({ ok: true, id });
}

// ---------------------------------------------------------------------------
// Channel / group membership counter ("عضویت" button).
// Body: { pub, ts, sig, targets: [<32-char target hash>] } where sig is Ed25519
// over `pasargad-membership-v1:` + JSON.stringify([op, targets, ts]).
// One key = one member per target. The worker stores only hashes.
// ---------------------------------------------------------------------------
function membershipTargets(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MEMBERSHIP_MAX_TARGETS) return null;
  const targets = value.map((item) => String(item || ''));
  if (!targets.every((item) => MEMBERSHIP_TARGET.test(item))) return null;
  return targets;
}

async function kvCounter(env, key, ttlSeconds, limit, add = 1) {
  const current = Number(await env.PUSH.get(key)) || 0;
  if (current + add > limit) return false;
  await env.PUSH.put(key, String(current + add), { expirationTtl: ttlSeconds });
  return true;
}

async function membershipCounts(env, targets) {
  const unique = [...new Set(targets)];
  const counts = Object.fromEntries(unique.map((target) => [target, 0]));
  if (!unique.length) return counts;
  const marks = unique.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT target, COUNT(*) AS n FROM chat_members WHERE active = 1 AND target IN (${marks}) GROUP BY target`
  ).bind(...unique).all();
  for (const row of rows.results || []) counts[row.target] = Number(row.n) || 0;
  return counts;
}

async function handleMembership(request, env, op) {
  const body = await readJson(request);
  if (!body) return json({ error: 'bad_request' }, 400);
  const pub = String(body.pub || '');
  const ts = Number(body.ts);
  const sig = String(body.sig || '');
  const targets = membershipTargets(body.targets);
  if (!targets) return json({ error: 'bad_targets' }, 400);
  if (!PUB.test(pub) || !Number.isSafeInteger(ts) || Math.abs(Date.now() - ts) > AUTH_WINDOW_MS || !sig) {
    return json({ error: 'unauthorized' }, 401);
  }
  try {
    const signed = encoder.encode(`${MEMBERSHIP_LABEL}${JSON.stringify([op, targets, ts])}`);
    if (!ed25519.verify(b64urlToBytes(sig), signed, b64urlToBytes(pub))) return json({ error: 'unauthorized' }, 401);
  } catch {
    return json({ error: 'unauthorized' }, 401);
  }
  const keyBucket = (await sha256Hex(`pasargad-membership-rl-v1:${pub}`)).slice(0, 32);
  if (!await kvCounter(env, `mrl:${keyBucket}`, 60, MEMBERSHIP_OPS_PER_MINUTE)) {
    return json({ error: 'rate_limited' }, 429);
  }
  const unique = [...new Set(targets)];
  const members = await Promise.all(unique.map((target) => sha256Hex(`pasargad-member-v1:${target}:${pub}`)));
  const active = op === 'subscribe' ? 1 : 0;
  if (active) {
    // Sybil brake: cap brand-new memberships per network address per hour.
    // The address itself is never stored, only a short-lived hashed bucket.
    const marks = members.map(() => '?').join(',');
    const known = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM chat_members WHERE active = 1 AND member IN (${marks})`
    ).bind(...members).first();
    const fresh = unique.length - (Number(known?.n) || 0);
    if (fresh > 0) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const hour = Math.floor(Date.now() / 3_600_000);
      const ipBucket = (await sha256Hex(`pasargad-membership-ip-v1:${hour}:${ip}`)).slice(0, 32);
      if (!await kvCounter(env, `mip:${ipBucket}`, 3600, MEMBERSHIP_JOINS_PER_HOUR_PER_IP, fresh)) {
        return json({ error: 'rate_limited' }, 429);
      }
    }
  }
  // Newest signed op wins: a replayed or delayed older op never flips the state back.
  await env.DB.batch(unique.map((target, index) => env.DB.prepare(
    `INSERT INTO chat_members (target, member, active, ts) VALUES (?, ?, ?, ?)
     ON CONFLICT(target, member) DO UPDATE SET active = excluded.active, ts = excluded.ts
     WHERE excluded.ts > chat_members.ts`
  ).bind(target, members[index], active, ts)));
  return json({ ok: true, counts: await membershipCounts(env, unique) });
}

async function handleMembershipCount(url, env) {
  const targets = membershipTargets(String(url.searchParams.get('ids') || '').split(',').filter(Boolean));
  if (!targets) return json({ error: 'bad_targets' }, 400);
  return json({ ok: true, counts: await membershipCounts(env, targets) });
}

function connectChannelId(username) { return `tg_${username.toLowerCase()}`; }
function validConnectMedia(value) {
  if (!Array.isArray(value)) return [];
  const https = (v) => (typeof v === 'string' && v.startsWith('https://') ? v.slice(0, 2048) : undefined);
  const allowed = new Set(['photo', 'video', 'roundvideo', 'voice', 'audio', 'file', 'sticker']);
  return value.slice(0, 12).map((item) => ({
    kind: allowed.has(item?.kind) ? item.kind : 'file',
    url: https(item?.url),
    poster: https(item?.poster),
    link: https(item?.link),
    duration: item?.duration ? String(item.duration).slice(0, 24) : undefined,
    name: String(item?.name || '').slice(0, 180),
    mime: String(item?.mime || '').slice(0, 96),
    size: Number.isSafeInteger(item?.size) ? item.size : undefined,
  }));
}

function sanitizeStoredText(raw) {
  return decodeHtmlEntities(String(raw || ''))
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r\n|\r/g, '\n')
    .replace(/(?:n\/){2,}/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function connectPost(row) {
  let media = [];
  try { media = JSON.parse(row.media_json || '[]'); } catch { /* ignore malformed cache */ }
  let captionRaw = String(row.caption || '');
  let meta = null;
  if (captionRaw.startsWith('__PGMETA__:')) {
    try { meta = JSON.parse(captionRaw.slice('__PGMETA__:'.length)); captionRaw = ''; } catch { meta = null; }
  }
  const cleanMedia = Array.isArray(media)
    ? media.filter((m) => m && ((m.url && String(m.url).startsWith('https://')) || (m.link && String(m.link).startsWith('https://')) || m.kind === 'file'))
    : [];
  return {
    id: row.id,
    channelId: row.channel_id,
    externalId: row.external_id,
    text: sanitizeStoredText(row.text),
    caption: sanitizeStoredText(captionRaw),
    publishedAt: row.published,
    media: cleanMedia,
    ...(meta?.views ? { views: String(meta.views) } : {}),
    ...(meta?.forwardedFrom ? { forwardedFrom: String(meta.forwardedFrom) } : {}),
    ...(meta?.replyTo ? { replyTo: meta.replyTo } : {}),
    ...(meta?.link ? { link: String(meta.link) } : {}),
  };
}

async function handleConnectStatus(env) {
  const configured = Boolean(env.CONNECT_INGEST_URL && env.CONNECT_INGEST_TOKEN);
  return json({ ok: true, status: { enabled: configured || CONNECT_DIRECT_FALLBACK, source: configured ? 'configured-ingest' : 'telegram-public-fallback' } });
}
async function handleConnectChannels(url, env) {
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 50)));
  const rows = await env.DB.prepare('SELECT id, username, title, description, status, last_sync, last_error, post_count FROM connect_channels ORDER BY updated DESC LIMIT ?').bind(limit).all();
  const base = `${url.protocol}//${url.host}`;
  const channels = await Promise.all((rows.results || []).map(async (row) => {
    const subscribers = Number(await env.PUSH.get(`connect_subs:${row.id}`)) || undefined;
    const route = (await env.PUSH.get(`connect_route:${row.id}`)) || undefined;
    const savedAvatar = (await env.PUSH.get(`connect_avatar:${row.id}`)) || undefined;
    return {
      id: row.id,
      username: row.username,
      title: row.title,
      description: row.description,
      status: row.status,
      lastSyncAt: row.last_sync || undefined,
      lastError: row.last_error || undefined,
      postCount: row.post_count || 0,
      subscribers,
      route,
      avatarUrl: savedAvatar || `${base}/api/v1/connect/avatar/${encodeURIComponent(row.username)}`,
    };
  }));
  return json({ ok: true, channels });
}
async function handleConnectAdd(request, env) {
  const body = await readJson(request); const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const username = String(body.username || '').trim().replace(/^@/, '').toLowerCase();
  if (!CONNECT_ID.test(username)) return json({ error: 'bad_channel_username', message: 'شناسهٔ کانال عمومی نامعتبر است.' }, 400);
  const now = Date.now(); const id = connectChannelId(username);
  await env.DB.prepare('INSERT OR IGNORE INTO connect_channels (id, username, title, created, updated) VALUES (?, ?, ?, ?, ?)').bind(id, username, `@${username}`, now, now).run();
  const row = await env.DB.prepare('SELECT id, username, title, description, status, last_sync, last_error, post_count FROM connect_channels WHERE id = ?').bind(id).first();
  return json({ ok: true, channel: { id: row.id, username: row.username, title: row.title, description: row.description, status: row.status, lastSyncAt: row.last_sync || undefined, lastError: row.last_error || undefined, postCount: row.post_count || 0 } });
}
async function handleConnectPosts(url, env, channelId) {
  if (!/^tg_[a-z0-9][a-z0-9_-]{3,63}$/i.test(channelId)) return json({ error: 'bad_channel' }, 400);
  const limit = Math.min(CONNECT_MAX_POSTS, Math.max(1, Number(url.searchParams.get('limit') || 30))); const before = Number(url.searchParams.get('before') || 0);
  const query = before > 0 ? 'SELECT * FROM connect_posts WHERE channel_id = ? AND published < ? ORDER BY published DESC LIMIT ?' : 'SELECT * FROM connect_posts WHERE channel_id = ? ORDER BY published DESC LIMIT ?';
  const rows = before > 0 ? await env.DB.prepare(query).bind(channelId, before, limit).all() : await env.DB.prepare(query).bind(channelId, limit).all(); const result = rows.results || [];
  const [subscribersRaw, route, avatarUrl, chRow] = await Promise.all([
    env.PUSH.get(`connect_subs:${channelId}`),
    env.PUSH.get(`connect_route:${channelId}`),
    env.PUSH.get(`connect_avatar:${channelId}`),
    env.DB.prepare('SELECT title FROM connect_channels WHERE id = ?').bind(channelId).first(),
  ]);
  return json({
    ok: true,
    subscribers: Number(subscribersRaw) || undefined,
    route: route || undefined,
    avatarUrl: avatarUrl || undefined,
    title: chRow?.title || undefined,
    posts: result.map(connectPost),
    nextBefore: result.length === limit ? result[result.length - 1].published : undefined,
  });
}

function stripTelegramHtml(value) {
  return String(value || '').replace(/<br\s*\/?>(?=.)/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

function parseCount(value) {
  const m = /^([\d.,]+)\s*([KkMm]?)/.exec(String(value || '').trim());
  if (!m) return undefined;
  const base = Number(m[1].replace(/,/g, ''));
  const mult = { K: 1e3, M: 1e6 }[m[2].toUpperCase()] || 1;
  return Number.isFinite(base) ? Math.round(base * mult) : undefined;
}

function parseSize(value) {
  const m = /([\d.]+)\s*(KB|MB|GB|B)/i.exec(String(value || ''));
  if (!m) return undefined;
  const mult = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 }[m[2].toUpperCase()];
  return Math.round(Number(m[1]) * mult);
}

const LML_GOOGLE_MIRROR = 't-me.translate.goog';
const LML_GOOGLE_QUERY = '?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';
const LML_GOOGLE_ROUTES = [
  { id: 'google-fronted', url: (u) => `https://www.google.com/s/${encodeURIComponent(u)}${LML_GOOGLE_QUERY}`, host: LML_GOOGLE_MIRROR },
  { id: 'google-translate', url: (u) => `https://t-me.translate.goog/s/${encodeURIComponent(u)}${LML_GOOGLE_QUERY}`, host: LML_GOOGLE_MIRROR },
  { id: 'google-maps', url: (u) => `https://maps.google.com/s/${encodeURIComponent(u)}${LML_GOOGLE_QUERY}`, host: LML_GOOGLE_MIRROR },
  { id: 'google-mail', url: (u) => `https://mail.google.com/s/${encodeURIComponent(u)}${LML_GOOGLE_QUERY}`, host: LML_GOOGLE_MIRROR },
  { id: 'direct-tme', url: (u) => `https://t.me/s/${encodeURIComponent(u)}`, host: null },
];

const TG_ENTITIES = {
  amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", nbsp: ' ',
  lrm: '\u200E', rlm: '\u200F', zwnj: '\u200C', zwj: '\u200D',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•',
};

function decodeHtmlEntities(str) {
  return String(str || '').replace(/&([a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, (full, ent) => {
    const low = ent.toLowerCase();
    if (low in TG_ENTITIES) return TG_ENTITIES[low];
    if (low.startsWith('#x')) {
      const code = parseInt(low.slice(2), 16);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full; } catch { return full; }
    }
    if (low.startsWith('#')) {
      const code = parseInt(low.slice(1), 10);
      try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full; } catch { return full; }
    }
    return full;
  });
}

/** Converts Telegram widget HTML into clean formatted text matching Telegram layout without raw tags/escapes. */
function formatTelegramHtmlToText(rawHtml) {
  if (!rawHtml) return '';
  let out = String(rawHtml);

  // Extract emoji char from <i class="emoji"><b>...</b></i>
  out = out.replace(/<i[^>]*class="[^"]*emoji[^"]*"[^>]*>\s*<b>([\s\S]*?)<\/b>\s*<\/i>/gi, '$1');

  // Preformatted code blocks
  out = out.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner) => {
    const code = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
    return `\n\`\`\`\n${code}\n\`\`\`\n`;
  });

  // Inline code
  out = out.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner) => {
    const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''));
    return code.includes('\n') ? `\n\`\`\`\n${code}\n\`\`\`\n` : `\`${code}\``;
  });

  // Blockquotes
  out = out.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner) => {
    const lines = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).split('\n');
    return '\n' + lines.map((l) => `> ${l.trim()}`).join('\n') + '\n';
  });

  // Links: preserve exact target URL cleanly (raw URL stays raw, titled link becomes [label](url))
  out = out.replace(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, labelHtml) => {
    const cleanHref = decodeHtmlEntities(href);
    const label = decodeHtmlEntities(labelHtml.replace(/<[^>]+>/g, '')).trim();
    if (!cleanHref.startsWith('http://') && !cleanHref.startsWith('https://')) return label;
    if (!label || label === cleanHref || label.replace(/^@/, '') === cleanHref.replace(/^https?:\/\/t\.me\//, '')) return label || cleanHref;
    if (cleanHref.startsWith('https://t.me/') && label.startsWith('@')) return label;
    if (/^\d+$/.test(label)) return `[${label}](${cleanHref})`;
    return `[${label}](${cleanHref})`;
  });

  // Line breaks first so <br/> is never mistaken for <b>
  out = out
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div)>/gi, '\n');

  // Bold (require whitespace or '>' after b/strong so <br> and <blockquote> never match)
  out = out.replace(/<(?:b|strong)(?:\s[^>]*)?>([\s\S]*?)<\/(?:b|strong)>/gi, (_m, inner) => {
    const t = inner.trim();
    return t && !t.includes('\n') ? `**${t}**` : t;
  });

  // Strip any remaining HTML tags
  out = out.replace(/<[^>]+>/g, '');

  // Clean whitespace per line while keeping code blocks untouched
  out = decodeHtmlEntities(decodeHtmlEntities(out))
    .replace(/\r\n|\r/g, '\n')
    .split(/(```[\s\S]*?```)/g)
    .map((seg) => seg.startsWith('```')
      ? seg
      : seg.split('\n').map((line) => line.replace(/^[ \t]+|[ \t]+$/g, '')).join('\n'))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return out;
}

function parseTelegramWidgetHtml(html, username, routeId) {
  const titleMatch = /<meta\s+property="og:title"\s+content="([^"]*)"/i.exec(html);
  const title = titleMatch ? decodeHtmlEntities(stripTelegramHtml(titleMatch[1])) : `@${username}`;
  const ogImg = /<meta\s+property="og:image"\s+content="([^"]+)"/i.exec(html)?.[1];
  const pagePhoto = /tgme_page_photo_image[\s\S]{0,260}?<img[^>]+src="([^"]+)"/i.exec(html)?.[1];
  const avatarUrl = decodeHtmlEntities(pagePhoto || ogImg || '');
  const subMatch = /<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">subscribers?/i.exec(html);
  const subscribers = subMatch ? parseCount(subMatch[1]) : undefined;
  const posts = [];

  for (const block of html.split('data-post="').slice(1).slice(-CONNECT_MAX_POSTS)) {
    const ref = /^([^"]+)"/.exec(block)?.[1];
    if (!ref) continue;
    const externalId = ref.split('/').pop();
    if (!externalId) continue;
    const link = `https://t.me/${ref}`;

    // Extract text accurately using nested-div-safe match for message text block
    const textOpen = block.indexOf('tgme_widget_message_text');
    let rawTextHtml = '';
    if (textOpen >= 0) {
      const start = block.indexOf('>', textOpen);
      if (start >= 0) {
        let depth = 1;
        let pos = start + 1;
        while (pos < block.length && depth > 0) {
          const nextOpen = block.indexOf('<div', pos);
          const nextClose = block.indexOf('</div>', pos);
          if (nextClose < 0) break;
          if (nextOpen >= 0 && nextOpen < nextClose) {
            depth += 1;
            pos = nextOpen + 4;
          } else {
            depth -= 1;
            if (depth === 0) {
              rawTextHtml = block.slice(start + 1, nextClose);
              break;
            }
            pos = nextClose + 6;
          }
        }
      }
    }
    const text = formatTelegramHtmlToText(rawTextHtml);

    // Views, forwarded-from, reply preview
    const views = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_views[^>]*>([^<]+)</i.exec(block)?.[1] || '')) || undefined;
    const forwardedFrom = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_forwarded_from_name[^>]*>([\s\S]*?)<\/(?:a|span|div)>/i.exec(block)?.[1] || '')) || undefined;
    const replyHref = /tgme_widget_message_reply[^>]+href="([^"]+)"/i.exec(block)?.[1];
    const replyAuthor = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_author_name[^>]*>([\s\S]*?)<\/(?:a|span|div)>/i.exec(block.slice(block.indexOf('tgme_widget_message_reply'), block.indexOf('tgme_widget_message_reply') + 600))?.[1] || ''));
    const replyText = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_metatext[^>]*>([\s\S]*?)<\/div>/i.exec(block.slice(block.indexOf('tgme_widget_message_reply'), block.indexOf('tgme_widget_message_reply') + 800))?.[1] || ''));
    const replyTo = block.includes('tgme_widget_message_reply') && (replyAuthor || replyText)
      ? { author: replyAuthor || undefined, text: replyText || undefined, url: replyHref ? decodeHtmlEntities(replyHref) : undefined }
      : undefined;

    const media = [];

    // 1. Real photos ONLY (tgme_widget_message_photo_wrap, never video thumbs!)
    for (const tag of block.match(/<a[^>]*tgme_widget_message_photo_wrap[^>]*>/gi) || []) {
      const url = /background-image:url\('([^']+)'\)/i.exec(tag)?.[1];
      if (url) media.push({ kind: 'photo', url: decodeHtmlEntities(url), link, mime: 'image/jpeg' });
    }

    // 2. Videos (deduplicate blurred background <video class="blured ..."> and attach poster + duration!)
    const videoSections = block.split(/tgme_widget_message_(round)?video_wrap/i);
    const seenVideos = new Set();
    const videoMatches = [...block.matchAll(/<video\b([^>]*)>/gi)];
    const thumbMatches = [...block.matchAll(/tgme_widget_message_(?:round)?video_thumb[^>]*style="[^"]*background-image:url\('([^']+)'\)/gi)].map((m) => decodeHtmlEntities(m[1]));
    const durMatches = [...block.matchAll(/message_video_duration[^>]*>([^<]+)</gi)].map((m) => m[1].trim());
    let vidIdx = 0;
    for (const vm of videoMatches) {
      const attrs = vm[1] || '';
      if (/\bblured\b/i.test(attrs)) continue; // skip blurred background duplicate
      const src = /\ssrc="([^"]+)"/i.exec(attrs)?.[1];
      const cleanSrc = src ? decodeHtmlEntities(src) : '';
      if (cleanSrc && seenVideos.has(cleanSrc)) continue;
      if (cleanSrc) seenVideos.add(cleanSrc);
      const isRound = videoSections.length > 1 && block.includes('tgme_widget_message_roundvideo_wrap') && /\broundvideo\b/i.test(block.slice(Math.max(0, vm.index - 260), vm.index + 80));
      media.push({
        kind: isRound ? 'roundvideo' : 'video',
        url: cleanSrc || undefined,
        poster: thumbMatches[vidIdx] || undefined,
        duration: durMatches[vidIdx] || undefined,
        link,
        mime: 'video/mp4',
      });
      vidIdx += 1;
    }
    // If video had no <video src> (e.g. >20MB or preview-only on t.me/s/), preserve poster + link!
    if (vidIdx === 0 && thumbMatches.length > 0) {
      for (let i = 0; i < thumbMatches.length; i += 1) {
        media.push({
          kind: 'video',
          poster: thumbMatches[i],
          duration: durMatches[i] || undefined,
          link,
          mime: 'video/mp4',
          name: 'ویدئو تلگرام',
        });
      }
    }

    // 3. Voice / Audio streams
    for (const am of block.matchAll(/<audio\b[^>]*\ssrc="([^"]+)"/gi)) {
      const audioSrc = decodeHtmlEntities(am[1]);
      const dur = /tgme_widget_message_voice_duration[^>]*>([^<]+)</i.exec(block)?.[1]?.trim();
      media.push({
        kind: block.includes('tgme_widget_message_voice') ? 'voice' : 'audio',
        url: audioSrc,
        duration: dur || undefined,
        link,
        mime: audioSrc.includes('.ogg') ? 'audio/ogg' : 'audio/mpeg',
      });
    }

    // 4. Stickers
    const stickerUrl = /tgme_widget_message_sticker[^>]*background-image:url\('([^']+)'\)/i.exec(block)?.[1];
    if (stickerUrl) {
      media.push({ kind: 'sticker', url: decodeHtmlEntities(stickerUrl), link, mime: 'image/webp', name: 'استیکر' });
    }

    // 5. Documents / files (APK, PDF, ZIP, audio documents like podcast episodes, etc.)
    for (const doc of block.split('tgme_widget_message_document_wrap').slice(1)) {
      const isAudioDoc = /^[\s\S]{0,160}accent_bg\s+audio/i.test(doc);
      const name = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_document_title[^>]*>([\s\S]*?)<\/div>/i.exec(doc)?.[1] || ''));
      const sizeLabel = stripTelegramHtml(decodeHtmlEntities(/tgme_widget_message_document_extra[^>]*>([\s\S]*?)<\/div>/i.exec(doc)?.[1] || ''));
      const docHref = /^"[^>]*href="([^"]+)"/i.exec(doc)?.[1];
      const rawDocLink = docHref ? decodeHtmlEntities(docHref) : link;
      const finalLink = rawDocLink.replace(/^https:\/\/t-me\.translate\.goog\//i, 'https://t.me/').replace(/\?_x_tr_[^#]*$/i, '');
      media.push({
        kind: isAudioDoc ? 'audio' : 'file',
        name: name || (isAudioDoc ? 'فایل صوتی تلگرام' : 'فایل تلگرام'),
        link: finalLink,
        size: parseSize(sizeLabel),
      });
    }

    const time = /<time[^>]+datetime="([^"]+)"/i.exec(block)?.[1];
    const publishedAt = time ? Date.parse(time) : Date.now();
    if (text || media.length) {
      posts.push({
        id: externalId,
        text: text.slice(0, 12000),
        caption: '',
        publishedAt: Number.isFinite(publishedAt) ? publishedAt : Date.now(),
        media: media.slice(0, 12),
        views,
        forwardedFrom,
        replyTo,
        link,
      });
    }
  }

  return { title, avatarUrl: avatarUrl || undefined, subscribers, route: routeId, posts };
}

async function fetchTelegramByRoute(username, route) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml',
  };
  if (route.host) {
    headers.Host = route.host;
    headers.Referer = 'https://www.google.com/';
  }
  const response = await fetch(route.url(username), {
    headers,
    redirect: route.host ? 'manual' : 'follow',
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`${route.id}_http_${response.status}`);
  const html = await response.text();
  if (!/tgme_/i.test(html)) throw new Error(`${route.id}_not_telegram`);
  return html;
}

async function fetchTelegramPublicFallback(username, preferredRoute) {
  const routes = preferredRoute
    ? [...LML_GOOGLE_ROUTES.filter((r) => r.id === preferredRoute), ...LML_GOOGLE_ROUTES.filter((r) => r.id !== preferredRoute)]
    : LML_GOOGLE_ROUTES;
  let lastError = null;
  for (const route of routes) {
    try {
      const html = await fetchTelegramByRoute(username, route);
      return parseTelegramWidgetHtml(html, username, route.id);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('all_telegram_routes_failed');
}

async function handleConnectMirror(url) {
  const username = String(url.searchParams.get('username') || '').trim().replace(/^@/, '').toLowerCase();
  const preferredRoute = String(url.searchParams.get('route') || '').trim() || undefined;
  if (!CONNECT_ID.test(username)) return json({ error: 'bad_channel_username' }, 400);
  try {
    const data = await fetchTelegramPublicFallback(username, preferredRoute);
    return json({ ok: true, ...data });
  } catch (error) {
    return json({ ok: false, error: 'mirror_failed', detail: String(error?.message || error).slice(0, 160) }, 502);
  }
}

async function handleConnectRoutesProbe(url) {
  const username = String(url.searchParams.get('username') || 'telegram').trim().replace(/^@/, '').toLowerCase();
  const safeUser = CONNECT_ID.test(username) ? username : 'telegram';
  const results = await Promise.all(LML_GOOGLE_ROUTES.map(async (route) => {
    const started = Date.now();
    try {
      await fetchTelegramByRoute(safeUser, route);
      return { id: route.id, ok: true, latencyMs: Math.max(1, Date.now() - started) };
    } catch (err) {
      return { id: route.id, ok: false, latencyMs: Math.max(1, Date.now() - started), error: String(err?.message || err).slice(0, 80) };
    }
  }));
  results.sort((a, b) => (a.ok === b.ok ? a.latencyMs - b.latencyMs : a.ok ? -1 : 1));
  return json({ ok: true, channel: safeUser, routes: results });
}

async function handleConnectConfigs(url) {
  const username = String(url.searchParams.get('channel') || '').trim().replace(/^@/, '').toLowerCase();
  if (!CONNECT_ID.test(username)) return json({ error: 'bad_channel_username' }, 400);
  try {
    const data = await fetchTelegramPublicFallback(username);
    const links = [];
    const seen = new Set();
    for (const post of data.posts) {
      const matches = String(post.text || '').match(/(?:vless|vmess|trojan|ss):\/\/[^\s<>"'`\\]+/gi) || [];
      for (let raw of matches) {
        raw = raw.replace(/[),;]+$/, '');
        if (!seen.has(raw)) {
          seen.add(raw);
          links.push({ raw: raw.slice(0, 4096), source: `@${username}`, publishedAt: post.publishedAt });
        }
        if (links.length >= 60) break;
      }
      if (links.length >= 60) break;
    }
    return json({ ok: true, channel: username, route: data.route, links });
  } catch (error) {
    return json({ ok: false, error: 'configs_fetch_failed', detail: String(error?.message || error).slice(0, 160) }, 502);
  }
}

async function handleConnectSync(request, env, channelId) {
  if (!/^tg_[a-z0-9][a-z0-9_-]{3,63}$/i.test(channelId)) return json({ error: 'bad_channel' }, 400);
  const body = await readJson(request); if (!body || !(await authenticate(body))) return json({ error: 'unauthorized' }, 401);
  const channel = await env.DB.prepare('SELECT * FROM connect_channels WHERE id = ?').bind(channelId).first(); if (!channel) return json({ error: 'not_found' }, 404);
  const now = Date.now(); const lock = await env.DB.prepare('SELECT locked_until FROM connect_sync_locks WHERE channel_id = ?').bind(channelId).first();
  if (lock?.locked_until > now) return json({ error: 'sync_busy', message: 'همگام‌سازی این کانال در حال انجام است.' }, 429);
  await env.DB.prepare('INSERT OR REPLACE INTO connect_sync_locks (channel_id, locked_until) VALUES (?, ?)').bind(channelId, now + CONNECT_SYNC_LOCK_MS).run();
  try {
    const payload = env.CONNECT_INGEST_URL && env.CONNECT_INGEST_TOKEN
      ? await (async () => { const response = await fetch(env.CONNECT_INGEST_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.CONNECT_INGEST_TOKEN}` }, body: JSON.stringify({ channel: channel.username, limit: CONNECT_MAX_POSTS }), signal: AbortSignal.timeout(12000) }); if (!response.ok) throw new Error(`ingest_http_${response.status}`); return response.json(); })()
      : await fetchTelegramPublicFallback(channel.username);
    const items = Array.isArray(payload?.posts) ? payload.posts.slice(0, CONNECT_MAX_POSTS) : []; let imported = 0;
    for (const item of items) { const externalId = String(item?.id || '').slice(0, 160); if (!CONNECT_POST_ID.test(externalId)) continue; const published = Number.isSafeInteger(item?.publishedAt) ? item.publishedAt : now; const metaPayload = (item?.views || item?.forwardedFrom || item?.replyTo || item?.link) ? `__PGMETA__:${JSON.stringify({ views: item.views, forwardedFrom: item.forwardedFrom, replyTo: item.replyTo, link: item.link })}` : String(item?.caption || '').slice(0, 4000);
      await env.DB.prepare('INSERT OR REPLACE INTO connect_posts (id, channel_id, external_id, text, caption, published, media_json, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(await sha256Hex(`${channelId}:${externalId}`), channelId, externalId, sanitizeStoredText(String(item?.text || '')).slice(0, 12000), metaPayload, published, JSON.stringify(validConnectMedia(item?.media)), now).run(); imported += 1; }
    if (payload?.subscribers) await env.PUSH.put(`connect_subs:${channelId}`, String(payload.subscribers));
    if (payload?.route) await env.PUSH.put(`connect_route:${channelId}`, String(payload.route));
    if (payload?.avatarUrl && String(payload.avatarUrl).startsWith('https://')) await env.PUSH.put(`connect_avatar:${channelId}`, String(payload.avatarUrl).slice(0, 2048));
    const nextTitle = payload?.title && String(payload.title).trim() ? String(payload.title).trim().slice(0, 160) : channel.title;
    await env.DB.prepare('UPDATE connect_channels SET title = ?, last_sync = ?, last_error = NULL, status = \'active\', post_count = (SELECT COUNT(*) FROM connect_posts WHERE channel_id = ?), updated = ? WHERE id = ?').bind(nextTitle, now, channelId, now, channelId).run();
    return json({ ok: true, imported, route: payload?.route || 'configured-ingest', title: nextTitle, avatarUrl: payload?.avatarUrl, subscribers: payload?.subscribers });
  } catch (error) { await env.DB.prepare('UPDATE connect_channels SET status = \'error\', last_error = ?, updated = ? WHERE id = ?').bind(String(error?.message || error).slice(0, 240), now, channelId).run(); return json({ error: 'connect_sync_failed', message: 'دریافت از منبع Connect انجام نشد.' }, 502); }
  finally { await env.DB.prepare('DELETE FROM connect_sync_locks WHERE channel_id = ?').bind(channelId).run(); }
}

async function handleBlobInit(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const size = Number(body.size);
  const total = Number(body.total);
  if (!BLOB_ID.test(String(body.id || '')) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_BLOB
    || total !== Math.ceil(size / PIECE)) return json({ error: 'bad_blob' }, 400);
  const now = Date.now();
  await env.DB.prepare('DELETE FROM blob_meta WHERE expires < ?').bind(now).run();
  await env.DB.prepare('INSERT OR REPLACE INTO blob_meta (id, size, total, mime, by, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(body.id, size, total, String(body.mime || 'application/octet-stream').slice(0, 64), pub, now, now + BLOB_TTL_MS).run();
  return json({ ok: true });
}

async function handleBlobPut(request, env, id, index, url) {
  const pub = await authenticate(Object.fromEntries(url.searchParams));
  if (!pub) return json({ error: 'unauthorized' }, 401);
  if (!BLOB_ID.test(id) || !/^\d{1,6}$/.test(index)) return json({ error: 'bad_blob' }, 400);
  const meta = await env.DB.prepare('SELECT size, total FROM blob_meta WHERE id = ? AND expires > ?').bind(id, Date.now()).first();
  const idx = Number(index);
  if (!meta || idx >= meta.total) return json({ error: 'unknown_blob' }, 404);
  const expected = Math.min(PIECE, meta.size - idx * PIECE);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== expected) return json({ error: 'bad_chunk_size', expected }, 400);
  await env.DB.prepare('INSERT OR REPLACE INTO blob_chunk (id, idx, data) VALUES (?, ?, ?)').bind(id, idx, bytes).run();
  return json({ ok: true });
}

async function handleBlobMeta(env, id) {
  if (!BLOB_ID.test(id)) return json({ error: 'bad_blob' }, 400);
  const meta = await env.DB.prepare('SELECT size, total, mime FROM blob_meta WHERE id = ? AND expires > ?').bind(id, Date.now()).first();
  return meta ? json({ ok: true, size: meta.size, total: meta.total, mime: meta.mime }) : json({ error: 'not_cached' }, 404);
}

async function handleBlobGet(env, id, index) {
  if (!BLOB_ID.test(id) || !/^\d{1,6}$/.test(index)) return json({ error: 'bad_blob' }, 400);
  const row = await env.DB.prepare('SELECT data FROM blob_chunk c JOIN blob_meta m ON m.id = c.id WHERE c.id = ? AND c.idx = ? AND m.expires > ?')
    .bind(id, Number(index), Date.now()).first();
  if (!row || !row.data) return new Response(null, { status: 404, headers: CORS });
  const value = row.data;
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value)
    : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : Array.isArray(value) ? Uint8Array.from(value)
        : String(value || '');
  return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=2592000, immutable', ...CORS } });
}

const BOT_BASE = { telegram: 'https://api.telegram.org/bot', bale: 'https://tapi.bale.ai/bot', rubika: 'https://botapi.rubika.ir/v3/' };

/** Stateless relay for Telegram/Bale/Rubika when the browser cannot reach their API directly (CORS). Token is forwarded, never stored or logged. */
const BOT_UPLOAD_FIELDS = { sendPhoto: 'photo', sendVideo: 'video', sendDocument: 'document', sendVoice: 'voice', sendAudio: 'audio' };
const BOT_UPLOAD_MAX = 50_000_000;

/** Forward a bot photo/video/file upload (Telegram & Bale). The token is never stored. */
async function handleBotUpload(request) {
  const form = await request.formData().catch(() => null);
  const platform = String(form?.get('platform') || '');
  const token = String(form?.get('token') || '');
  const method = String(form?.get('method') || '');
  const file = form?.get('file');
  if ((platform !== 'telegram' && platform !== 'bale') || !/^[A-Za-z0-9:_.-]{8,220}$/.test(token) || !BOT_UPLOAD_FIELDS[method] || !file || typeof file === 'string' || file.size > BOT_UPLOAD_MAX) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  const upstream = new FormData();
  upstream.append('chat_id', String(form.get('chat_id') || ''));
  if (form.get('caption')) upstream.append('caption', String(form.get('caption')).slice(0, 1000));
  upstream.append(BOT_UPLOAD_FIELDS[method], file, file.name || 'file');
  try {
    const response = await fetch(`${BOT_BASE[platform]}${token}/${method}`, { method: 'POST', body: upstream, signal: AbortSignal.timeout(60000) });
    return new Response(await response.text(), { status: response.status, headers: { 'Content-Type': 'application/json', ...CORS } });
  } catch {
    return json({ ok: false, error: 'upstream_failed' }, 502);
  }
}

async function handleBotFile(request) {
  const body = await readJson(request);
  const bases = { telegram: 'https://api.telegram.org/file/bot', bale: 'https://tapi.bale.ai/file/bot' };
  const base = bases[String(body?.platform || '')];
  const path = String(body?.file_path || '');
  if (!base || !/^[A-Za-z0-9:_.-]{8,220}$/.test(String(body.token || '')) || !/^[A-Za-z0-9_\-./]{1,300}$/.test(path) || path.includes('..')) return json({ error: 'bad_request' }, 400);
  const response = await fetch(`${base}${body.token}/${path}`, { signal: AbortSignal.timeout(45000) });
  return new Response(response.body, { status: response.status, headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream', ...CORS } });
}

/** OpenRouter pass-through with the user's own key, for networks that filter openrouter.ai. */
async function handleAiChat(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: { message: 'missing_key' } }, 401);
  const body = await request.text();
  if (body.length > 6000000) return json({ error: { message: 'too_large' } }, 413);
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth, 'X-Title': 'Pasargad' }, body, signal: AbortSignal.timeout(60000) });
  return new Response(await response.text(), { status: response.status, headers: { 'Content-Type': 'application/json', ...CORS } });
}

/** Paasta is called only from the Worker; its API key is never sent to the APK. */
async function handlePaastaAiChat(request, env) {
  const key = String(env.PAASTA_API_KEY || '').trim();
  if (!key) return json({ error: { message: 'paasta_not_configured' } }, 503);
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  const minute = Math.floor(Date.now() / 60000);
  const rateKey = `paasta_ai_rate:${clientIp}:${minute}`;
  const used = Number(await env.PUSH.get(rateKey).catch(() => '0')) || 0;
  if (used >= 10) return json({ error: { message: 'rate_limited' } }, 429);
  await env.PUSH.put(rateKey, String(used + 1), { expirationTtl: 120 }).catch(() => {});
  const raw = await request.text();
  if (raw.length > 512000) return json({ error: { message: 'too_large' } }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: { message: 'bad_json' } }, 400); }
  const allowed = new Set([
    'paasta/deepseek-v4-flash:free',
    'paasta/gemma-4-31b:free',
    'paasta/qwen3.5-9b:free',
    'paasta/qwen3.8-27b:free',
  ]);
  const model = String(body?.model || 'paasta/deepseek-v4-flash:free');
  if (!allowed.has(model)) return json({ error: { message: 'model_not_allowed' } }, 400);
  if (!Array.isArray(body?.messages) || body.messages.length > 40) return json({ error: { message: 'bad_messages' } }, 400);
  const payload = JSON.stringify({ model, messages: body.messages, max_tokens: Math.min(2048, Math.max(64, Number(body.max_tokens) || 1200)) });
  try {
    const upstream = await fetch('https://console.paasta.cloud/api/ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: payload,
      signal: AbortSignal.timeout(60000),
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
    });
  } catch {
    return json({ error: { message: 'paasta_unreachable' } }, 502);
  }
}

/** Owner-only backend management assistant. It receives operational summaries, never message contents. */
async function handleAdminAiAnalyze(request, env) {
  const expected = String(env.PASARGAD_ADMIN_AI_TOKEN || '');
  const supplied = String(request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!expected || supplied.length !== expected.length) return json({ error: 'unauthorized' }, 401);
  let matched = 0;
  for (let i = 0; i < expected.length; i += 1) matched |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  if (matched !== 0) return json({ error: 'unauthorized' }, 401);
  const openRouterKey = String(env.OPENROUTER_API_KEY || '').trim();
  const groqKey = String(env.GROQ_API_KEY || '').trim();
  if (!openRouterKey && !groqKey) return json({ error: 'admin_ai_not_configured' }, 503);
  const body = await readJson(request);
  const snapshot = body?.snapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return json({ error: 'bad_request' }, 400);
  const safe = {
    capturedAt: String(snapshot.capturedAt || new Date().toISOString()).slice(0, 40),
    relayStatus: String(snapshot.relayStatus || 'unknown').slice(0, 40),
    activeConnections: Math.max(0, Math.min(1000000, Number(snapshot.activeConnections) || 0)),
    queuedMessages: Math.max(0, Math.min(1000000, Number(snapshot.queuedMessages) || 0)),
    failedMessages: Math.max(0, Math.min(1000000, Number(snapshot.failedMessages) || 0)),
    recentErrors: Array.isArray(snapshot.recentErrors)
      ? snapshot.recentErrors.slice(0, 12).map((value) => String(value).replace(/[\r\n\t]/g, ' ').slice(0, 240))
      : [],
  };
  const messages = [
    { role: 'system', content: 'You are Pasargad backend operations assistant. Analyze only the supplied aggregate operational metrics. Respond in Persian with: وضعیت، علت‌های محتمل، اولویت اقدام‌ها. Never request secrets or message contents. Do not claim to execute changes; provide recommendations only.' },
    { role: 'user', content: JSON.stringify(safe) },
  ];
  let lastResponse = null;
  if (openRouterKey) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openRouterKey}`, 'X-Title': 'Pasargad Admin AI' },
        body: JSON.stringify({
          model: (() => { const candidate = String(env.PASARGAD_ADMIN_AI_MODEL || 'openrouter/free'); return candidate === 'openrouter/free' || candidate.endsWith(':free') ? candidate : 'openrouter/free'; })(),
          max_tokens: 1200,
          messages,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const text = await upstream.text();
      if (upstream.ok) return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
      lastResponse = { text, status: upstream.status };
    } catch {
      lastResponse = { text: JSON.stringify({ error: 'openrouter_unreachable' }), status: 502 };
    }
  }
  if (groqKey) {
    try {
      const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: String(env.PASARGAD_ADMIN_GROQ_MODEL || 'openai/gpt-oss-20b'),
          max_completion_tokens: 1200,
          messages,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const text = await upstream.text();
      return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
    } catch {
      return json({ error: 'groq_unreachable' }, 502);
    }
  }
  return new Response(lastResponse?.text || JSON.stringify({ error: 'ai_provider_unavailable' }), {
    status: lastResponse?.status || 502,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });
}

/** Public channel files (through the TelegramRSS service) for phones that cannot reach it directly. */
async function handleConnectFile(url) {
  const channel = String(url.searchParams.get('channel') || '');
  const id = String(url.searchParams.get('id') || '');
  if (!/^[A-Za-z0-9_]{4,64}$/.test(channel) || !/^\d{1,12}$/.test(id)) return json({ error: 'bad_request' }, 400);
  const response = await fetch(`https://tg.i-c-a.su/media/${channel}/${id}`);
  if (!response.ok) return json({ error: 'file_unavailable' }, response.status === 429 ? 429 : 502);
  const headers = new Headers(CORS);
  for (const name of ['content-type', 'content-length', 'content-disposition']) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(response.body, { headers });
}

async function handleBotCall(request) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request', diagnostic: 'invalid_json' }, 400);
  const platform = String(body.platform || '');
  const base = BOT_BASE[platform];
  const method = String(body.method || '');
  const token = String(body.token || '').trim();
  if (!base || !/^[A-Za-z]{3,40}$/.test(method) || !/^[A-Za-z0-9:_.-]{8,220}$/.test(token)) {
    return json({ ok: false, error: 'bad_request', diagnostic: 'invalid_token_or_method' }, 400);
  }
  const params = body.params && typeof body.params === 'object' ? body.params : {};
  // Preserve literal ':' in Telegram/Bale tokens (already allowlisted above).
  const target = `${base}${token}/${method}`;
  const attempts = platform === 'rubika'
    ? [{ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }]
    : [
        { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString() },
      ];
  let lastErr = '';
  for (const init of attempts) {
    try {
      const response = await fetch(target, {
        method: 'POST',
        headers: init.headers,
        body: init.body,
        signal: AbortSignal.timeout(14000),
      });
      const text = await response.text();
      return new Response(text, {
        status: response.status >= 200 && response.status < 600 ? response.status : 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
      });
    } catch (err) {
      lastErr = String(err?.name || err?.message || 'network_error');
    }
  }
  const isIranBot = platform === 'bale' || platform === 'rubika';
  return json({
    ok: false,
    error: 'upstream_failed',
    diagnostic: lastErr.includes('Timeout') || lastErr.includes('Abort') ? 'upstream_timeout' : 'upstream_unreachable',
    message: isIranBot
      ? 'سرور رلهٔ ابری (خارج از ایران) نتوانست به API بله/روبیکا وصل شود. روی APK اندروید یا با یک bridge ایرانی این مسیر مستقیم کار می‌کند.'
      : 'ارتباط سرور رله با API تلگرام برقرار نشد.',
  }, 502);
}

/** Issue short-lived Cloudflare TURN credentials only to a signed-in Pasargad identity. */
async function handleTurnCredentials(request, env) {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    return json({ error: 'turn_not_configured' }, 503);
  }
  const body = await readJson(request);
  const pub = body && await authenticate(body);
  if (!pub) return json({ error: 'unauthorized' }, 401);

  // Avoid repeated credential minting from a single identity in a short window.
  const rateKey = `turn_rate:${pub}`;
  if (await env.PUSH.get(rateKey).catch(() => null)) {
    return json({ error: 'rate_limited' }, 429);
  }
  await env.PUSH.put(rateKey, '1', { expirationTtl: 30 }).catch(() => {});

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 86400 }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) return json({ error: 'turn_provider_failed' }, 502);
    const result = await response.json();
    if (!Array.isArray(result.iceServers) || !result.iceServers.length) {
      return json({ error: 'turn_invalid_response' }, 502);
    }
    return json({ iceServers: result.iceServers, expiresIn: 86400 });
  } catch {
    return json({ error: 'turn_unavailable' }, 502);
  }
}

/** Channel profile picture, preferring saved exact og:image/page photo URL, cached 24h at edge. */
async function handleConnectAvatar(username, env) {
  const cache = caches.default;
  const key = new Request(`https://avatar.pasargad.internal/${username.toLowerCase()}`);
  const hit = await cache.match(key);
  if (hit) return hit;

  const channelId = connectChannelId(username);
  const saved = await env.PUSH.get(`connect_avatar:${channelId}`).catch(() => null);
  const candidates = [saved, `https://t.me/i/userpic/320/${encodeURIComponent(username)}.jpg`].filter(Boolean);
  for (const target of candidates) {
    try {
      const response = await fetch(target, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      const type = response.headers.get('content-type') || '';
      if (!response.ok || !type.startsWith('image/')) continue;
      const out = new Response(response.body, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', ...CORS } });
      await cache.put(key, out.clone());
      return out;
    } catch { /* try next */ }
  }
  return new Response(null, { status: 404, headers: CORS });
}

/** Range-enabled streaming proxy for Telegram CDN media so photos, videos, voice notes & stickers load without VPN. */
async function handleConnectMedia(request, url) {
  const raw = String(url.searchParams.get('url') || '');
  if (!/^https:\/\/(?:cdn\d*\.telesco\.pe|t\.me\/i\/userpic)\//i.test(raw)) {
    return json({ error: 'media_origin_not_allowed' }, 403);
  }
  const upstreamHeaders = { 'User-Agent': 'Mozilla/5.0' };
  const range = request.headers.get('Range');
  if (range) upstreamHeaders.Range = range;
  try {
    const res = await fetch(raw, { headers: upstreamHeaders, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    if (!res.ok && res.status !== 206) return new Response(null, { status: res.status, headers: CORS });
    const headers = new Headers(CORS);
    for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag']) {
      const v = res.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.set('Cache-Control', 'public, max-age=86400');
    return new Response(res.body, { status: res.status, headers });
  } catch {
    return new Response(null, { status: 502, headers: CORS });
  }
}


const IG_GRAPH_BASE = 'https://graph.instagram.com/v27.0';
const IG_TOKEN_RE = /^[A-Za-z0-9._|-]{24,512}$/;
const IG_ID_RE = /^\d{3,32}$/;
function igBearer(request) {
  const raw = request.headers.get('Authorization') || '';
  if (!raw.startsWith('Bearer ')) return null;
  const token = raw.slice(7).trim();
  return IG_TOKEN_RE.test(token) ? token : null;
}
async function igGraph(request, path, method = 'GET', body = undefined) {
  const token = igBearer(request);
  if (!token) return json({ ok: false, error: 'missing_token', message: 'توکن معتبر Instagram Graph API ارسال نشده است.' }, 401);
  try {
    const upstream = await fetch(IG_GRAPH_BASE + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const error = data && data.error || {};
      const status = upstream.status === 401 ? 401 : upstream.status === 403 ? 403 : 502;
      return json({ ok: false, error: String(error.type || error.code || 'instagram_api_error'), message: String(error.message || 'خطا در API رسمی اینستاگرام.') }, status);
    }
    return json({ ok: true, data });
  } catch {
    return json({ ok: false, error: 'upstream_unreachable', message: 'ارتباط Worker با API رسمی اینستاگرام برقرار نشد.' }, 502);
  }
}
// ---------------------------------------------------------------------------
// Public Instagram (no login, no Meta developer token): any public page's
// recent posts and a single post/reel by link. Unofficial: Instagram may
// rate-limit Cloudflare's addresses, so every route is tried in turn, good
// results are cached, and the last good copy is served when all routes fail.
// Video and image files go through /api/v1/instagram/media (Range-capable).
// ---------------------------------------------------------------------------
const IG_PUBLIC_USER_RE = /^[A-Za-z0-9._]{1,30}$/;
const IG_SHORTCODE_RE = /^[A-Za-z0-9_-]{5,64}$/;
const IG_WEB_APP_ID = '936619743392459';
const IG_PUBLIC_CACHE_SECONDS = 15 * 60;
const IG_PUBLIC_STALE_SECONDS = 24 * 60 * 60;
const IG_BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IG_APP_UA = 'Instagram 361.0.0.46.88 Android (34/14; 420dpi; 1080x2340; Google; Pixel 8; shiba; shiba; en_US; 674675155)';
const IG_GOOGLE_QUERY = '_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';

const IG_PROFILE_ROUTES = [
  { id: 'web-api', url: (u) => `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}`, ua: IG_BROWSER_UA, web: true },
  { id: 'mobile-api', url: (u) => `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}`, ua: IG_APP_UA, web: false },
  { id: 'google-translate', url: (u) => `https://www-instagram-com.translate.goog/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}&${IG_GOOGLE_QUERY}`, ua: IG_BROWSER_UA, web: true },
];

function igMediaProxyPath(raw) {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || !(host.endsWith('.cdninstagram.com') || host.endsWith('.fbcdn.net'))) return undefined;
    return '/api/v1/instagram/media?url=' + encodeURIComponent(u.toString());
  } catch { return undefined; }
}

function igPublicHeaders(route, referer) {
  const headers = {
    'User-Agent': route.ua,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'X-IG-App-ID': IG_WEB_APP_ID,
  };
  if (route.web) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
    headers.Referer = referer;
    headers.Origin = 'https://www.instagram.com';
    headers['Sec-Fetch-Site'] = 'same-origin';
    headers['Sec-Fetch-Mode'] = 'cors';
  }
  return headers;
}

function igNodeToPost(node) {
  if (!node || typeof node !== 'object') return null;
  const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text || '';
  const children = Array.isArray(node.edge_sidecar_to_children?.edges)
    ? node.edge_sidecar_to_children.edges.map((edge) => edge?.node).filter(Boolean)
    : [];
  const items = (children.length ? children : [node]).map((item) => ({
    type: item.is_video ? 'video' : 'image',
    url: igMediaProxyPath(item.is_video ? item.video_url : (item.display_url || item.thumbnail_src)),
    poster: igMediaProxyPath(item.display_url || item.thumbnail_src),
    width: item.dimensions?.width || undefined,
    height: item.dimensions?.height || undefined,
  })).filter((item) => item.url || item.poster);
  const code = String(node.shortcode || node.code || '');
  return {
    id: String(node.id || code),
    code,
    link: code ? `https://www.instagram.com/p/${code}/` : undefined,
    caption: caption.slice(0, 4000),
    takenAt: Number(node.taken_at_timestamp || 0) * 1000 || undefined,
    isVideo: Boolean(node.is_video),
    views: Number(node.video_view_count || node.video_play_count || 0) || undefined,
    likes: Number(node.edge_liked_by?.count || node.edge_media_preview_like?.count || 0) || undefined,
    // A video with no file in the profile list can still be opened by its link.
    needsPostLookup: Boolean(node.is_video) && !items.some((item) => item.type === 'video' && item.url),
    items,
  };
}

function igParseProfile(data, username) {
  const user = data?.data?.user;
  if (!user) return null;
  const edges = Array.isArray(user.edge_owner_to_timeline_media?.edges) ? user.edge_owner_to_timeline_media.edges : [];
  return {
    username: String(user.username || username),
    title: String(user.full_name || user.username || username),
    bio: String(user.biography || '').slice(0, 1000),
    avatar: igMediaProxyPath(user.profile_pic_url_hd || user.profile_pic_url),
    followers: Number(user.edge_followed_by?.count || 0) || undefined,
    isPrivate: Boolean(user.is_private),
    posts: edges.map((edge) => igNodeToPost(edge?.node)).filter(Boolean),
  };
}

async function igFetchProfileRoute(username, route) {
  const response = await fetch(route.url(username), {
    headers: igPublicHeaders(route, `https://www.instagram.com/${encodeURIComponent(username)}/`),
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status >= 300 && response.status < 400) throw new Error(`${route.id}_redirect_login`);
  if (!response.ok) throw new Error(`${route.id}_http_${response.status}`);
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`${route.id}_not_json`); }
  const profile = igParseProfile(data, username);
  if (!profile) throw new Error(`${route.id}_no_user`);
  return profile;
}

function igUnescapeJson(value) {
  try { return JSON.parse(`"${value}"`); } catch { return value.replace(/\\\//g, '/').replace(/\\u0026/g, '&'); }
}

async function igFetchPostEmbed(code) {
  const response = await fetch(`https://www.instagram.com/p/${encodeURIComponent(code)}/embed/captioned/`, {
    headers: { 'User-Agent': IG_BROWSER_UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status >= 300 && response.status < 400) throw new Error('embed_redirect_login');
  if (!response.ok) throw new Error(`embed_http_${response.status}`);
  const html = await response.text();
  const videos = [...html.matchAll(/\\?"video_url\\?"\s*:\s*\\?"((?:[^"\\]|\\.)+?)\\?"/g)].map((m) => igUnescapeJson(m[1].replace(/\\\\/g, '\\')));
  const images = [...html.matchAll(/\\?"display_url\\?"\s*:\s*\\?"((?:[^"\\]|\\.)+?)\\?"/g)].map((m) => igUnescapeJson(m[1].replace(/\\\\/g, '\\')));
  const imgTag = /class="EmbeddedMediaImage"[^>]*src="([^"]+)"/i.exec(html)?.[1];
  const poster = images[0] || (imgTag ? decodeHtmlEntities(imgTag) : undefined);
  const caption = /class="Caption"[^>]*>([\s\S]*?)<div class="CaptionComments"/i.exec(html)?.[1];
  const author = /class="UsernameText"[^>]*>([^<]+)</i.exec(html)?.[1];
  const items = [];
  const seen = new Set();
  for (const url of videos) {
    const proxied = igMediaProxyPath(url);
    if (proxied && !seen.has(proxied)) { seen.add(proxied); items.push({ type: 'video', url: proxied, poster: igMediaProxyPath(poster) }); }
  }
  if (!items.length && poster) items.push({ type: 'image', url: igMediaProxyPath(poster), poster: igMediaProxyPath(poster) });
  if (!items.length) throw new Error('embed_no_media');
  return {
    code,
    link: `https://www.instagram.com/p/${code}/`,
    author: author ? decodeHtmlEntities(author).trim() : undefined,
    caption: caption ? decodeHtmlEntities(caption.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim().slice(0, 4000) : '',
    isVideo: items.some((item) => item.type === 'video'),
    videoFound: videos.length > 0,
    items,
  };
}

function igShortcodeFrom(value) {
  const raw = String(value || '').trim();
  const fromUrl = /instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,64})/i.exec(raw)?.[1];
  const code = fromUrl || raw;
  return IG_SHORTCODE_RE.test(code) ? code : null;
}

async function igCached(key, env, load) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(`https://pasargad-ig-cache.invalid/${encodeURIComponent(key)}`);
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) { const data = await hit.json().catch(() => null); if (data) return { ...data, cached: true }; }
  }
  try {
    const fresh = await load();
    const body = JSON.stringify(fresh);
    if (cache) await cache.put(cacheKey, new Response(body, { headers: { 'Cache-Control': `public, max-age=${IG_PUBLIC_CACHE_SECONDS}` } }));
    if (env?.PUSH) await env.PUSH.put(`ig_stale:${key}`, body, { expirationTtl: IG_PUBLIC_STALE_SECONDS }).catch(() => {});
    return fresh;
  } catch (error) {
    const stale = env?.PUSH ? await env.PUSH.get(`ig_stale:${key}`, 'json').catch(() => null) : null;
    if (stale) return { ...stale, stale: true, error: String(error?.message || error).slice(0, 120) };
    throw error;
  }
}

async function igLoadProfile(username) {
  const errors = [];
  for (const route of IG_PROFILE_ROUTES) {
    try {
      const profile = await igFetchProfileRoute(username, route);
      return { ok: true, route: route.id, fetchedAt: Date.now(), profile };
    } catch (error) { errors.push(String(error?.message || error).slice(0, 80)); }
  }
  throw new Error(errors.join(', ') || 'all_instagram_routes_failed');
}

async function handleInstagramPublic(request, url, path, env) {
  if (request.method !== 'GET') return null;
  if (path === '/api/v1/instagram/public/profile') {
    const username = String(url.searchParams.get('username') || '').trim().replace(/^@/, '').toLowerCase();
    if (!IG_PUBLIC_USER_RE.test(username)) return json({ ok: false, error: 'invalid_username', message: 'نام کاربری اینستاگرام معتبر نیست.' }, 400);
    try {
      return json(await igCached(`profile:${username}`, env, () => igLoadProfile(username)));
    } catch (error) {
      return json({ ok: false, error: 'instagram_unreachable', detail: String(error?.message || error).slice(0, 300), message: 'اینستاگرام فعلاً به Worker جواب نداد. چند دقیقهٔ دیگر دوباره امتحان کنید.' }, 502);
    }
  }
  if (path === '/api/v1/instagram/public/post') {
    const code = igShortcodeFrom(url.searchParams.get('url') || url.searchParams.get('code'));
    if (!code) return json({ ok: false, error: 'invalid_post', message: 'لینک پست یا ریل اینستاگرام معتبر نیست.' }, 400);
    try {
      return json(await igCached(`post:${code}`, env, async () => ({ ok: true, fetchedAt: Date.now(), post: await igFetchPostEmbed(code) })));
    } catch (error) {
      return json({ ok: false, error: 'instagram_unreachable', detail: String(error?.message || error).slice(0, 300), message: 'این پست از راه Worker باز نشد.' }, 502);
    }
  }
  if (path === '/api/v1/instagram/public/probe') {
    const username = String(url.searchParams.get('username') || 'instagram').trim().replace(/^@/, '').toLowerCase();
    const safeUser = IG_PUBLIC_USER_RE.test(username) ? username : 'instagram';
    const routes = await Promise.all(IG_PROFILE_ROUTES.map(async (route) => {
      const started = Date.now();
      try {
        const profile = await igFetchProfileRoute(safeUser, route);
        return { id: route.id, ok: true, latencyMs: Date.now() - started, posts: profile.posts.length, videos: profile.posts.filter((p) => p.isVideo && !p.needsPostLookup).length };
      } catch (error) {
        return { id: route.id, ok: false, latencyMs: Date.now() - started, error: String(error?.message || error).slice(0, 80) };
      }
    }));
    let embed;
    const code = igShortcodeFrom(url.searchParams.get('post'));
    if (code) {
      try { const post = await igFetchPostEmbed(code); embed = { ok: true, items: post.items.length, videoFound: post.videoFound }; }
      catch (error) { embed = { ok: false, error: String(error?.message || error).slice(0, 80) }; }
    }
    return json({ ok: true, version: VERSION, username: safeUser, routes, embed });
  }
  return null;
}

async function handleInstagram(request, url, path, env) {
  if (path.startsWith('/api/v1/instagram/public/')) return handleInstagramPublic(request, url, path, env);
  if (path === '/api/v1/instagram/profile' && request.method === 'GET') {
    const result = await igGraph(request, '/me?fields=id,username,name,account_type,media_count,profile_picture_url');
    if (!result.ok) return result;
    const payload = await result.json();
    return json({ ok: true, profile: payload.data || {} });
  }
  if (path === '/api/v1/instagram/media-feed' && request.method === 'GET') {
    const limit = Math.max(1, Math.min(50, Math.floor(Number(url.searchParams.get('limit') || 20))));
    const result = await igGraph(request, '/me/media?fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=' + limit);
    if (!result.ok) return result;
    const payload = await result.json();
    return json({ ok: true, items: Array.isArray(payload.data?.data) ? payload.data.data : [] });
  }
  if (path === '/api/v1/instagram/stories' && request.method === 'GET') {
    const userId = String(url.searchParams.get('userId') || '');
    if (!IG_ID_RE.test(userId)) return json({ ok: false, error: 'invalid_user_id', message: 'شناسه حساب اینستاگرام نامعتبر است.' }, 400);
    const result = await igGraph(request, '/' + userId + '/stories?fields=id,media_type,media_url,thumbnail_url,permalink,timestamp');
    if (!result.ok) return result;
    const payload = await result.json();
    return json({ ok: true, items: Array.isArray(payload.data?.data) ? payload.data.data : [] });
  }
  if (path === '/api/v1/instagram/conversations' && request.method === 'GET') {
    const result = await igGraph(request, '/me/conversations?platform=instagram&fields=id,updated_time,participants,messages.limit(20){id,message,from,created_time}&limit=15');
    if (!result.ok) return result;
    const payload = await result.json();
    return json({ ok: true, conversations: Array.isArray(payload.data?.data) ? payload.data.data : [] });
  }
  if (path === '/api/v1/instagram/messages/send' && request.method === 'POST') {
    const token = igBearer(request);
    if (!token) return json({ ok: false, error: 'missing_token', message: 'توکن معتبر ارسال نشده است.' }, 401);
    const body = await readJson(request);
    const recipientId = String(body?.recipientId || '');
    const message = String(body?.text || '').trim().slice(0, 1000);
    if (!IG_ID_RE.test(recipientId) || !message) return json({ ok: false, error: 'invalid_message', message: 'گیرنده یا متن پیام معتبر نیست.' }, 400);
    return igGraph(request, '/me/messages', 'POST', { recipient: { id: recipientId }, message: { text: message } });
  }
  if (path === '/api/v1/instagram/media' && request.method === 'GET') {
    const raw = String(url.searchParams.get('url') || '');
    let current;
    try { current = new URL(raw); } catch { return json({ ok: false, error: 'invalid_media_url' }, 400); }
    const allowed = (u) => u.protocol === 'https:' && !u.username && !u.password &&
      (u.hostname.toLowerCase().endsWith('.cdninstagram.com') || u.hostname.toLowerCase().endsWith('.fbcdn.net'));
    for (let hop = 0; hop < 4; hop += 1) {
      if (!allowed(current)) return json({ ok: false, error: 'media_host_not_allowed' }, 403);
      let upstream;
      try {
        upstream = await fetch(current.toString(), {
          headers: { ...(request.headers.get('Range') ? { Range: request.headers.get('Range') } : {}), 'User-Agent': 'Mozilla/5.0 (compatible; PasargadInstagramBridge/1.0)' },
          redirect: 'manual',
          signal: AbortSignal.timeout(25000),
        });
      } catch { return json({ ok: false, error: 'media_upstream_failed' }, 502); }
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('Location');
        if (!location) return json({ ok: false, error: 'media_redirect_missing' }, 502);
        try { current = new URL(location, current); } catch { return json({ ok: false, error: 'media_redirect_invalid' }, 502); }
        continue;
      }
      const headers = new Headers(CORS);
      for (const key of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
        const value = upstream.headers.get(key); if (value) headers.set(key, value);
      }
      headers.set('Cache-Control', 'no-store');
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    return json({ ok: false, error: 'media_redirect_limit' }, 502);
  }
  return null;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === '/api/v1/turn/credentials' && request.method === 'POST') return handleTurnCredentials(request, env);
      if (path === '/api/v1/health' && request.method === 'GET') {
        return json({ ok: true, version: VERSION, push: Boolean(env.VAPID_PRIVATE && env.VAPID_PUBLIC), fcm: Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON) });
      }
      if (path === '/api/v1/owner/recovery/save' && request.method === 'POST') return handleOwnerRecoverySave(request, env);
      if (path === '/api/v1/owner/recovery/load' && request.method === 'POST') return handleOwnerRecoveryLoad(request, env);
      if (path === '/api/v1/inbox/store' && request.method === 'POST') return handleInboxStore(request, env);
      if (path === '/api/v1/inbox/drain' && request.method === 'POST') return handleInboxDrain(request, env);
      if (path === '/api/v1/push/subscribe' && request.method === 'POST') return handlePushSubscribe(request, env);
      if (path === '/api/v1/push/unsubscribe' && request.method === 'POST') return handlePushUnsubscribe(request, env);
      if (path === '/api/v1/push/notify' && request.method === 'POST') return handlePushNotify(request, env);
      if (path === '/api/v1/fcm/register' && request.method === 'POST') return handleFcmRegister(request, env);
      if (path.startsWith('/api/v1/instagram/')) { const instagramResponse = await handleInstagram(request, url, path, env); if (instagramResponse) return instagramResponse; }
      if (path === '/api/v1/reels' && request.method === 'GET') return handleReelsList(url, env);
      if (path === '/api/v1/reels' && request.method === 'POST') return handleReelPublish(request, env);
      if (path === '/api/v1/bot/call' && request.method === 'POST') return handleBotCall(request);
      if (path === '/api/v1/bot/upload' && request.method === 'POST') return handleBotUpload(request);
      if (path === '/api/v1/bot/file' && request.method === 'POST') return handleBotFile(request);
      if (path === '/api/v1/ai/chat' && request.method === 'POST') return handleAiChat(request);
      if (path === '/api/v1/ai/paasta' && request.method === 'POST') return handlePaastaAiChat(request, env);
      if (path === '/api/v1/admin/ai/analyze' && request.method === 'POST') return handleAdminAiAnalyze(request, env);
      const avatarRoute = /^\/api\/v1\/connect\/avatar\/([A-Za-z0-9_]{4,64})$/.exec(path);
      if (avatarRoute && request.method === 'GET') return handleConnectAvatar(avatarRoute[1], env);
      if (path === '/api/v1/connect/media' && (request.method === 'GET' || request.method === 'HEAD')) return handleConnectMedia(request, url);
      if (path === '/api/v1/connect/file' && request.method === 'GET') return handleConnectFile(url);
      if (path === '/api/v1/connect/status' && request.method === 'GET') return handleConnectStatus(env);
      if (path === '/api/v1/connect/mirror' && request.method === 'GET') return handleConnectMirror(url);
      if (path === '/api/v1/connect/routes' && request.method === 'GET') return handleConnectRoutesProbe(url);
      if (path === '/api/v1/connect/configs' && request.method === 'GET') return handleConnectConfigs(url);
      if (path === '/api/v1/connect/channels' && request.method === 'GET') return handleConnectChannels(url, env);
      if (path === '/api/v1/connect/channels' && request.method === 'POST') return handleConnectAdd(request, env);
      const connectPosts = /^\/api\/v1\/connect\/channels\/([^/]+)\/posts$/.exec(path);
      if (connectPosts && request.method === 'GET') return handleConnectPosts(url, env, connectPosts[1]);
      const connectSync = /^\/api\/v1\/connect\/channels\/([^/]+)\/sync$/.exec(path);
      if (connectSync && request.method === 'POST') return handleConnectSync(request, env, connectSync[1]);
      if (path === '/api/v1/channel/subscribe' && request.method === 'POST') return handleMembership(request, env, 'subscribe');
      if (path === '/api/v1/channel/unsubscribe' && request.method === 'POST') return handleMembership(request, env, 'unsubscribe');
      if (path === '/api/v1/channel/count' && request.method === 'GET') return handleMembershipCount(url, env);
      const channelMessage = /^\/api\/v1\/channel\/([^/]+)\/messages$/.exec(path);
      if (channelMessage) {
        const [, channelId] = channelMessage;
        if (request.method === 'GET') return handleChannelMessagesList(url, env, channelId);
        if (request.method === 'POST') return handleChannelMessagePublish(request, env, channelId);
      }
      if (path === '/api/v1/blob/init' && request.method === 'POST') return handleBlobInit(request, env);
      const blob = /^\/api\/v1\/blob\/([a-f0-9]{64})\/(meta|\d{1,6})$/.exec(path);
      if (blob) {
        const [, id, part] = blob;
        if (part === 'meta' && request.method === 'GET') return handleBlobMeta(env, id);
        if (part !== 'meta' && request.method === 'PUT') return handleBlobPut(request, env, id, part, url);
        if (part !== 'meta' && request.method === 'GET') return handleBlobGet(env, id, part);
      }
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      return json({ error: 'server_error', detail: String(error && error.message || error).slice(0, 200) }, 500);
    }
  },

  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.prepare('DELETE FROM inbox WHERE expires < ?').bind(now).run();
    await env.DB.prepare('DELETE FROM reels WHERE expires < ?').bind(now).run();
      await env.DB.prepare('DELETE FROM channel_messages WHERE expires < ?').bind(now).run();
      await env.DB.prepare('DELETE FROM connect_sync_locks WHERE locked_until < ?').bind(now).run();
      await env.DB.prepare('DELETE FROM blob_meta WHERE expires < ?').bind(now).run();
    await env.DB.prepare('DELETE FROM blob_chunk WHERE id NOT IN (SELECT id FROM blob_meta)').run();
    // Unsubscribe tombstones only need to outlive the signature window.
    await env.DB.prepare('DELETE FROM chat_members WHERE active = 0 AND ts < ?').bind(now - 24 * 60 * 60 * 1000).run();
  },
};
