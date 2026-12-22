/** Runs the app like the APK: Capacitor's real native-bridge.js plus a fake PasargadNative plugin. */
import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BRIDGE = readFileSync('node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js', 'utf8');
export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const METHODS = ['getInfo', 'checkNotificationPermission', 'requestNotificationPermission', 'showNotification', 'clearNotifications',
  'startKeepAlive', 'stopKeepAlive', 'requestBatteryExemption', 'moveToBackground', 'request', 'saveFile', 'downloadFile', 'openFile'];

export async function androidPage(page, context, { versionCode = 60, latestRelease = 60 } = {}) {
  await context.routeWebSocket(/^wss:/, (route) => route.close());
  await context.addInitScript(({ methods, png, versionCode, latestRelease }) => {
    const calls = [];
    const listeners = {};
    const state = { telegramUpdates: [], rubikaUpdates: [], tooBig: false };
    window.__opened = [];
    window.open = (url) => { window.__opened.push(String(url)); return null; };
    window.__calls = calls;
    window.__state = state;
    const reply = (callbackId, data) => setTimeout(() => window.Capacitor.fromNative({ callbackId, pluginId: 'PasargadNative', methodName: '', success: true, data, save: false }), 5);
    window.__emit = (eventName, data = {}) => window.Capacitor.fromNative({ callbackId: listeners[eventName], success: true, data, save: true });

    const json = (body, status = 200) => ({ status, headers: { 'content-type': 'application/json' }, data: JSON.stringify(body) });
    const binary = () => ({ status: 200, headers: { 'content-type': 'image/png' }, data: png });
    const channelPage = '<meta property="og:title" content="کانال آزمایشی">'
      + '<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="testchan/7"><div class="tgme_widget_message_text js-message_text" dir="auto">سلام از مسیر بدون فیلتر</div><time datetime="2026-12-01T10:00:00+00:00"></time></div></div>'
      + '<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="testchan/8"><a class="tgme_widget_message_document_wrap" href="https://t.me/testchan/8"><div class="tgme_widget_message_document"><div class="tgme_widget_message_document_title accent_color" dir="auto">report.apk</div><div class="tgme_widget_message_document_extra" dir="auto">14.5 MB</div></div></a><time datetime="2026-12-01T10:01:00+00:00"></time></div></div>'
      + '<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="testchan/9"><a class="tgme_widget_message_video_player" href="https://t.me/testchan/9"><i class="tgme_widget_message_video_thumb" style="background-image:url(\'https://cdn4.telesco.pe/file/thumb.jpg\')"></i><time class="message_video_duration js-message_video_duration">05:00</time></a><time datetime="2026-12-01T10:02:00+00:00"></time></div></div>';

    function http(o) {
      const url = o.url;
      if (url.includes('api.github.com')) return json({ tag_name: `pasargad-${latestRelease}`, name: 'r', assets: [{ name: 'pasargad-release.apk', browser_download_url: 'https://example.com/a.apk' }] });
      if (url.startsWith('https://api.telegram.org/bot')) {
        if (url.endsWith('/getUpdates')) { const result = state.telegramUpdates.splice(0); return json({ ok: true, result }); }
        if (url.endsWith('/getFile')) return state.tooBig ? json({ ok: false, error_code: 400, description: 'Bad Request: file is too big' }, 400) : json({ ok: true, result: { file_path: 'documents/report.png' } });
        return json({ ok: true, result: { message_id: 1 } });
      }
      if (url.startsWith('https://api.telegram.org/file/')) return binary();
      if (url.startsWith('https://botapi.rubika.ir/v3/')) {
        if (url.endsWith('/getUpdates')) { const updates = state.rubikaUpdates.splice(0); return json({ status: 'OK', data: { updates, next_offset_id: 'n1' } }); }
        if (url.endsWith('/getFile')) return json({ status: 'OK', data: { download_url: 'https://messenger.example.iranlms.ir/dl/1' } });
        if (url.endsWith('/requestSendFile')) return json({ status: 'OK', data: { upload_url: 'https://upload.example.iranlms.ir/up' } });
        return json({ status: 'OK', data: { message_id: '5' } });
      }
      if (url.startsWith('https://messenger.example.iranlms.ir/')) return binary();
      if (url.startsWith('https://upload.example.iranlms.ir/')) return json({ status: 'OK', data: { file_id: 'FILE-77' } });
      if (url.includes('openrouter.ai/api/v1/models')) return json({ data: [{ id: 'meta-llama/test:free', name: 'Test Free' }] });
      if (url.includes('openrouter.ai/api/v1/chat')) return json({ model: 'x:free', choices: [{ message: { content: 'پاسخ هوش مصنوعی آزمایشی' } }] });
      if (url.startsWith('https://www.google.com/s/testchan') && o.headers?.Host === 't-me.translate.goog') return { status: 200, headers: {}, data: channelPage };
      return { status: 404, headers: {}, data: '' };
    }

    window.androidBridge = {
      postMessage(raw) {
        const { callbackId, methodName, options } = JSON.parse(raw);
        calls.push({ method: methodName, options });
        if (methodName === 'addListener') { listeners[options.eventName] = callbackId; return; }
        if (methodName === 'removeListener') return;
        const responses = {
          getInfo: { versionCode, versionName: `1.0.${versionCode}`, packageName: 'ir.pasargad.messenger', sdk: 34 },
          requestNotificationPermission: { granted: true },
          checkNotificationPermission: { granted: true },
          showNotification: { shown: true },
          startKeepAlive: { running: true },
          requestBatteryExemption: { ignoring: false },
          saveFile: { path: 'Download/Pasargad/x', uri: 'content://saved/1', mimeType: 'text/plain' },
        };
        if (methodName === 'downloadFile') {
          setTimeout(() => window.__emit('downloadProgress', { id: options.id, percent: 50 }), 5);
          setTimeout(() => reply(callbackId, { path: `Download/Pasargad/${options.fileName}`, uri: 'content://dl/1', mimeType: 'application/octet-stream' }), 60);
          return;
        }
        reply(callbackId, methodName === 'request' ? http(options) : responses[methodName] || {});
      },
    };
    window.Capacitor = { PluginHeaders: [{ name: 'PasargadNative', methods: [...methods.map((name) => ({ name, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }] }] };
  }, { methods: METHODS, png: PNG, versionCode, latestRelease });
  await context.addInitScript(BRIDGE);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/');
}

export async function onboard(page) {
  await page.getByLabel('نام نمایشی').fill('آیدین');
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
  await expect(page.locator('aside').getByText('دستیار هوشمند').first()).toBeVisible();
}

export const calls = (page, method) => page.evaluate((m) => window.__calls.filter((c) => c.method === m), method);
export const httpCalls = (page, part) => page.evaluate((p) => window.__calls.filter((c) => c.method === 'request' && c.options.url.includes(p)).map((c) => c.options), part);
export const back = (page) => page.evaluate(() => window.__emit('backButton'));

export async function openSettingsTab(page, tab) {
  await page.getByRole('button', { name: 'تنظیمات', exact: true }).last().click();
  await page.getByRole('button', { name: tab, exact: true }).click();
}
