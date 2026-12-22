/**
 * localStorage is only ~5 MB on Android WebView. The encrypted vault must always
 * fit, so re-creatable caches are kept small and dropped first when space is low.
 */
const DISPOSABLE_KEYS = [
  'pasargad_connect_snapshot_v1',
  'gereh_blind_relay_pool_v1',
  'pasargad_notification_events_v1',
];
const DISPOSABLE_PREFIXES = ['pasargad_cyrus_feed', 'gereh_cyrus_feed'];
const THUMB_SIZE = 112;

export function freeDisposableStorage(extraKeys: string[] = []) {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) || '');
    for (const key of keys) {
      if (DISPOSABLE_KEYS.includes(key) || extraKeys.includes(key) || DISPOSABLE_PREFIXES.some((p) => key.startsWith(p))) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* storage unavailable */ }
}

/** Keeps the newest entries of a cache whose serialized size stays under the budget. */
export function capBySize<T>(items: T[], maxChars: number, size: (item: T) => number = (item) => JSON.stringify(item).length): T[] {
  let total = 0;
  const kept: T[] = [];
  for (const item of items) {
    total += size(item);
    if (total > maxChars) break;
    kept.push(item);
  }
  return kept;
}

/** Profile pictures are stored as tiny thumbnails instead of full-size images. */
export async function shrinkImageDataUrl(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined' || !dataUrl.startsWith('data:image/')) return dataUrl;
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, THUMB_SIZE / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const small = canvas.toDataURL('image/jpeg', 0.8);
  return small.length < dataUrl.length ? small : dataUrl;
}
