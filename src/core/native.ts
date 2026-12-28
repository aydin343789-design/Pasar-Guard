/**
 * Bridge to the Pasargad Android plugin (plugins/pasargad-native).
 * Everything degrades gracefully in a normal browser.
 */
interface PluginListenerHandle {
  remove: () => Promise<void>;
}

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

export type NativeEventName =
  | 'backButton'
  | 'tick'
  | 'appState'
  | 'notificationTap'
  | 'downloadProgress'
  | 'meshPeer'
  | 'meshPacket'
  | 'wifiDirectGroup'
  | 'transferProgress'
  | 'meshError';

export interface NativeEventData {
  active?: boolean;
  chatId?: string;
  id?: string;
  percent?: number;
  medium?: 'ble-gatt' | 'wifi-direct';
  /** Opaque rotating RAM-only peer handle (never a MAC address, device name, or IP). */
  peerToken?: string;
  /** Opaque sender peer handle for incoming mesh packets. */
  fromToken?: string;
  connected?: boolean;
  dataB64?: string;
  formed?: boolean;
  isOwner?: boolean;
  /** Opaque Wi-Fi Direct group owner handle (never a raw IP address). */
  ownerToken?: string | null;
  received?: number;
  total?: number;
  code?: string;
  message?: string;
}

export interface NativeProtocolInfo {
  protocolVersion: number;
  headerBytes: number;
  maxPacketBytes: number;
  maxBlePacketBytes: number;
  maxHopLimit: number;
  ephemeralRotationMs: number;
  replayWindowMs: number;
  ephemeralId: string;
  authenticatedAck: string;
  storageEncryption: string;
  macAndRssiExposure: boolean;
}

export interface NativeDownloadSource { url: string; method?: string; headers?: Record<string, string>; body?: string }
export interface NativeSavedFile { path: string; uri?: string; mimeType?: string }

interface PasargadNativeApi {
  authenticateOwnerAction(): Promise<{ authenticated: boolean }>;
  getInfo(): Promise<{ versionCode: number; versionName: string; packageName: string; sdk: number }>;
  getProtocolInfo(): Promise<NativeProtocolInfo>;
  rotateEphemeralId(): Promise<{ ephemeralId: string }>;
  checkNotificationPermission(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  showNotification(options: {
    title: string;
    body: string;
    chatId?: string;
    route?: string;
    priority?: 'normal' | 'high';
    eventId?: string;
  }): Promise<{ shown: boolean }>;
  clearNotifications(options: { chatId: string }): Promise<void>;
  getOfflineStatus(): Promise<{
    pendingOutbox: number;
    dtnBundles: number;
    missedAlerts: number;
    notificationsGranted: boolean;
    ephemeralId: string;
  }>;
  flushOutbox(): Promise<void>;
  startKeepAlive(options?: { title?: string; body?: string }): Promise<{ running: boolean }>;
  stopKeepAlive(): Promise<{ running: boolean }>;
  startMeshService(options?: { sessionSeed?: string }): Promise<{ running: boolean }>;
  stopMeshService(): Promise<{ running: boolean }>;
  sendBleEncrypted(options: {
    peerToken: string;
    msgId: number;
    dataB64: string;
    resumeFromSeq?: number;
  }): Promise<{ ok: boolean; sentLive?: boolean; queued?: boolean }>;
  sendWifiDirectFile(options: {
    peerToken: string;
    transferId: string;
    dataB64: string;
    resumeOffset?: number;
  }): Promise<{ ok: boolean; sentLive?: boolean; queued?: boolean }>;
  sealPrivateKey(options: { plaintextBase64: string }): Promise<{ sealedBase64: string }>;
  unsealPrivateKey(options: { sealedBase64: string }): Promise<{ plaintextBase64: string }>;
  requestBatteryExemption(): Promise<{ ignoring: boolean }>;
  moveToBackground(): Promise<void>;
  request(options: NativeRequestOptions): Promise<NativeResponse>;
  saveFile(options: { fileName: string; mimeType: string; base64: string; open?: boolean }): Promise<NativeSavedFile>;
  downloadFile(options: { id: string; requests: NativeDownloadSource[]; fileName: string; mimeType?: string }): Promise<NativeSavedFile>;
  openFile(options: { uri: string; mimeType?: string }): Promise<void>;
  addListener(eventName: NativeEventName, listener: (data: NativeEventData) => void): Promise<PluginListenerHandle>;
}

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  Plugins?: {
    IranMesh?: PasargadNativeApi;
    PasargadNative?: PasargadNativeApi;
  };
};

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap || null;
}

export const isNativeApp = (): boolean => {
  const cap = getCapacitor();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return true;
  return Boolean(cap.Plugins?.IranMesh || cap.Plugins?.PasargadNative);
};

export function nativeBridge(): PasargadNativeApi | null {
  const cap = getCapacitor();
  if (!cap?.Plugins) return null;
  return cap.Plugins.IranMesh || cap.Plugins.PasargadNative || null;
}

/** Honest capability summary for UI diagnostics (never fabricates native hardware). */
export function getMeshPlatformCapabilities() {
  const hasWebBle = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const hasWebRtc = typeof RTCPeerConnection !== 'undefined';
  const hasBroadcast = typeof BroadcastChannel !== 'undefined';
  const hasIdb = typeof indexedDB !== 'undefined';
  const hasBatteryApi = typeof navigator !== 'undefined' && 'getBattery' in navigator;
  return {
    runtime: isNativeApp() ? 'android-native' : 'web-browser',
    nativeBle: isNativeApp(),
    nativeWifiDirect: isNativeApp(),
    nativeKeystore: isNativeApp(),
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
  const bridge = nativeBridge();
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
