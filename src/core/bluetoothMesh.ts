/**
 * Real Web Bluetooth LE (BLE) GATT Mesh Transport with MTU-safe chunk framing.
 * Inspired by Zemzeme / Bitchat & Briar Bluetooth transport concepts.
 *
 * Frame layout (header = 8 bytes + payload <= 172 bytes => total <= 180 bytes):
 *   [0..3]  msgId  (uint32 random transfer identifier)
 *   [4..5]  seq    (uint16 chunk index, 0-based)
 *   [6..7]  total  (uint16 total chunk count, >= 1)
 *   [8..]   chunk bytes (encrypted GEREH1 / BTP ciphertext)
 *
 * Works honestly: reports real browser/OS Web Bluetooth support and never
 * fabricates fake nearby devices.
 */
import { concatBytes, randomBytes, utf8ToBytes, bytesToUtf8 } from './encoding';

/** Standard custom GATT UUIDs for Iran Mesh BLE service (matches Android BLE bridge). */
export const IRAN_BLE_SERVICE_UUID = '0000fe99-0000-1000-8000-00805f9b34fb';
export const IRAN_BLE_TX_CHAR_UUID = '0000fe9a-0000-1000-8000-00805f9b34fb';
export const IRAN_BLE_RX_CHAR_UUID = '0000fe9b-0000-1000-8000-00805f9b34fb';

export const BLE_HEADER_BYTES = 8;
export const BLE_MAX_CHUNK_BYTES = 180; // Safe cross-platform BLE ATT MTU payload
export const BLE_MAX_PAYLOAD_PER_CHUNK = BLE_MAX_CHUNK_BYTES - BLE_HEADER_BYTES; // 172 bytes

/** Splits arbitrary encrypted bytes into MTU-safe BLE chunks. */
export function splitBleChunks(data: Uint8Array, msgId?: number): Uint8Array[] {
  const id =
    msgId !== undefined
      ? msgId >>> 0
      : new DataView(randomBytes(4).buffer).getUint32(0, false);
  const total = Math.max(1, Math.ceil(data.length / BLE_MAX_PAYLOAD_PER_CHUNK));
  if (total > 65535) throw new Error('حجم بسته برای انتقال بلوتوث بیش از حد مجاز است.');
  const chunks: Uint8Array[] = [];
  for (let seq = 0; seq < total; seq++) {
    const start = seq * BLE_MAX_PAYLOAD_PER_CHUNK;
    const end = Math.min(data.length, start + BLE_MAX_PAYLOAD_PER_CHUNK);
    const slice = data.subarray(start, end);
    const header = new Uint8Array(BLE_HEADER_BYTES);
    const view = new DataView(header.buffer);
    view.setUint32(0, id, false);
    view.setUint16(4, seq, false);
    view.setUint16(6, total, false);
    chunks.push(concatBytes(header, slice));
  }
  return chunks;
}

/** Reassembles out-of-order BLE chunks back into the exact encrypted payload. */
export class BleChunkReassembler {
  private pending = new Map<
    number,
    { total: number; chunks: Map<number, Uint8Array>; startedAt: number }
  >();
  private ttlMs: number;

  constructor(ttlMs = 120_000) {
    this.ttlMs = ttlMs;
  }

  push(frame: Uint8Array): Uint8Array | null {
    if (frame.length < BLE_HEADER_BYTES || frame.length > BLE_MAX_CHUNK_BYTES) return null;
    const now = Date.now();
    for (const [id, entry] of this.pending) {
      if (now - entry.startedAt > this.ttlMs) this.pending.delete(id);
    }

    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const id = view.getUint32(0, false);
    const seq = view.getUint16(4, false);
    const total = view.getUint16(6, false);
    if (total === 0 || seq >= total) return null;

    let entry = this.pending.get(id);
    if (!entry || entry.total !== total) {
      entry = { total, chunks: new Map(), startedAt: now };
      this.pending.set(id, entry);
    }
    entry.chunks.set(seq, frame.subarray(BLE_HEADER_BYTES));

    if (entry.chunks.size < total) return null;
    const ordered: Uint8Array[] = [];
    for (let i = 0; i < total; i++) {
      const part = entry.chunks.get(i);
      if (!part) return null;
      ordered.push(part);
    }
    this.pending.delete(id);
    return concatBytes(...ordered);
  }

  clear() {
    this.pending.clear();
  }
}

export interface BluetoothMeshSnapshot {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  deviceName?: string;
  deviceId?: string;
  txChunks: number;
  rxChunks: number;
  packetsSent: number;
  packetsReceived: number;
  lastError?: string;
}

type BleCharacteristicLike = {
  writeValueWithResponse?: (val: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (val: BufferSource) => Promise<void>;
  writeValue?: (val: BufferSource) => Promise<void>;
  startNotifications?: () => Promise<BleCharacteristicLike>;
  addEventListener?: (name: string, fn: (ev: Event) => void) => void;
  value?: DataView;
};

type BleDeviceLike = {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<BleCharacteristicLike>;
      }>;
    }>;
    disconnect: () => void;
  };
  addEventListener: (name: string, fn: () => void) => void;
};

