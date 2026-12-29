/**
 * Offline & Long-Range Notification System:
 *   - Web Notification API + Service Worker persistent notifications with actions
 *   - Android native bridge forwarding (IranAlertNotifier with WakeLock & channels)
 *   - Distinct Web Audio synthesized chimes (normal vs urgent long-range broadcast)
 *   - Vibration patterns for offline mesh / long-range arrivals
 *   - Persistent missed-alert queue stored locally so offline arrivals are never lost
 */
import { isNativeApp, nativeBridge } from './native';

const ICON = '/images/icon-192.png';
const SOUND = '/sounds/pasargad-ding.wav';
const SEEN_KEY = 'pasargad_notification_events_v1';
const MISSED_KEY = 'pasargad_missed_alerts_v1';
const MAX_SEEN = 800;
const MAX_MISSED = 60;

let nativeGranted: boolean | null = null;
let soundElement: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;

export type AlertPriority = 'normal' | 'high';

export interface MissedOfflineAlert {
  id: string;
  chatId: string;
  title: string;
  body: string;
  route?: string;
  priority: AlertPriority;
  timestamp: number;
  read: boolean;
}

export interface NotificationDiagnostics {
  runtime: 'android-native' | 'web-browser';
  permission: 'granted' | 'denied' | 'default' | 'unsupported';
  serviceWorkerActive: boolean;
  vibrationSupported: boolean;
  audioSupported: boolean;
  missedUnreadCount: number;
}

export function formatAlertRouteLabel(transport?: string): string {
  switch (transport) {
    case 'ble':
    case 'ble-gatt':
      return 'BLE آفلاین';
    case 'wifi-direct':
      return 'Wi-Fi Direct';
    case 'dtn':
      return 'DTN ذخیره و ارسال';
    case 'mesh':
    case 'multi-hop':
      return 'شبکه مش';
    case 'mqtt':
    case 'relay':
      return 'رله MQTT';
    case 'nostr':
      return 'رله Nostr';
    case 'worker':
      return 'ورکر';
    default:
      return transport ? 'مسیر پیام' : '';
  }
}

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

// -------------------- Persistent Missed Offline Alert Queue --------------------

export function readMissedAlerts(): MissedOfflineAlert[] {
  try {
    const raw = localStorage.getItem(MISSED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MissedOfflineAlert =>
        Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string'
    );
  } catch {
    return [];
  }
}

function writeMissedAlerts(items: MissedOfflineAlert[]) {
  try {
    localStorage.setItem(MISSED_KEY, JSON.stringify(items.slice(0, MAX_MISSED)));
  } catch { /* storage quota must never break notifications */ }
}

export function recordMissedAlert(entry: Omit<MissedOfflineAlert, 'timestamp' | 'read'> & { timestamp?: number }): MissedOfflineAlert[] {
  const existing = readMissedAlerts();
  if (existing.some((item) => item.id === entry.id)) return existing;
  const next: MissedOfflineAlert[] = [
    {
      id: entry.id,
      chatId: entry.chatId,
      title: entry.title,
      body: entry.body,
      route: entry.route,
      priority: entry.priority,
      timestamp: entry.timestamp ?? Date.now(),
      read: false,
    },
    ...existing,
  ].slice(0, MAX_MISSED);
  writeMissedAlerts(next);
  return next;
}

export function markMissedAlertRead(id: string): MissedOfflineAlert[] {
  const next = readMissedAlerts().map((item) => (item.id === id ? { ...item, read: true } : item));
  writeMissedAlerts(next);
  return next;
}

export function markAllMissedAlertsRead(): MissedOfflineAlert[] {
  const next = readMissedAlerts().map((item) => ({ ...item, read: true }));
  writeMissedAlerts(next);
  return next;
}

export function clearMissedAlerts() {
  writeMissedAlerts([]);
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
  try { return (await Notification.requestPermission()) === 'granted'; } catch { return false; }
}

export function getNotificationDiagnostics(): NotificationDiagnostics {
  const hasNotif = typeof Notification !== 'undefined';
  const perm: NotificationDiagnostics['permission'] = nativeBridge()
    ? nativeGranted === false ? 'denied' : 'granted'
    : hasNotif ? Notification.permission : 'unsupported';
  const swActive = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
  const vib = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const aud = typeof window !== 'undefined' && Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  const unread = readMissedAlerts().filter((a) => !a.read).length;
  return {
    runtime: isNativeApp() ? 'android-native' : 'web-browser',
    permission: perm,
    serviceWorkerActive: swActive,
    vibrationSupported: vib,
    audioSupported: aud,
    missedUnreadCount: unread,
  };
}

