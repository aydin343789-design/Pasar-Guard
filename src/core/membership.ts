/**
 * Telegram-style "عضویت" (join / subscribe) for Pasargad's own channels and groups.
 *
 * The Cloudflare worker keeps a content-blind, deduplicated counter:
 *  - the chat is identified only by `membershipTarget()` (a hash of kind + id),
 *  - each member is one Ed25519 key, proven by a signature over the op,
 *  - the worker stores a per-chat hash of the key, never names or raw ids.
 *
 * Offline: ops are queued in localStorage (latest op per chat wins) and flushed
 * once the worker is reachable. The last known count stays on the chat itself
 * (`estimatedSubscribers` for channels, `memberCount` for groups).
 *
 * Telegram mirrors (connectChannelId), bots and the AI chat are never counted here.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64UrlToBytes, bytesToBase64Url, toFaDigits, utf8ToBytes } from './encoding';
import { normalizeCloudUrl } from './cloud';
import { smartFetch } from './native';
import type { Chat, LocalIdentity } from './types';

export const MEMBERSHIP_LABEL = 'pasargad-membership-v1:';
const QUEUE_KEY = 'pasargad-membership-queue-v1';
const MAX_TARGETS = 50;

export type MembershipOp = 'subscribe' | 'unsubscribe';

interface QueuedOp {
  target: string;
  op: MembershipOp;
  at: number;
}

type CountableChat = Pick<Chat, 'id' | 'kind' | 'channelId' | 'connectChannelId' | 'botPlatform' | 'aiAssistant' | 'helpAgent'>;

/** Own Pasargad channel or group (not a Telegram mirror, bot or AI chat). */
export function isMembershipChat(chat: CountableChat | null | undefined): boolean {
  if (!chat || chat.connectChannelId || chat.botPlatform || chat.aiAssistant || chat.helpAgent) return false;
  if (chat.kind === 'group') return Boolean(chat.id);
  return chat.kind === 'channel' && Boolean(chat.channelId);
}

/** Opaque 32-char id the worker counts under; the raw chat id never leaves the device. */
export function membershipTarget(chat: CountableChat): string {
  const id = chat.kind === 'channel' ? chat.channelId || chat.id : chat.id;
  return bytesToBase64Url(sha256(utf8ToBytes(`pasargad-members-v1:${chat.kind}:${id}`))).slice(0, 32);
}

/** `joined` is only ever false for a preview opened from a link; older chats are members. */
export function isJoined(chat: Pick<Chat, 'joined'> | null | undefined): boolean {
  return Boolean(chat) && chat!.joined !== false;
}

/** Best known member/subscriber count for display. */
export function memberCountOf(chat: Pick<Chat, 'kind' | 'members' | 'memberCount' | 'estimatedSubscribers'>): number {
  if (chat.kind === 'group') return Math.max(1, chat.memberCount ?? chat.members?.length ?? 1);
  return Math.max(1, chat.estimatedSubscribers || 1);
}

/** «۱۲۳ مشترک» for channels, «۱۲ عضو» for groups. */
export function memberCountLabel(chat: Pick<Chat, 'kind' | 'members' | 'memberCount' | 'estimatedSubscribers'>): string {
  const n = toFaDigits(memberCountOf(chat).toLocaleString('en-US'));
  return chat.kind === 'group' ? `${n} عضو` : `${n} مشترک`;
}

/** Chat patch that stores a fresh count from the worker. */
export function withCount(chat: Chat, count: number, at = Date.now()): Chat {
  const value = Math.max(1, Math.floor(count));
  return chat.kind === 'group'
    ? { ...chat, memberCount: value, memberCountAt: at }
    : { ...chat, estimatedSubscribers: value, memberCountAt: at };
}

// --- offline queue ---------------------------------------------------------

function readQueue(): QueuedOp[] {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(raw)
      ? raw.filter((item) => item && typeof item.target === 'string' && (item.op === 'subscribe' || item.op === 'unsubscribe'))
      : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedOp[]) {
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-500)));
    else localStorage.removeItem(QUEUE_KEY);
  } catch { /* storage full or unavailable: the op is retried from chat state */ }
}

