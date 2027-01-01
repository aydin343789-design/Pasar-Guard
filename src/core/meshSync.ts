/**
 * Inventory-first store-and-forward sync for the native offline mesh (Briar / Bitchat style).
 *
 * When a new neighbour connects, each phone first sends a small inventory: the short IDs of
 * the opaque envelope frames it carries (meshCarry.ts) and the channels in its offline feed
 * cache with the time of their newest post (feedCache.ts). The other phone answers with only
 * the IDs it is missing, and gets just those. So nothing is sent twice, and one person who
 * was online spreads channel posts to everyone nearby, phone by phone.
 *
 * Privacy and trust:
 * - Envelopes stay sealed end to end. A relaying phone only sees the same opaque frame it
 *   already carried (ciphertext plus the recipient's mailbox tag); it can't read it.
 * - Every carried item has a hop count and stops after MAX_CARRY_HOPS phones; frames expire
 *   after 72 h (meshCarry) and IDs we already handled are remembered for 72 h.
 * - Telegram posts are public and nobody signs them at the source. A shared copy is signed by
 *   the phone that passed it on; it counts as verified only when that signer is one of the
 *   user's contacts. Otherwise it is shown as unverified.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { base64UrlToBytes, bytesToBase64Url, bytesToHex, randomBytes, utf8ToBytes } from './encoding';
import { carryFrameId, listCarriedItems, MAX_CARRY_HOPS } from './meshCarry';
import { FEED_POSTS_PER_CHANNEL, listFeedChannels, readFeedChannel, sanitizeFeedPost, saveFeedPosts, type FeedChannelRecord } from './feedCache';
import type { ConnectPost } from './connect';
import type { LocalIdentity } from './types';

export const MESH_SYNC_INV = 'mesh-sync-inv';
export const MESH_SYNC_WANT = 'mesh-sync-want';
export const MESH_SYNC_ITEM = 'mesh-sync-item';

const SEEN_KEY = 'pasargad_mesh_sync_seen_v1';
const SEEN_TTL_MS = 72 * 3600_000;
const SEEN_MAX = 800;
const MAX_INVENTORY_IDS = 200;
const MAX_INVENTORY_FEEDS = 80;
const MAX_FEED_BODY_CHARS = 96 * 1024;
const FEED_POSTS_SHARED = 30;
const SEND_GAP_MS = 80;
const INV_MIN_GAP_MS = 3_000;
const LEGACY_FALLBACK_MS = 6_000;

let seenCache: Record<string, number> | null = null;

function loadSeen(): Record<string, number> {
  if (seenCache) return seenCache;
  seenCache = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof at === 'number' && /^[a-f0-9]{16}$/.test(id)) seenCache[id] = at;
      }
    }
  } catch { /* start empty */ }
  return seenCache;
}

function persistSeen(seen: Record<string, number>) {
  const now = Date.now();
  const kept = Object.entries(seen)
    .filter(([, at]) => now - at < SEEN_TTL_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, SEEN_MAX);
  seenCache = Object.fromEntries(kept);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seenCache)); } catch { /* in-memory fallback */ }
}

/** Remember that this opaque frame was handled here (delivered to us or carried), so we don't ask for it again. */
export function markMeshFrameSeen(payload: string) {
  const seen = loadSeen();
  seen[carryFrameId(payload)] = Date.now();
  persistSeen(seen);
}

function seenRecently(id: string): boolean {
  const at = loadSeen()[id];
  return typeof at === 'number' && Date.now() - at < SEEN_TTL_MS;
}

const nonce = () => bytesToHex(randomBytes(8));

interface FeedBody {
  channelId: string;
  username: string;
  title: string;
  fetchedAt: number;
  posts: ConnectPost[];
}

function feedBody(record: FeedChannelRecord): string {
  let posts = [...record.posts].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, FEED_POSTS_SHARED);
  const build = () => JSON.stringify({
    channelId: record.channelId,
    username: record.username,
    title: record.title,
    fetchedAt: record.fetchedAt,
    posts,
  } satisfies FeedBody);
  let body = build();
  // Text matters most offline: drop media details first, then older posts, until it fits.
  if (body.length > MAX_FEED_BODY_CHARS) {
    posts = posts.map((post) => ({ ...post, media: post.media.map((media) => ({ kind: media.kind, url: media.url, poster: media.poster })) }));
    body = build();
  }
  while (body.length > MAX_FEED_BODY_CHARS && posts.length > 1) {
    posts = posts.slice(0, Math.ceil(posts.length * 0.7));
    body = build();
  }
  return body;
}

