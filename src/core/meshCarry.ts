/**
 * Store-and-forward carry queue for the native offline mesh.
 *
 * When a nearby phone hands us an encrypted envelope addressed to someone else, we keep the
 * opaque frame for a while and pass it on to every new neighbour we meet. That is what lets a
 * message hop A -> B -> C even when A and C are never in radio range at the same time.
 *
 * Privacy: only the already-encrypted native frame is kept (ciphertext plus the recipient's
 * mailbox tag that is already on the wire). No sender, contact, message ID or peer metadata.
 * The queue is bounded in count, bytes and age.
 *
 * Each frame also keeps a short content ID (for the inventory-first mesh sync in meshSync.ts)
 * and how many phones it has already crossed, so it stops spreading after MAX_CARRY_HOPS.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from './encoding';

const STORAGE_KEY = 'pasargad_mesh_carry_v1';
const MAX_ITEMS = 150;
const MAX_TOTAL_CHARS = 1_500_000;
const MAX_AGE_MS = 72 * 3600_000;
/** A carried frame is not handed on again once it has crossed this many phones. */
export const MAX_CARRY_HOPS = 8;

interface CarryItem {
  /** Base64 native frame exactly as received, so receivers can dedupe it by digest. */
  payload: string;
  /** Frame timestamp from the sender (`at`), used for expiry. */
  at: number;
  storedAt: number;
  /** Phones this frame crossed before reaching us. Older entries have none (treated as 1). */
  hops?: number;
}

export interface CarriedFrame {
  /** Short content ID of the opaque frame (first 16 hex chars of its SHA-256). */
  id: string;
  payload: string;
  hops: number;
}

const idCache = new Map<string, string>();

/** Stable short ID of an opaque frame; same bytes -> same ID on every phone. */
export function carryFrameId(payload: string): string {
  const hit = idCache.get(payload);
  if (hit) return hit;
  const id = bytesToHex(sha256(utf8ToBytes(payload))).slice(0, 16);
  if (idCache.size > 600) idCache.clear();
  idCache.set(payload, id);
  return id;
}

let cache: CarryItem[] | null = null;

function storageAvailable() {
  try { return typeof localStorage !== 'undefined' && !!localStorage; } catch { return false; }
}

function load(): CarryItem[] {
  if (cache) return cache;
  cache = [];
  if (!storageAvailable()) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) {
      cache = parsed.filter((item): item is CarryItem => !!item && typeof item === 'object'
        && typeof (item as CarryItem).payload === 'string'
        && Number.isFinite((item as CarryItem).at)
        && Number.isFinite((item as CarryItem).storedAt));
    }
  } catch { cache = []; }
  return cache;
}

function persist(items: CarryItem[]) {
  cache = items;
  if (!storageAvailable()) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch { /* in-memory fallback */ }
}

function prune(items: CarryItem[], now: number): CarryItem[] {
  const fresh = items.filter((item) => now - Math.min(item.at, item.storedAt) < MAX_AGE_MS);
  let total = fresh.reduce((sum, item) => sum + item.payload.length, 0);
  while (fresh.length > MAX_ITEMS || (total > MAX_TOTAL_CHARS && fresh.length > 0)) {
    const dropped = fresh.shift();
    total -= dropped?.payload.length || 0;
  }
  return fresh;
}

/** Keep a frame meant for someone else. Returns false if it was already carried, is too old or went too far. */
export function carryFrame(payload: string, at: number, now = Date.now(), hops = 1): boolean {
  if (!payload || payload.length > MAX_TOTAL_CHARS / 4) return false;
  if (!Number.isFinite(hops) || hops >= MAX_CARRY_HOPS) return false;
  const frameAt = Number.isFinite(at) ? at : now;
  if (now - frameAt >= MAX_AGE_MS) return false;
  const items = load();
  if (items.some((item) => item.payload === payload)) return false;
  persist(prune([...items, { payload, at: frameAt, storedAt: now, hops: Math.max(0, Math.floor(hops)) }], now));
  return true;
}

/** Frames to hand to a newly met neighbour, oldest first. */
export function listCarriedFrames(now = Date.now()): string[] {
  const items = prune(load(), now);
  if (items.length !== load().length) persist(items);
  return items.map((item) => item.payload);
}

/** Carried frames with their IDs and hop counts, oldest first. */
export function listCarriedItems(now = Date.now()): CarriedFrame[] {
  const items = prune(load(), now);
  if (items.length !== load().length) persist(items);
  return items.map((item) => ({ id: carryFrameId(item.payload), payload: item.payload, hops: Number.isFinite(item.hops) ? Number(item.hops) : 1 }));
}

export function carriedFrameCount(now = Date.now()): number {
  return listCarriedFrames(now).length;
}

/** Drop everything (e.g. on account wipe). */
export function clearCarriedFrames() {
  persist([]);
}
