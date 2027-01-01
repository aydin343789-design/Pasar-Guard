/**
 * Quiet background prefetch of the user's Telegram channels into the offline feed cache.
 *
 * Runs only while an internet route works (the caller decides), at most once every
 * PREFETCH_INTERVAL_MS, one channel at a time through the existing Connect path (the same
 * Worker / device mirror that the channel view already uses). Text is stored first for every
 * channel, then a few photos per channel are fetched and shrunk, until the cache budget fills.
 */
import { connectRefreshChannel, type ConnectChannel, type ConnectPost } from './connect';
import { cacheFeedImage, FEED_CACHE_LIMIT, feedCacheUsage, saveFeedPosts } from './feedCache';
import type { LocalIdentity } from './types';

export const PREFETCH_INTERVAL_MS = 15 * 60_000;
const PHOTOS_PER_CHANNEL = 12;
const LAST_RUN_KEY = 'pasargad_feed_prefetch_at_v1';

let running = false;

function lastRun(): number {
  try { return Number(localStorage.getItem(LAST_RUN_KEY) || 0) || 0; } catch { return 0; }
}

function markRun(at: number) {
  try { localStorage.setItem(LAST_RUN_KEY, String(at)); } catch { /* storage full: run again next time */ }
}

export function feedPrefetchDue(now = Date.now()): boolean {
  return !running && now - lastRun() >= PREFETCH_INTERVAL_MS;
}

function photoUrls(post: ConnectPost): string[] {
  return (post.media || []).flatMap((media) => {
    if (media.kind !== 'photo' && media.kind !== 'sticker') return [];
    if (media.poster || (media.mime && !media.mime.startsWith('image/'))) return [];
    const url = [media.url, media.fallbackUrl].find((value) => value && /^https:\/\//i.test(value));
    return url ? [url] : [];
  });
}

export interface FeedPrefetchOptions {
  url: string;
  identity: LocalIdentity;
  channels: ConnectChannel[];
  /** Called after each channel's fresh posts are stored, so the open chat list can update quietly. */
  onChannel?: (channel: ConnectChannel, posts: ConnectPost[]) => void;
  signal?: { cancelled: boolean };
  /** Ignore the interval (e.g. the user pulled to refresh). */
  force?: boolean;
}

/** Returns how many channels were refreshed (0 when skipped). */
export async function prefetchConnectFeeds(options: FeedPrefetchOptions): Promise<number> {
  const { url, identity, channels, onChannel, signal, force = false } = options;
  if (!url || !channels.length || running) return 0;
  if (!force && !feedPrefetchDue()) return 0;
  running = true;
  const startedAt = Date.now();
  let refreshed = 0;
  const fresh: Array<{ channel: ConnectChannel; posts: ConnectPost[] }> = [];
  try {
    // 1) Text first, for every channel.
    for (const channel of channels) {
      if (signal?.cancelled) break;
      try {
        const result = await connectRefreshChannel(url, identity, channel.id);
        if (signal?.cancelled) break;
        const title = result.title && result.title !== `@${channel.username}` ? result.title : channel.title;
        const next: ConnectChannel = { ...channel, title, subscribers: result.subscribers ?? channel.subscribers, route: result.route ?? channel.route };
        await saveFeedPosts(next, result.posts, { origin: 'network', fetchedAt: Date.now(), hops: 0 });
        fresh.push({ channel: next, posts: result.posts });
        refreshed += 1;
        onChannel?.(next, result.posts);
      } catch {
        // One blocked channel must not stop the rest.
      }
    }
    if (refreshed) markRun(startedAt);
    // 2) Then a few small photos per channel, newest first, while the budget allows.
    for (const { posts } of fresh) {
      if (signal?.cancelled) break;
      const urls = [...posts].sort((a, b) => b.publishedAt - a.publishedAt).flatMap(photoUrls).slice(0, PHOTOS_PER_CHANNEL);
      for (const imageUrl of urls) {
        if (signal?.cancelled) break;
        const usage = await feedCacheUsage();
        if (usage.bytes > FEED_CACHE_LIMIT * 0.9) return refreshed;
        await cacheFeedImage(imageUrl, signal);
      }
    }
  } finally {
    running = false;
  }
  return refreshed;
}