function signBody(body: string, identity: LocalIdentity | null | undefined): { signer?: string; sig?: string } {
  if (!identity?.ed25519Private || !identity.ed25519Public) return {};
  try {
    const sig = ed25519.sign(utf8ToBytes(body), base64UrlToBytes(identity.ed25519Private));
    return { signer: identity.ed25519Public, sig: bytesToBase64Url(sig) };
  } catch { return {}; }
}

function verifyBody(body: string, signer: unknown, sig: unknown): boolean {
  if (typeof signer !== 'string' || typeof sig !== 'string') return false;
  try { return ed25519.verify(base64UrlToBytes(sig), utf8ToBytes(body), base64UrlToBytes(signer)); } catch { return false; }
}

export interface MeshSyncDeps {
  /** Send one JSON frame to the connected neighbours (the caller base64-encodes it). */
  send: (json: string) => void;
  identity: () => LocalIdentity | null | undefined;
  /** Ed25519 public keys of the user's confirmed contacts. */
  trustedSigners: () => string[];
  /** Hand an opaque native envelope frame (as received) to the normal envelope path. */
  acceptEnvelope: (payload: string, hops: number) => void;
  /** A channel's offline posts were updated from the mesh; `posts` are the ones just received. */
  onFeed?: (record: FeedChannelRecord, posts: ConnectPost[]) => void;
  /** Old app versions don't speak this protocol: fall back to sending every carried frame. */
  legacyForward: () => void;
  isConnected: () => boolean;
}

export interface MeshSync {
  /** Call when a neighbour (newly) connects. */
  peerJoined: () => void;
  /** Returns true when the frame was a sync frame and was handled. */
  handle: (frame: Record<string, unknown>) => boolean;
  stop: () => void;
}

