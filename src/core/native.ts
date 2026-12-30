/**
 * Bridge to the Pasargad Android plugin (plugins/pasargad-native).
 * Everything degrades gracefully in a normal browser.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  multipart?: Array<{ name: string; value?: string; base64?: string; fileName?: string; mimeType?: string }>;
  responseType?: 'text' | 'base64';
  /** Pin the URL host to this IP (used for Google edge fronting). */
  ip?: string;
  timeoutMs?: number;
  followRedirects?: boolean;
}

export interface NativeResponse {
  status: number;
  headers: Record<string, string>;
  data: string;
}

export type NativeEventName = 'backButton' | 'tick' | 'appState' | 'notificationTap' | 'downloadProgress' | 'nativeMeshFrame' | 'nativeMeshPeer' | 'nativeMeshError' | 'nativeMeshState';

export interface NativeMeshStats {
  running?: boolean;
  connected?: number;
  nearbyPeers?: number;
  blePeers?: number;
  lanPeers?: number;
  wifiDirectPeers?: number;
  storedFrames?: number;
  ephemeralBeacon?: string;
}

export interface NativeEventData extends NativeMeshStats {
  active?: boolean;
  chatId?: string;
  id?: string;
  percent?: number;
  payload?: string;
  medium?: string;
  code?: string;
  event?: string;
  reason?: string;
  result?: string;
  bytes?: number;
}
export interface NativeDownloadSource { url: string; method?: string; headers?: Record<string, string>; body?: string }
export interface NativeSavedFile { path: string; uri?: string; mimeType?: string }

export interface NativeMeshReadiness {
  permissionsGranted: boolean;
  bluetoothEnabled: boolean;
  wifiEnabled: boolean;
  locationEnabled: boolean;
  /** False when Google Play services (and so Nearby) is missing or outdated. Older APKs omit it. */
  nearbyAvailable?: boolean;
  /** Coarse reason when not ready: gms_missing | permission | location_off | bluetooth_off | none. */
  blockedReason?: string;
  ready: boolean;
}

