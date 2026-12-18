// Local smoke test for the Pasargad Cloud Relay. Run while `wrangler dev --port 8787` is up:
//   node test-local.mjs
import { ed25519 } from '@noble/curves/ed25519.js';
import { createHash } from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const enc = new TextEncoder();
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name} ${extra}`); if (!ok) failures += 1; };

const sk = ed25519.utils.randomSecretKey();
const pub = b64(ed25519.getPublicKey(sk));
function auth() {
  const ts = Date.now();
  const sig = b64(ed25519.sign(enc.encode(`pasargad-cloud-auth-v1:${ts}`), sk));
  return { pub, ts, sig };
}
async function call(path, body, method = 'POST') {
  const res = await fetch(`${BASE}${path}`, method === 'POST'
    ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { method });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, res };
}

const box = b64(createHash('sha256').update(`pasargad-inbox-v1:${pub}`).digest()).slice(0, 32);
const health = await call('/api/v1/health', null, 'GET');
check('health', health.data?.ok === true);

// inbox store requires no auth (payload already sealed), drain requires auth
let r = await call('/api/v1/inbox/store', { box, id: 'a1b2c3d4e5f60718293a4b5c', wire: 'GEREH1:sealed-test' });
check('store sealed wire', r.status === 200 && r.data?.ok);
r = await call('/api/v1/inbox/store', { box, id: 'zzz', wire: 'GEREH1:x' });
check('reject bad id', r.status === 400);
r = await call('/api/v1/inbox/store', { box, id: '000000000000000000000000', wire: 'plaintext' });
check('reject non-sealed wire', r.status === 400);
r = await call('/api/v1/inbox/drain', { ...auth(), pub: b64(ed25519.utils.randomSecretKey().slice(1, 33)) });
check('drain rejects invalid signature', r.status === 401 || r.data?.messages?.length === 0);
r = await call('/api/v1/inbox/drain', auth());
check('drain returns wire', r.data?.messages?.[0]?.wire === 'GEREH1:sealed-test');
r = await call('/api/v1/inbox/drain', auth());
check('drain empties mailbox', r.data?.messages?.length === 0);

r = await call('/api/v1/push/subscribe', { ...auth(), subscription: { endpoint: 'http://insecure', keys: { p256dh: 'a', auth: 'b' } } });
check('push subscribe rejects http', r.status === 400);
r = await call('/api/v1/push/subscribe', { ...auth(), subscription: { endpoint: 'https://example.invalid/push/1', keys: { p256dh: 'p', auth: 'a' } } });
check('push subscribe', r.status === 200);
r = await call('/api/v1/push/notify', { ...auth(), box });
check('notify without VAPID secrets is a no-op', r.data?.ok === true && r.data?.delivered === false);
r = await call('/api/v1/push/unsubscribe', auth());
check('push unsubscribe', r.status === 200);

const id = 'f'.repeat(64);
const chunk = new Uint8Array(96 * 1024).map((_, i) => i % 251);
const data = new Uint8Array([...chunk, ...chunk.slice(0, 100)]);
r = await call('/api/v1/blob/init', { ...auth(), id, size: data.byteLength, total: 2, mime: 'video/mp4' });
check('blob init', r.status === 200);
const q = new URLSearchParams({ ...auth() }).toString();
r = await fetch(`${BASE}/api/v1/blob/${id}/0?${q}`, { method: 'PUT', body: chunk });
check('blob put 0', r.status === 200);
r = await fetch(`${BASE}/api/v1/blob/${id}/1?${q}`, { method: 'PUT', body: data.slice(chunk.byteLength) });
check('blob put 1', r.status === 200);
r = await fetch(`${BASE}/api/v1/blob/${id}/0?${new URLSearchParams({ ...auth() }).toString()}`, { method: 'PUT', body: chunk.slice(10) });
check('blob put wrong size rejected', r.status === 400);
r = await call(`/api/v1/blob/${id}/meta`, null, 'GET');
check('blob meta', r.data?.total === 2 && r.data?.size === data.byteLength);
const got = new Uint8Array(await (await fetch(`${BASE}/api/v1/blob/${id}/1`)).arrayBuffer());
check('blob get 1', Buffer.compare(Buffer.from(got), Buffer.from(data.slice(chunk.byteLength))) === 0);
r = await call(`/api/v1/blob/${'e'.repeat(64)}/meta`, null, 'GET');
check('blob meta unknown 404', r.status === 404);

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