export function createMeshSync(deps: MeshSyncDeps): MeshSync {
  let stopped = false;
  let lastInvSentAt = 0;
  let lastInvReceivedAt = 0;
  let joinedAt = 0;
  let invTimer: number | null = null;
  let fallbackTimer: number | null = null;
  let sendTimer: number | null = null;
  const queue: string[] = [];

  const pump = () => {
    sendTimer = null;
    if (stopped || !queue.length) return;
    if (!deps.isConnected()) { queue.length = 0; return; }
    deps.send(queue.shift()!);
    if (queue.length) sendTimer = window.setTimeout(pump, SEND_GAP_MS);
  };
  const enqueue = (json: string) => {
    if (queue.length > 400) return;
    queue.push(json);
    if (sendTimer === null) sendTimer = window.setTimeout(pump, 0);
  };

  const sendInventory = async () => {
    invTimer = null;
    if (stopped || !deps.isConnected()) return;
    lastInvSentAt = Date.now();
    const carry = listCarriedItems().filter((item) => item.hops < MAX_CARRY_HOPS).slice(-MAX_INVENTORY_IDS).map((item) => item.id);
    const feeds = (await listFeedChannels())
      .filter((record) => record.hops < MAX_CARRY_HOPS && record.posts.length)
      .sort((a, b) => b.fetchedAt - a.fetchedAt)
      .slice(0, MAX_INVENTORY_FEEDS)
      .map((record) => [record.channelId, record.newestAt] as [string, number]);
    if (stopped) return;
    enqueue(JSON.stringify({ kind: MESH_SYNC_INV, v: 1, n: nonce(), carry, feeds }));
  };
  const scheduleInventory = () => {
    if (invTimer !== null) return;
    const wait = Math.max(0, INV_MIN_GAP_MS - (Date.now() - lastInvSentAt));
    invTimer = window.setTimeout(() => { void sendInventory(); }, wait);
  };

  const onInventory = async (frame: Record<string, unknown>) => {
    lastInvReceivedAt = Date.now();
    const theirCarry = Array.isArray(frame.carry) ? frame.carry.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id)).slice(0, MAX_INVENTORY_IDS) : [];
    const theirFeeds = Array.isArray(frame.feeds) ? frame.feeds.slice(0, MAX_INVENTORY_FEEDS) : [];
    const mine = new Set(listCarriedItems().map((item) => item.id));
    const wantCarry = theirCarry.filter((id) => !mine.has(id) && !seenRecently(id));
    const wantFeeds: string[] = [];
    for (const entry of theirFeeds) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'number') continue;
      const [channelId, newestAt] = entry as [string, number];
      if (!/^[\w-]{1,80}$/.test(channelId)) continue;
      const local = await readFeedChannel(channelId);
      if (!local || local.newestAt < newestAt) wantFeeds.push(channelId);
    }
    if (stopped) return;
    if (wantCarry.length || wantFeeds.length) {
      enqueue(JSON.stringify({ kind: MESH_SYNC_WANT, v: 1, n: nonce(), carry: wantCarry, feeds: wantFeeds }));
    }
    // They may have connected before we noticed them; make sure they get our inventory too.
    if (Date.now() - lastInvSentAt > INV_MIN_GAP_MS * 2) scheduleInventory();
  };

  const onWant = async (frame: Record<string, unknown>) => {
    const wantCarry = new Set(Array.isArray(frame.carry) ? frame.carry.filter((id): id is string => typeof id === 'string').slice(0, MAX_INVENTORY_IDS) : []);
    const wantFeeds = Array.isArray(frame.feeds) ? frame.feeds.filter((id): id is string => typeof id === 'string').slice(0, MAX_INVENTORY_FEEDS) : [];
    for (const item of listCarriedItems()) {
      if (!wantCarry.has(item.id) || item.hops >= MAX_CARRY_HOPS) continue;
      enqueue(JSON.stringify({ kind: MESH_SYNC_ITEM, v: 1, type: 'carry', id: item.id, hops: item.hops + 1, frame: item.payload }));
    }
    const identity = deps.identity();
    for (const channelId of wantFeeds) {
      const record = await readFeedChannel(channelId);
      if (stopped) return;
      if (!record || record.hops >= MAX_CARRY_HOPS || !record.posts.length) continue;
      const body = feedBody(record);
      enqueue(JSON.stringify({ kind: MESH_SYNC_ITEM, v: 1, type: 'feed', n: nonce(), hops: record.hops + 1, body, ...signBody(body, identity) }));
    }
  };

  const onItem = async (frame: Record<string, unknown>) => {
    const rawHops = frame.hops;
    const hops = typeof rawHops === 'number' && Number.isFinite(rawHops) ? Math.max(1, Math.floor(rawHops)) : 1;
    const inner = frame.frame;
    const claimedId = frame.id;
    const rawBody = frame.body;
    if (frame.type === 'carry' && typeof inner === 'string') {
      const id = carryFrameId(inner);
      if (typeof claimedId === 'string' && claimedId !== id) return; // corrupted on the way
      if (seenRecently(id)) return;
      markMeshFrameSeen(inner);
      deps.acceptEnvelope(inner, hops);
      return;
    }
    if (frame.type === 'feed' && typeof rawBody === 'string' && rawBody.length <= MAX_FEED_BODY_CHARS * 2) {
      let body: Partial<FeedBody>;
      try { body = JSON.parse(rawBody) as Partial<FeedBody>; } catch { return; }
      const channelId = typeof body.channelId === 'string' ? body.channelId : '';
      if (!/^[\w-]{1,80}$/.test(channelId) || !Array.isArray(body.posts)) return;
      const signed = verifyBody(rawBody, frame.signer, frame.sig);
      const verified = signed && deps.trustedSigners().includes(String(frame.signer));
      const posts = body.posts.slice(0, FEED_POSTS_PER_CHANNEL)
        .map((post) => sanitizeFeedPost(post, channelId))
        .filter((post): post is ConnectPost => Boolean(post));
      if (!posts.length) return;
      const fetchedAt = typeof body.fetchedAt === 'number' && Number.isFinite(body.fetchedAt) ? Math.min(body.fetchedAt, Date.now()) : Date.now();
      const record = await saveFeedPosts(
        {
          id: channelId,
          username: typeof body.username === 'string' ? body.username.slice(0, 64) : channelId.replace(/^tg_/i, ''),
          title: typeof body.title === 'string' ? body.title.slice(0, 200) : '',
        },
        posts,
        { origin: 'mesh', fetchedAt, hops, signer: signed ? String(frame.signer) : undefined, verified },
      );
      if (record && !stopped) deps.onFeed?.(record, posts);
    }
  };

  return {
    peerJoined() {
      if (stopped) return;
      joinedAt = Date.now();
      scheduleInventory();
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = null;
        // Nobody answered with an inventory: the neighbour runs an older Pasargad.
        if (!stopped && deps.isConnected() && lastInvReceivedAt < joinedAt) deps.legacyForward();
      }, LEGACY_FALLBACK_MS);
    },
    handle(frame) {
      if (stopped) return false;
      if (frame.kind === MESH_SYNC_INV) { void onInventory(frame).catch(() => {}); return true; }
      if (frame.kind === MESH_SYNC_WANT) { void onWant(frame).catch(() => {}); return true; }
      if (frame.kind === MESH_SYNC_ITEM) { void onItem(frame).catch(() => {}); return true; }
      return false;
    },
    stop() {
      stopped = true;
      queue.length = 0;
      if (invTimer !== null) window.clearTimeout(invTimer);
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      if (sendTimer !== null) window.clearTimeout(sendTimer);
    },
  };
}