interface PasargadNativeApi {
  authenticateOwnerAction(): Promise<{ authenticated: boolean }>;
  getFcmToken(): Promise<{ token: string }>;
  getInfo(): Promise<{ versionCode: number; versionName: string; packageName: string; sdk: number }>;
  checkNotificationPermission(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  showNotification(options: { title: string; body: string; chatId?: string }): Promise<{ shown: boolean }>;
  clearNotifications(options: { chatId: string }): Promise<void>;
  startKeepAlive(options?: { title?: string; body?: string }): Promise<{ running: boolean }>;
  stopKeepAlive(): Promise<{ running: boolean }>;
  requestBatteryExemption(): Promise<{ ignoring: boolean }>;
  moveToBackground(): Promise<void>;
  request(options: NativeRequestOptions): Promise<NativeResponse>;
  saveFile(options: { fileName: string; mimeType: string; base64: string; open?: boolean }): Promise<NativeSavedFile>;
  downloadFile(options: { id: string; requests: NativeDownloadSource[]; fileName: string; mimeType?: string }): Promise<NativeSavedFile>;
  openFile(options: { uri: string; mimeType?: string }): Promise<void>;
  requestNativeMeshPermissions(): Promise<NativeMeshReadiness>;
  getNativeMeshReadiness(): Promise<NativeMeshReadiness>;
  startNativeMesh(options: { serviceId: string; mailbox?: string }): Promise<NativeMeshStats & { running: boolean; frames?: string[] }>;
  sendNativeMesh(options: { payload: string }): Promise<NativeMeshStats & { peers: number; stored: number }>;
  getNativeMeshStats(): Promise<NativeMeshStats>;
  flushNativeMesh(): Promise<NativeMeshStats>;
  rotateMeshEphemeralId(): Promise<NativeMeshStats>;
  stopNativeMesh(): Promise<void>;
  addListener(eventName: NativeEventName, listener: (data: NativeEventData) => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<PasargadNativeApi>('PasargadNative');

export const isNativeApp = () => typeof window !== 'undefined' && Capacitor.isNativePlatform();

export function nativeBridge(): PasargadNativeApi | null {
  return isNativeApp() && Capacitor.isPluginAvailable('PasargadNative') ? plugin : null;
}

/** Honest capability summary for UI diagnostics (never fabricates native hardware). */
export function getMeshPlatformCapabilities() {
  const hasWebBle = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const hasWebRtc = typeof RTCPeerConnection !== 'undefined';
  const hasBroadcast = typeof BroadcastChannel !== 'undefined';
  const hasIdb = typeof indexedDB !== 'undefined';
  const hasBatteryApi = typeof navigator !== 'undefined' && 'getBattery' in navigator;
  return {
    runtime: isNativeApp() ? ('android-native' as const) : ('web-browser' as const),
    nativeNearby: isNativeApp(),
    nativeBle: isNativeApp(),
    nativeLan: isNativeApp(),
    nativeWifiDirect: isNativeApp(),
    webBluetooth: hasWebBle,
    webrtcLan: hasWebRtc,
    broadcastBus: hasBroadcast,
    persistentIndexedDb: hasIdb,
    batteryApi: hasBatteryApi,
  };
}

export function onNative(eventName: NativeEventName, listener: (data: NativeEventData) => void): () => void {
  const bridge = nativeBridge();
  if (!bridge) return () => {};
  const handle = bridge.addListener(eventName, listener);
  return () => { void handle.then((h) => h.remove()).catch(() => {}); };
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read_failed'));
    reader.readAsDataURL(blob);
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await blobToDataUrl(blob);
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

/**
 * fetch()-compatible request. In the APK it uses native HTTP (no CORS, works
 * with Rubika/Bale exactly like curl); in a browser it is a plain fetch.
 */
export async function smartFetch(url: string, init: RequestInit & { timeoutMs?: number; binary?: boolean } = {}): Promise<Response> {
  const bridge = nativeBridge();
  const { timeoutMs = 15000, binary = false, ...rest } = init;
  if (!bridge) return fetch(url, { ...rest, signal: rest.signal || AbortSignal.timeout(timeoutMs) });

  const headers: Record<string, string> = {};
  new Headers(rest.headers || {}).forEach((value, key) => { headers[key] = value; });
  const body = typeof rest.body === 'string' ? rest.body
    : rest.body instanceof URLSearchParams ? rest.body.toString() : undefined;
  const result = await bridge.request({
    url,
    method: rest.method || 'GET',
    headers,
    body,
    timeoutMs,
    responseType: binary ? 'base64' : 'text',
  });
  const nullBody = [101, 204, 205, 304].includes(result.status);
  const payload: BodyInit | null = nullBody ? null : binary ? base64ToBytes(result.data) : result.data;
  return new Response(payload, {
    status: result.status >= 200 && result.status <= 599 ? result.status : 502,
    headers: { 'content-type': result.headers['content-type'] || 'application/octet-stream' },
  });
}

let downloadsPatched = false;

/** Android WebView ignores <a download>; save blob:/data: downloads into Downloads/Pasargad instead. */
export function enableNativeDownloads() {
  const bridge = nativeFilesBridge();
  if (!bridge || downloadsPatched) return;
  downloadsPatched = true;
  const save = (href: string, name: string) => {
    void fetch(href)
      .then((response) => response.blob())
      .then(async (blob) => bridge.saveFile({ fileName: name || 'pasargad-file', mimeType: blob.type || 'application/octet-stream', base64: await blobToBase64(blob), open: true }))
      .catch(() => {});
  };
  const isLocal = (link: HTMLAnchorElement) => link.hasAttribute('download') && /^(blob|data):/.test(link.href);
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function patchedClick(this: HTMLAnchorElement) {
    if (isLocal(this)) save(this.href, this.download);
    else click.call(this);
  };
  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[download]') as HTMLAnchorElement | null;
    if (link && isLocal(link)) {
      event.preventDefault();
      save(link.href, link.download);
    }
  }, true);
}


export interface PasargadFilesApi {
  saveFile(options: { fileName: string; mimeType: string; base64: string; open?: boolean }): Promise<NativeSavedFile>;
  downloadFile(options: { id: string; requests: NativeDownloadSource[]; fileName: string; mimeType?: string }): Promise<NativeSavedFile>;
  openFile(options: { uri: string; mimeType?: string }): Promise<void>;
}
const filesPlugin = registerPlugin<PasargadFilesApi>('PasargadFiles');
export function nativeFilesBridge(): PasargadFilesApi | null {
  return isNativeApp() && Capacitor.isPluginAvailable('PasargadFiles') ? filesPlugin : null;
}
