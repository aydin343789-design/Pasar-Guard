import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const [manifest, plugin, service, packageJson, app, notifications] = await Promise.all([
  readFile(new URL('plugins/pasargad-native/android/src/main/AndroidManifest.xml', root), 'utf8'),
  readFile(new URL('plugins/pasargad-native/android/src/main/java/ir/pasargad/nativebridge/PasargadNativePlugin.java', root), 'utf8'),
  readFile(new URL('plugins/pasargad-native/android/src/main/java/ir/pasargad/nativebridge/PasargadKeepAliveService.java', root), 'utf8'),
  readFile(new URL('package.json', root), 'utf8'),
  readFile(new URL('src/App.tsx', root), 'utf8'),
  readFile(new URL('src/core/notifications.ts', root), 'utf8'),
]);

test('Android native notification plugin is installed and registered', () => {
  assert.equal(JSON.parse(packageJson).dependencies['pasargad-native'], 'file:plugins/pasargad-native');
  assert.match(plugin, /@CapacitorPlugin\(\s*name\s*=\s*"PasargadNative"/);
  for (const method of ['checkNotificationPermission', 'requestNotificationPermission', 'showNotification', 'startKeepAlive', 'stopKeepAlive']) {
    assert.match(plugin, new RegExp('void ' + method + '\\('));
  }
});

test('Android 13 notification permission and Android 14 foreground service are declared', () => {
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(manifest, /PasargadKeepAliveService/);
  assert.match(service, /startForeground\(/);
  assert.match(service, /ACTION_TICK/);
});

test('background service ticks are allowed to drain the Cloudflare inbox while the app is hidden', () => {
  assert.match(app, /onNative\('tick',[\s\S]{0,100}drainInbox\(false\)/);
  assert.doesNotMatch(app, /!navigator\.onLine \|\| document\.visibilityState === 'hidden'\) return 0/);
  assert.match(notifications, /bridge\.showNotification/);
  assert.match(notifications, /bridge\.checkNotificationPermission\(\)/);
});
