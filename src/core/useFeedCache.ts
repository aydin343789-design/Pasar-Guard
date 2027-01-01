import { useEffect, useState } from 'react';
import { cachedFeedImageUrl, onFeedCacheChange, readFeedChannel, type FeedChannelRecord } from './feedCache';

/** Local copy of a channel photo from the offline feed cache, or null while there is none. */
export function useFeedImage(...urls: Array<string | undefined>): string | null {
  const key = urls.filter(Boolean).join('\n');
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    const candidates = key ? key.split('\n') : [];
    if (!candidates.length) return;
    const look = async () => {
      for (const url of candidates) {
        const hit = await cachedFeedImageUrl(url);
        if (cancelled) return;
        if (hit) { setSrc(hit); return; }
      }
    };
    void look();
    // A photo may be cached a moment later by the background prefetch.
    const stop = onFeedCacheChange(() => { if (!cancelled) void look(); });
    return () => { cancelled = true; stop(); };
  }, [key]);
  return src;
}

/** The offline cache record of one imported channel, kept fresh as the cache changes. */
export function useFeedChannelRecord(channelId?: string): FeedChannelRecord | undefined {
  const [record, setRecord] = useState<FeedChannelRecord | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    setRecord(undefined);
    if (!channelId) return;
    const load = () => { void readFeedChannel(channelId).then((value) => { if (!cancelled) setRecord(value); }); };
    load();
    const stop = onFeedCacheChange((changed) => { if (!changed || changed === channelId) load(); });
    return () => { cancelled = true; stop(); };
  }, [channelId]);
  return record;
}
