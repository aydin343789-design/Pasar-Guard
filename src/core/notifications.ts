/** System (OS-level) notifications for messages/activity while the app runs. */

const ICON = `${import.meta.env.BASE_URL}images/icon-192.png`;

export function notificationsAllowed() {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try { return await Notification.requestPermission() === 'granted'; } catch { return false; }
}

export async function showSystemNotification(title: string, body: string, options: { tag?: string; chatId?: string; onClickChat?: string } = {}) {
  if (!notificationsAllowed()) return false;
  try {
    if ('serviceWorker' in navigator) {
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