export function triggerAlertVibration(priority: AlertPriority = 'normal') {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(priority === 'high' ? [220, 90, 220, 90, 320] : [80, 40, 80]);
    }
  } catch { /* ignored */ }
}

/** Synthesizes a chime via Web Audio API (dual-tone normal or triple-tone urgent long-range). */
function playSynthChime(priority: AlertPriority = 'normal') {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;

    const notes = priority === 'high' ? [587.33, 880, 1046.5] : [660, 880];
    notes.forEach((freq, idx) => {
      if (!audioCtx) return;
      const start = now + idx * (priority === 'high' ? 0.14 : 0.09);
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = priority === 'high' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(priority === 'high' ? 0.14 : 0.09, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch { /* audio unavailable */ }
}

/** Short chime used while the app is open (falls back to Web Audio API chime). */
export function playMessageSound(priority: AlertPriority = 'normal') {
  triggerAlertVibration(priority);
  if (priority === 'high') {
    playSynthChime('high');
    return;
  }
  try {
    soundElement = soundElement || new Audio(SOUND);
    soundElement.currentTime = 0;
    const p = soundElement.play();
    if (p) {
      p.catch(() => playSynthChime('normal'));
    }
  } catch {
    playSynthChime('normal');
  }
}

export async function showSystemNotification(
  title: string,
  body: string,
  options: {
    tag?: string;
    chatId?: string;
    onClickChat?: string;
    eventId?: string;
    route?: string;
    priority?: AlertPriority;
  } = {}
) {
  const priority: AlertPriority = options.priority || 'normal';
  const bridge = nativeBridge();
  if (bridge) {
    // WebView Notification.permission can be unavailable or unrelated to Android's
    // POST_NOTIFICATIONS permission. Query the native permission when not cached.
    const granted = (await bridge.checkNotificationPermission().catch(() => ({ granted: false }))).granted;
    nativeGranted = granted;
    if (!granted) return false;
    if (options.eventId && !claimNotificationEvent(options.eventId)) return false;
    const result = await bridge.showNotification({
        title,
        body,
        chatId: options.onClickChat || options.chatId || options.tag,
      })
      .catch(() => ({ shown: false }));
    return result.shown;
  }
  if (!notificationsAllowed()) return false;
  if (options.eventId && !claimNotificationEvent(options.eventId)) return false;

  const routeLabel = formatAlertRouteLabel(options.route);
  const finalBody = routeLabel ? `${body}\nمسیر دریافت: ${routeLabel}` : body;

  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(title, {
        body: finalBody,
        icon: ICON,
        badge: ICON,
        tag: options.tag || (priority === 'high' ? 'iran-long-range' : 'iran-msg'),
        dir: 'rtl',
        lang: 'fa',
        requireInteraction: priority === 'high',
        renotify: true,
        data: { chatId: options.onClickChat || options.chatId, route: options.route, priority },
        vibrate: priority === 'high' ? [220, 90, 220, 90, 320] : [80, 40, 80],
        actions: [
          { action: 'open', title: 'مشاهده پیام' },
          { action: 'dismiss', title: 'بستن' },
        ],
      } as NotificationOptions);
      return true;
    }
    const notification = new Notification(title, {
      body: finalBody,
      icon: ICON,
      dir: 'rtl',
      lang: 'fa',
      tag: options.tag,
      requireInteraction: priority === 'high',
    } as NotificationOptions);
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}

/** Dispatches a long-range / test alert across banner callback, sound, vibration, queue, and OS notification. */
export async function dispatchLongRangeAlert(params: {
  id: string;
  chatId: string;
  title: string;
  body: string;
  route?: string;
  priority: AlertPriority;
  trySystem?: boolean;
}) {
  recordMissedAlert({
    id: params.id,
    chatId: params.chatId,
    title: params.title,
    body: params.body,
    route: params.route,
    priority: params.priority,
  });
  playMessageSound(params.priority);
  let systemShown = false;
  if (params.trySystem !== false) {
    systemShown = await showSystemNotification(params.title, params.body, {
      tag: params.chatId || params.id,
      onClickChat: params.chatId,
      route: params.route,
      priority: params.priority,
      eventId: `dispatch:${params.id}`,
    });
  }
  return { systemShown };
}

export async function setAppBadge(count: number) {
  try {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (count > 0) await nav.setAppBadge?.(count);
    else await nav.clearAppBadge?.();
  } catch { /* unsupported */ }
}