/** Queue a join/leave; a later op for the same chat replaces an earlier one. */
export function queueMembership(target: string, op: MembershipOp) {
  const queue = readQueue().filter((item) => item.target !== target);
  queue.push({ target, op, at: Date.now() });
  writeQueue(queue);
}

export function pendingMembership(target: string): MembershipOp | undefined {
  return readQueue().find((item) => item.target === target)?.op;
}

function sign(identity: LocalIdentity, op: MembershipOp, targets: string[]) {
  const ts = Date.now();
  const sig = bytesToBase64Url(
    ed25519.sign(
      utf8ToBytes(`${MEMBERSHIP_LABEL}${JSON.stringify([op, targets, ts])}`),
      base64UrlToBytes(identity.ed25519Private),
    ),
  );
  return { pub: identity.ed25519Public, ts, sig, targets };
}

async function post(url: string, op: MembershipOp, body: unknown): Promise<Record<string, number> | null> {
  try {
    const res = await smartFetch(`${url}/api/v1/channel/${op}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      timeoutMs: 10_000,
    });
    if (!res.ok) return null;
    const data = await res.json() as { ok?: boolean; counts?: Record<string, number> };
    return data?.ok && data.counts ? data.counts : null;
  } catch {
    return null;
  }
}

/**
 * Send every queued op. Returns fresh counts for the targets that went through
 * and the targets that are now confirmed subscribed. Failed ops stay queued.
 */
type FlushResult = { counts: Record<string, number>; subscribed: string[]; unsubscribed: string[] };
let flushing: Promise<FlushResult> | null = null;

export function flushMembershipQueue(rawUrl: string, identity: LocalIdentity): Promise<FlushResult> {
  flushing ||= flushOnce(rawUrl, identity).finally(() => { flushing = null; });
  return flushing;
}

async function flushOnce(rawUrl: string, identity: LocalIdentity): Promise<FlushResult> {
  const url = normalizeCloudUrl(rawUrl);
  const result: FlushResult = { counts: {}, subscribed: [], unsubscribed: [] };
  const queue = readQueue();
  if (!url || !queue.length) return result;
  for (const op of ['subscribe', 'unsubscribe'] as const) {
    const targets = queue.filter((item) => item.op === op).map((item) => item.target);
    for (let i = 0; i < targets.length; i += MAX_TARGETS) {
      const batch = targets.slice(i, i + MAX_TARGETS);
      const counts = await post(url, op, sign(identity, op, batch));
      if (!counts) continue;
      Object.assign(result.counts, counts);
      (op === 'subscribe' ? result.subscribed : result.unsubscribed).push(...batch);
      // Drop only the ops that were sent; a newer op queued meanwhile stays.
      const sent = new Map(queue.filter((item) => item.op === op && batch.includes(item.target)).map((item) => [item.target, item.at]));
      writeQueue(readQueue().filter((item) => !(item.op === op && sent.get(item.target) === item.at)));
    }
  }
  return result;
}

/** Batch-read counts (up to 50 per request). Returns only the targets that were read. */
export async function fetchMembershipCounts(rawUrl: string, targets: string[]): Promise<Record<string, number>> {
  const url = normalizeCloudUrl(rawUrl);
  const unique = [...new Set(targets)];
  const out: Record<string, number> = {};
  if (!url || !unique.length) return out;
  for (let i = 0; i < unique.length; i += MAX_TARGETS) {
    const batch = unique.slice(i, i + MAX_TARGETS);
    try {
      const res = await smartFetch(`${url}/api/v1/channel/count?ids=${batch.join(',')}`, {
        method: 'GET',
        credentials: 'omit',
        timeoutMs: 8000,
      });
      if (!res.ok) continue;
      const data = await res.json() as { ok?: boolean; counts?: Record<string, number> };
      if (data?.ok && data.counts) Object.assign(out, data.counts);
    } catch { /* keep the last known count */ }
  }
  return out;
}
