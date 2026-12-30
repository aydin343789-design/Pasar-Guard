/**
 * رلهٔ شخصی پاسارگاد — یک فایل، بدون پایگاه دادهٔ جدا.
 * فقط بسته‌های رمزشدهٔ پاسارگاد (kind 4077) را می‌پذیرد و تا یک هفته نگه می‌دارد.
 *
 * PORT          درگاه (پیش‌فرض 8080)
 * RELAY_SECRET  مسیر مخفی: فقط wss://host/<secret> پاسخ می‌دهد
 * RELAY_PEERS   رله‌های دیگر شما، جداشده با کاما؛ پیام‌ها بینشان همگام می‌شود
 * DATA_DIR      پوشهٔ ذخیره (پیش‌فرض ./data)
 */
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const KIND = 4077;
const WEEK = 7 * 24 * 3600;
const MAX_EVENT = 512 * 1024;
const MAX_TOTAL = Number(process.env.MAX_STORE_MB || 200) * 1024 * 1024;
const secret = (process.env.RELAY_SECRET || '').replace(/^\/+|\/+$/g, '');
const peers = (process.env.RELAY_PEERS || '').split(',').map((url) => url.trim()).filter(Boolean);
const dir = process.env.DATA_DIR || './data';
const file = join(dir, 'events.jsonl');

const events = new Map();
const clients = new Map();
let stored = 0;
let written = 0;
const seconds = () => Math.floor(Date.now() / 1000);
const size = (event) => event.content.length + 600;
const tagOf = (event, name) => event.tags.find((tag) => tag[0] === name)?.[1];
const expiry = (event) => Math.min(Number(tagOf(event, 'expiration')) || Infinity, event.created_at + WEEK);

function valid(event) {
  try {
    if (event.kind !== KIND || typeof event.content !== 'string' || size(event) > MAX_EVENT) return false;
    if (!Array.isArray(event.tags) || event.tags.length > 4 || !/^[a-f0-9]{8,64}$/.test(tagOf(event, 't') || '')) return false;
    if (event.created_at > seconds() + 3600 || expiry(event) <= seconds()) return false;
    const id = bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]))));
    return id === event.id && schnorr.verify(hexToBytes(event.sig), hexToBytes(id), hexToBytes(event.pubkey));
  } catch { return false; }
}

function remove(id) { const event = events.get(id); if (event) { stored -= size(event); events.delete(id); } }

function accept(event, persist = true) {
  events.set(event.id, event);
  stored += size(event);
  while (stored > MAX_TOTAL) remove(events.keys().next().value);
  if (persist) { appendFileSync(file, `${JSON.stringify(event)}\n`); written += 1; }
  for (const [socket, client] of clients) for (const [sub, filters] of client.subs) {
    if (filters.some((filter) => matches(filter, event))) socket.send(JSON.stringify(['EVENT', sub, event]));
  }
}

const matches = (filter, event) => (!filter.kinds || filter.kinds.includes(event.kind))
  && (!filter['#t'] || filter['#t'].includes(tagOf(event, 't')))
  && (!filter.since || event.created_at >= filter.since)
  && (!filter.until || event.created_at <= filter.until);

function compact() {
  for (const event of [...events.values()]) if (expiry(event) <= seconds()) remove(event.id);
  writeFileSync(`${file}.tmp`, [...events.values()].map((event) => `${JSON.stringify(event)}\n`).join(''));
  renameSync(`${file}.tmp`, file);
  written = 0;
}

mkdirSync(dir, { recursive: true });
if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) {
  try { const event = JSON.parse(line); if (!events.has(event.id) && valid(event)) accept(event, false); } catch { /* skip damaged line */ }
}
compact();
setInterval(compact, 3600_000).unref();

