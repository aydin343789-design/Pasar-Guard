/** System notifications and message sounds (native channel in the APK, Web Notification in browsers). */
import { nativeBridge } from './native';

const ICON = '/images/icon-192.png';
const SOUND = '/sounds/pasargad-ding.wav';
const SEEN_KEY = 'pasargad_notification_events_v1';
const MAX_SEEN = 800;
let nativeGranted: boolean | null = null;
let soundElement: HTMLAudioElement | null = null;

/** Atomically claims an event id on this device. Returns false for repeats. */
export function claimNotificationEvent(eventId: string) {
  if (!eventId.trim()) return true;
  try {
    const current = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') as unknown;
    const seen = Array.isArray(current) ? current.filter((value): value is string => typeof value === 'string') : [];
    if (seen.includes(eventId)) return false;
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, eventId].slice(-MAX_SEEN)));
  } catch { /* notification dedup must never block the app */ }
  return true;
}

export function notificationsAllowed() {
  // Android uses the native notification permission, not the WebView Notification API.
  if (nativeBridge()) return nativeGranted === true;
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function requestNotificationPermission() {
  const bridge = nativeBridge();
  if (bridge) {
    const result = await bridge.requestNotificationPermission().catch(() => ({ granted: false }));
    nativeGranted = result.granted;
    return result.granted;
  }
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try { return await Notification.requestPermission() === 'granted'; } catch { return false; }
}

/** Short chime used while the app is open (the system notification has its own sound). */
export function playMessageSound() {
  try {
    soundElement = soundElement || new Audio(SOUND);
    soundElement.currentTime = 0;
    void soundElement.play().catch(() => {});
  } catch { /* audio unavailable */ }
}

export async function showSystemNotification(title: string, body: string, options: { tag?: string; chatId?: string; onClickChat?: string; eventId?: string } = {}) {
  const bridge = nativeBridge();
  if (bridge) {
    // WebView Notification.permission can be unavailable or unrelated to Android's
    // POST_NOTIFICATIONS permission. Query the native permission when not cached.
    const granted = nativeGranted ?? (await bridge.checkNotificationPermission().catch(() => ({ granted: false }))).granted;
    nativeGranted = granted;
    if (!granted) return false;
    if (options.eventId && !claimNotificationEvent(options.eventId)) return false;
    const result = await bridge.showNotification({ title, body, chatId: options.onClickChat || options.chatId || options.tag }).catch(() => ({ shown: false }));
    return result.shown;
  }
  if (!notificationsAllowed()) return false;
  if (options.eventId && !claimNotificationEvent(options.eventId)) return false;
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(title, {
        body,
        icon: ICON,
        badge: ICON,
        tag: options.tag,
        dir: 'rtl',
        lang: 'fa',
        data: { chatId: options.onClickChat },
        vibrate: [80, 40, 80],
      } as NotificationOptions);
      return true;
    }
    const notification = new Notification(title, { body, icon: ICON, dir: 'rtl', lang: 'fa' } as NotificationOptions);
    notification.onclick = () => { window.focus(); notification.close(); };
    return true;
  } catch {
    return false;
  }
}

export async function setAppBadge(count: number) {
  try {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (count > 0) await nav.setAppBadge?.(count);
    else await nav.clearAppBadge?.();
  } catch { /* unsupported */ }
}
