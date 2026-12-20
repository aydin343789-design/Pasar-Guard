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

const VERSION = '1.1.0-connect';
const AUTH_LABEL = 'pasargad-cloud-auth-v1:';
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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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

async function handlePushNotify(request, env) {
  const body = await readJson(request);
  const pub = body ? await authenticate(body) : null;
  if (!pub) return json({ error: 'unauthorized' }, 401);
  const box = String(body.box || '');
  if (!BOX.test(box)) return json({ error: 'bad_box' }, 400);
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return json({ ok: true, delivered: false, push: false });
  const rateKey = `rl:${box}`;
  if (await env.PUSH.get(rateKey)) return json({ ok: true, delivered: false, rateLimited: true });
  const raw = await env.PUSH.get(`sub:${box}`);
  if (!raw) return json({ ok: true, delivered: false, subscribed: false });
  await env.PUSH.put(rateKey, '1', { expirationTtl: PUSH_TTL_S });
  try {
    const response = await sendPush(JSON.parse(raw), env);
    if (response.status === 404 || response.status === 410) {
      await env.PUSH.delete(`sub:${box}`);
      return json({ ok: true, delivered: false, expired: true });
    }
    return json({ ok: true, delivered: response.ok, status: response.status });
  } catch (error) {
    return json({ ok: false, delivered: false, error: String(error && error.message || error) }, 502);
  }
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

function connectChannelId(username) { return `tg_${username.toLowerCase()}`; }
function validConnectMedia(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).map((item) => ({
    kind: ['photo', 'video', 'file'].includes(item?.kind) ? item.kind : 'file',
    url: typeof item?.url === 'string' && item.url.startsWith('https://') ? item.url.slice(0, 2048) : undefined,
    name: String(item?.name || '').slice(0, 160), mime: String(item?.mime || '').slice(0, 96),
    size: Number.isSafeInteger(item?.size) ? item.size : undefined,
  }));
}
function connectPost(row) {
  let media = []; try { media = JSON.parse(row.media_json || '[]'); } catch { /* ignore malformed cache */ }
  return { id: row.id, channelId: row.channel_id, externalId: row.external_id, text: row.text, caption: row.caption, publishedAt: row.published, media };
}
async function handleConnectStatus(env) {
  const configured = Boolean(env.CONNECT_INGEST_URL && env.CONNECT_INGEST_TOKEN);
  return json({ ok: true, status: { enabled: configured || CONNECT_DIRECT_FALLBACK, source: configured ? 'configured-ingest' : 'telegram-public-fallback' } });
}
async function handleConnectChannels(url, env) {
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 50)));
  const rows = await env.DB.prepare('SELECT id, username, title, description, status, last_sync, last_error, post_count FROM connect_channels ORDER BY updated DESC LIMIT ?').bind(limit).all();
  return json({ ok: true, channels: (rows.results || []).map((row) => ({ id: row.id, username: row.username, title: row.title, description: row.description, status: row.status, lastSyncAt: row.last_sync || undefined, lastError: row.last_error || undefined, postCount: row.post_count || 0 })) });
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
  return json({ ok: true, posts: result.map(connectPost), nextBefore: result.length === limit ? result[result.length - 1].published : undefined });
}