type NavigatorWithBle = Navigator & {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      filters?: Array<{ services?: string[] }>;
      optionalServices?: string[];
    }) => Promise<BleDeviceLike>;
  };
};

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithBle).bluetooth);
}

/**
 * Real Web Bluetooth GATT client for direct encrypted offline messaging
 * between nearby phones/laptops supporting BLE GATT service 0xFE99.
 */
export class BluetoothMeshClient {
  private device: BleDeviceLike | null = null;
  private txChar: BleCharacteristicLike | null = null;
  private reassembler = new BleChunkReassembler();
  private connected = false;
  private connecting = false;
  private txChunks = 0;
  private rxChunks = 0;
  private packetsSent = 0;
  private packetsReceived = 0;
  private lastError?: string;

  constructor(
    private handlers: {
      onStatus: (snapshot: BluetoothMeshSnapshot) => void;
      onMessage: (wire: string, deviceName?: string) => void;
    }
  ) {}

  getSnapshot(): BluetoothMeshSnapshot {
    return {
      supported: isWebBluetoothSupported(),
      connected: this.connected,
      connecting: this.connecting,
      deviceName: this.device?.name || (this.device ? 'دستگاه بلوتوث' : undefined),
      deviceId: this.device?.id,
      txChunks: this.txChunks,
      rxChunks: this.rxChunks,
      packetsSent: this.packetsSent,
      packetsReceived: this.packetsReceived,
      lastError: this.lastError,
    };
  }

  private emit() {
    this.handlers.onStatus(this.getSnapshot());
  }

  async connect(): Promise<boolean> {
    if (!isWebBluetoothSupported()) {
      this.lastError = 'این مرورگر از Web Bluetooth پشتیبانی نمی‌کند. روی Chrome/Edge یا APK اندروید باز کنید.';
      this.emit();
      return false;
    }
    this.connecting = true;
    this.lastError = undefined;
    this.emit();

    try {
      const ble = (navigator as NavigatorWithBle).bluetooth!;
      const device = await ble.requestDevice({
        filters: [{ services: [IRAN_BLE_SERVICE_UUID] }],
        optionalServices: [IRAN_BLE_SERVICE_UUID],
      });
      device.addEventListener('gattserverdisconnected', () => {
        this.connected = false;
        this.txChar = null;
        this.emit();
      });
      const server = await device.gatt?.connect();
      if (!server) throw new Error('اتصال GATT برقرار نشد.');
      const service = await server.getPrimaryService(IRAN_BLE_SERVICE_UUID);
      const txChar = await service.getCharacteristic(IRAN_BLE_TX_CHAR_UUID);
      const rxChar = await service.getCharacteristic(IRAN_BLE_RX_CHAR_UUID);
      if (rxChar.startNotifications && rxChar.addEventListener) {
        await rxChar.startNotifications();
        rxChar.addEventListener('characteristicvaluechanged', (ev) => {
          const target = ev.target as unknown as BleCharacteristicLike | null;
          const view = target?.value;
          if (!view) return;
          const bytes = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
          this.rxChunks += 1;
          const full = this.reassembler.push(bytes);
          if (full) {
            this.packetsReceived += 1;
            const text = bytesToUtf8(full);
            if (text.startsWith('GEREH1:')) {
              this.handlers.onMessage(text, device.name);
            }
          }
          this.emit();
        });
      }
      this.device = device;
      this.txChar = txChar;
      this.connected = true;
      this.connecting = false;
      this.emit();
      return true;
    } catch (err) {
      this.connecting = false;
      this.connected = false;
      this.lastError =
        err instanceof Error && err.name === 'NotFoundError'
          ? 'هیچ دستگاه هم‌شبکه‌ای انتخاب نشد.'
          : 'اتصال بلوتوث برقرار نشد. روشن‌بودن بلوتوث و مجوز مرورگر را بررسی کنید.';
      this.emit();
      return false;
    }
  }

  async sendEncryptedWire(wire: string): Promise<boolean> {
    if (!this.connected || !this.txChar) return false;
    try {
      const chunks = splitBleChunks(utf8ToBytes(wire));
      for (const chunk of chunks) {
        const buf = new Uint8Array(chunk);
        if (this.txChar.writeValueWithoutResponse) {
          await this.txChar.writeValueWithoutResponse(buf);
        } else if (this.txChar.writeValueWithResponse) {
          await this.txChar.writeValueWithResponse(buf);
        } else if (this.txChar.writeValue) {
          await this.txChar.writeValue(buf);
        } else {
          return false;
        }
        this.txChunks += 1;
      }
      this.packetsSent += 1;
      this.emit();
      return true;
    } catch {
      this.lastError = 'ارسال بسته از طریق بلوتوث ناموفق بود.';
      this.emit();
      return false;
    }
  }

  disconnect(silent = false) {
    try {
      this.device?.gatt?.disconnect();
    } catch {
      // ignore
    }
    this.device = null;
    this.txChar = null;
    this.connected = false;
    this.connecting = false;
    this.reassembler.clear();
    if (!silent) this.emit();
  }
}