const http = createServer((request, response) => {
  const open = request.url === `/${secret}${secret ? '/' : ''}health`;
  response.writeHead(open ? 200 : 404, { 'content-type': 'text/plain' });
  response.end(open ? JSON.stringify({ ok: true, events: events.size, clients: clients.size }) : 'Not found');
});
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_EVENT + 4096 });
http.on('upgrade', (request, socket, head) => {
  const path = (request.url || '/').split('?')[0].replace(/^\/+|\/+$/g, '');
  if (path !== secret || clients.size >= 2000) return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  wss.handleUpgrade(request, socket, head, (client) => wss.emit('connection', client));
});

wss.on('connection', (socket) => {
  const client = { subs: new Map(), tokens: 120, at: Date.now(), alive: true };
  clients.set(socket, client);
  socket.on('pong', () => { client.alive = true; });
  socket.on('error', () => socket.terminate());
  socket.on('close', () => clients.delete(socket));
  socket.on('message', (data) => {
    const now = Date.now();
    client.tokens = Math.min(120, client.tokens + (now - client.at) / 250);
    client.at = now;
    let frame;
    try { frame = JSON.parse(data.toString()); } catch { return; }
    if (!Array.isArray(frame)) return;
    const [type, value] = frame;
    if (type === 'EVENT' && value) {
      const reply = (ok, reason = '') => socket.send(JSON.stringify(['OK', String(value.id), ok, reason]));
      if (events.has(value.id)) return reply(true, 'duplicate: already stored');
      if (client.tokens < 1) return reply(false, 'rate-limited: slow down');
      client.tokens -= 1;
      if (!valid(value)) return reply(false, 'invalid: only sealed Pasargad events');
      accept(value);
      reply(true);
    } else if (type === 'REQ' && typeof value === 'string' && value.length <= 64) {
      const filters = frame.slice(2, 6).filter((filter) => filter && typeof filter === 'object');
      if (client.subs.size >= 8 && !client.subs.has(value)) return;
      if (!secret && filters.some((filter) => !Array.isArray(filter['#t']) || !filter['#t'].length)) {
        return socket.send(JSON.stringify(['CLOSED', value, 'restricted: mailbox tag required']));
      }
      client.subs.set(value, filters);
      for (const event of events.values()) if (filters.some((filter) => matches(filter, event))) socket.send(JSON.stringify(['EVENT', value, event]));
      socket.send(JSON.stringify(['EOSE', value]));
    } else if (type === 'CLOSE') client.subs.delete(value);
  });
});
setInterval(() => {
  for (const [socket, client] of clients) {
    if (!client.alive) { socket.terminate(); continue; }
    client.alive = false;
    socket.ping();
  }
}, 30_000).unref();

function link(url, wait = 2000) {
  const socket = new WebSocket(url, { handshakeTimeout: 10_000, maxPayload: MAX_EVENT + 4096 });
  const push = (event) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(['EVENT', event])); };
  const local = { subs: new Map([['peer', [{}]]]), tokens: 0, at: 0, alive: true };
  const mirror = { send: (raw) => push(JSON.parse(raw)[2]), ping: () => { local.alive = true; }, terminate() {} };
  let beat;
  socket.on('open', () => {
    wait = 2000;
    socket.send(JSON.stringify(['REQ', 'peer', { kinds: [KIND], since: seconds() - WEEK }]));
    let delay = 0;
    for (const event of events.values()) setTimeout(push, (delay += 300), event).unref();
    clients.set(mirror, local);
    beat = setInterval(() => socket.ping(), 30_000);
  });
  socket.on('message', (data) => {
    try { const [type, , event] = JSON.parse(data.toString()); if (type === 'EVENT' && !events.has(event.id) && valid(event)) accept(event); } catch { /* ignore */ }
  });
  socket.on('error', () => {});
  socket.on('close', () => {
    clearInterval(beat);
    clients.delete(mirror);
    setTimeout(link, wait, url, Math.min(wait * 2, 300_000));
  });
}
peers.forEach((url) => link(url));

http.listen(Number(process.env.PORT || 8080), () => console.log(`Pasargad relay on :${http.address().port} — ${events.size} stored`));