function stripTelegramHtml(value) {
  return String(value || '').replace(/<br\s*\/?>(?=.)/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

async function fetchTelegramPublicFallback(username) {
  const response = await fetch(`https://t.me/s/${encodeURIComponent(username)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PasargadRelay/1.0)' } });
  if (!response.ok) throw new Error(`telegram_http_${response.status}`);
  const html = await response.text();
  const titleMatch = /<meta\s+property="og:title"\s+content="([^"]*)"/i.exec(html);
  const title = titleMatch ? stripTelegramHtml(titleMatch[1]) : `@${username}`;
  const posts = [];
  for (const block of html.split('data-post="').slice(1).slice(-CONNECT_MAX_POSTS)) {
    const ref = /^([^"]+)"/.exec(block)?.[1];
    if (!ref) continue;
    const externalId = ref.split('/').pop();
    if (!externalId) continue;
    const textMatch = /<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/i.exec(block);
    const text = stripTelegramHtml(textMatch?.[1] || '');
    const media = [];
    const video = /<video[^>]+src="([^"]+)"/i.exec(block)?.[1];
    const photo = /background-image:url\('([^']+)'\)/i.exec(block)?.[1];
    const document = /<a[^>]+href="(https?:[^"]+)"[^>]*class="[^"]*(?:document|file)[^"]*"/i.exec(block)?.[1];
    if (video) media.push({ kind: 'video', url: video });
    else if (photo) media.push({ kind: 'photo', url: photo });
    else if (document) media.push({ kind: 'file', url: document });
    const time = /<time[^>]+datetime="([^"]+)"/i.exec(block)?.[1];
    const publishedAt = time ? Date.parse(time) : Date.now();
    if (text || media.length) posts.push({ id: externalId, text: text.slice(0, 12000), caption: '', publishedAt: Number.isFinite(publishedAt) ? publishedAt : Date.now(), media });
  }
  return { title, posts };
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
    for (const item of items) { const externalId = String(item?.id || '').slice(0, 160); if (!CONNECT_POST_ID.test(externalId)) continue; const published = Number.isSafeInteger(item?.publishedAt) ? item.publishedAt : now; await env.DB.prepare('INSERT OR REPLACE INTO connect_posts (id, channel_id, external_id, text, caption, published, media_json, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(await sha256Hex(`${channelId}:${externalId}`), channelId, externalId, String(item?.text || '').slice(0, 12000), String(item?.caption || '').slice(0, 4000), published, JSON.stringify(validConnectMedia(item?.media)), now).run(); imported += 1; }
    await env.DB.prepare('UPDATE connect_channels SET last_sync = ?, last_error = NULL, status = \'active\', post_count = (SELECT COUNT(*) FROM connect_posts WHERE channel_id = ?), updated = ? WHERE id = ?').bind(now, channelId, now, channelId).run(); return json({ ok: true, imported });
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

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === '/api/v1/health' && request.method === 'GET') {
        return json({ ok: true, version: VERSION, push: Boolean(env.VAPID_PRIVATE && env.VAPID_PUBLIC) });
      }
      if (path === '/api/v1/inbox/store' && request.method === 'POST') return handleInboxStore(request, env);
      if (path === '/api/v1/inbox/drain' && request.method === 'POST') return handleInboxDrain(request, env);
      if (path === '/api/v1/push/subscribe' && request.method === 'POST') return handlePushSubscribe(request, env);
      if (path === '/api/v1/push/unsubscribe' && request.method === 'POST') return handlePushUnsubscribe(request, env);
      if (path === '/api/v1/push/notify' && request.method === 'POST') return handlePushNotify(request, env);
      if (path === '/api/v1/reels' && request.method === 'GET') return handleReelsList(url, env);
      if (path === '/api/v1/reels' && request.method === 'POST') return handleReelPublish(request, env);
      if (path === '/api/v1/connect/status' && request.method === 'GET') return handleConnectStatus(env);
      if (path === '/api/v1/connect/channels' && request.method === 'GET') return handleConnectChannels(url, env);
      if (path === '/api/v1/connect/channels' && request.method === 'POST') return handleConnectAdd(request, env);
      const connectPosts = /^\/api\/v1\/connect\/channels\/([^/]+)\/posts$/.exec(path);
      if (connectPosts && request.method === 'GET') return handleConnectPosts(url, env, connectPosts[1]);
      const connectSync = /^\/api\/v1\/connect\/channels\/([^/]+)\/sync$/.exec(path);
      if (connectSync && request.method === 'POST') return handleConnectSync(request, env, connectSync[1]);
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
  },
};
