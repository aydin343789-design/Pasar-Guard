/** System notifications and message sounds (native channel in the APK, Web Notification in browsers). */
import { LocalNotifications } from '@capacitor/local-notifications';
import { isNativeApp, nativeBridge } from './native';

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
  if (isNativeApp()) return nativeGranted !== false;
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function requestNotificationPermission() {
  const bridge = nativeBridge();
  if (bridge) {
    const result = await bridge.requestNotificationPermission().catch(() => ({ granted: false }));
    nativeGranted = result.granted;
    return result.granted;
  }
  if (isNativeApp()) {
    try {
      let permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions();
      nativeGranted = permission.display === 'granted';
      if (nativeGranted) {
        await LocalNotifications.createChannel({ id: 'pasargad_messages', name: 'پیام‌های پاسارگاد', description: 'اعلان پیام‌های جدید', importance: 4, visibility: 1, sound: 'pasargad-ding.wav', vibration: true }).catch(() => {});
      }
      return nativeGranted;
    } catch { nativeGranted = false; return false; }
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

function notificationNumericId(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0) % 2147483000 + 1;
}

export async function showSystemNotification(title: string, body: string, options: { tag?: string; chatId?: string; onClickChat?: string; eventId?: string } = {}) {
  if (!notificationsAllowed()) return false;
  if (options.eventId && !claimNotificationEvent(options.eventId)) return false;
  const bridge = nativeBridge();
  if (bridge) {
    const result = await bridge.showNotification({ title, body, chatId: options.onClickChat || options.chatId || options.tag }).catch(() => ({ shown: false }));
    return result.shown;
  }
  if (isNativeApp()) {
    try {
      if (nativeGranted !== true) {
        const permission = await LocalNotifications.checkPermissions();
        if (permission.display !== 'granted') return false;
        nativeGranted = true;
      }
      const eventId = options.eventId || options.tag || `${title}:${body}`;
      await LocalNotifications.schedule({ notifications: [{
        id: notificationNumericId(eventId),
        title,
        body,
        channelId: 'pasargad_messages',
        schedule: { at: new Date(Date.now() + 100), allowWhileIdle: true },
        extra: { chatId: options.onClickChat || options.chatId || '' },
      }] });
      return true;
    } catch { return false; }
  }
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
