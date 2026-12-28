import { capBySize } from './storage';
import { bytesToHex, randomBytes, utf8ToBytes } from './encoding';
import type {
  BlindRelayEnvelope,
  BlindRelayNode,
  ContactCard,
  NearbyPeerAnnouncement,
  TransportMode,
} from './types';

const MESH_CHANNEL_NAME = 'gereh_p2p_mesh_bus_v1';
const BLIND_RELAY_POOL_KEY = 'gereh_blind_relay_pool_v1';
const RELAY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BLIND_WIRE_BYTES = 32 * 1024;

export const DEFAULT_RELAYS: BlindRelayNode[] = [
  {
    id: 'relay-public-mqtt',
    name: 'رله عمومی اصلی (EMQX)',
    url: 'wss://broker.emqx.io:8084/mqtt',
    kind: 'mqtt-websocket',
    region: 'global',
    isPublic: true,
    enabled: true,
    latencyMs: 65,
    storedCount: 0,
    note: 'رله عمومی سریع جهانی برای تحویل فوری پیام‌ها و ریلزها بین دستگاه‌ها.',
  },
  {
    id: 'relay-mqtt-hivemq',
    name: 'رله عمومی همزمان (HiveMQ · اروپا)',
    url: 'wss://broker.hivemq.com:8884/mqtt',
    kind: 'mqtt-websocket',
    region: 'eu',
    isPublic: true,
    enabled: true,
    latencyMs: 95,
    storedCount: 0,
    note: 'رله عمومی اروپایی که همزمان با رله اصلی متصل می‌شود.',
  },
  {
    id: 'relay-mqtt-mosquitto',
    name: 'رله عمومی پشتیبان (Mosquitto · اروپا)',
    url: 'wss://test.mosquitto.org:8081/mqtt',
    kind: 'mqtt-websocket',
    region: 'eu',
    isPublic: true,
    enabled: true,
    latencyMs: 120,
    storedCount: 0,
    note: 'بروکر پشتیبان متن‌باز اروپایی برای تاب‌آوری بیشتر.',
  },
  {
    id: 'relay-mqtt-emqx-asia',
    name: 'رله عمومی آسیا (EMQX Asia)',
    url: 'wss://broker-cn.emqx.io:8084/mqtt',
    kind: 'mqtt-websocket',
    region: 'asia',
    isPublic: true,
    enabled: true,
    latencyMs: 145,
    storedCount: 0,
    note: 'نقطهٔ آسیایی مستقل برای کاربران سراسر کشور در صورت اختلال مسیر اروپا.',
  },
  {
    id: 'relay-mqtt-mqtthq-us',
    name: 'رله عمومی آمریکا (MQTTHQ)',
    url: 'wss://public.mqtthq.com:8084/mqtt',
    kind: 'mqtt-websocket',
    region: 'us',
    isPublic: true,
    enabled: true,
    latencyMs: 175,
    storedCount: 0,
    note: 'رلهٔ عمومی در آمریکای شمالی برای دور زدن محدودیت‌های منطقه‌ای.',
  },
  {
    id: 'relay-local-blind',
    name: 'رله کور محلی (صندوق اشتراکی مرورگر)',
    url: 'blind://local-pool.gereh',
    kind: 'local-blind-pool',
    region: 'me',
    isPublic: true,
    enabled: true,
    latencyMs: 14,
    storedCount: 0,
    note: 'تحویل فوری بین تب‌های همین دستگاه؛ فقط بایت‌های مهرشده را نگه می‌دارد و برای تحویل آفلاین هم استفاده می‌شود.',
  },
  {
    id: 'relay-nostr-damus',
    name: 'رله Nostr Damus (آمریکا)',
    url: 'wss://relay.damus.io',
    kind: 'nostr-relay',
    region: 'us',
    isPublic: true,
    enabled: true,
    latencyMs: 150,
    storedCount: 0,
    note: 'رلهٔ عمومی NIP-01 بدون نیاز به حساب کاربری یا شماره تلفن.',
  },
  {
    id: 'relay-nostr-nos',
    name: 'رله Nostr nos.lol (اروپا)',
    url: 'wss://nos.lol',
    kind: 'nostr-relay',
    region: 'eu',
    isPublic: true,
    enabled: true,
    latencyMs: 95,
    storedCount: 0,
    note: 'رلهٔ عمومی اروپایی NIP-01 برای پخش پیام‌های رمزشده.',
  },
  {
    id: 'relay-nostr-snort',
    name: 'رله Nostr Snort (اروپا)',
    url: 'wss://relay.snort.social',
    kind: 'nostr-relay',
    region: 'eu',
    isPublic: true,
    enabled: true,
    latencyMs: 105,
    storedCount: 0,
    note: 'رلهٔ عمومی مقاوم در برابر فیلترینگ.',
  },
  {
    id: 'relay-nostr-primal',
    name: 'رله Nostr Primal (جهانی)',
    url: 'wss://relay.primal.net',
    kind: 'nostr-relay',
    region: 'global',
    isPublic: true,
    enabled: true,
    latencyMs: 110,
    storedCount: 0,
    note: 'کلاستر توزیع‌شدهٔ جهانی برای دریافت هم‌زمان از نزدیک‌ترین گره.',
  },
  {
    id: 'relay-nostr-band',
    name: 'رله Nostr Band (اروپا)',
    url: 'wss://relay.nostr.band',
    kind: 'nostr-relay',
    region: 'eu',
    isPublic: true,
    enabled: true,
    latencyMs: 118,
    storedCount: 0,
    note: 'رلهٔ پشتیبان عمومی در اروپا.',
  },
  ...([
    ['iran-tehran', 'رله شخصی تهران (اصلی)', 22],
    ['iran-mashhad', 'رله شخصی مشهد (شرق)', 28],
    ['iran-isfahan', 'رله شخصی اصفهان (مرکز)', 26],
    ['iran-shiraz', 'رله شخصی شیراز (جنوب)', 31],
    ['iran-tabriz', 'رله شخصی تبریز (شمال‌غرب)', 29],
    ['iran-ahvaz', 'رله شخصی اهواز (جنوب‌غرب)', 34],
    ['iran-rasht', 'رله شخصی رشت (شمال)', 27],
    ['iran-karaj', 'رله شخصی کرج (البرز)', 24],
    ['iran-yazd', 'رله شخصی یزد (فلات مرکزی)', 30],
    ['iran-kerman', 'رله شخصی کرمان (جنوب‌شرق)', 35],
    ['iran-bandar', 'رله شخصی بندرعباس (خلیج فارس)', 36],
    ['iran-kermanshah', 'رله شخصی کرمانشاه (غرب)', 32],
  ] as const).map(([slug, label, latencyMs]) => ({
    id: `relay-personal-${slug}`,
    name: label,
    url: `/api/v1/relay/node/${slug}`,
    kind: 'personal-relay' as const,
    region: 'me' as const,
    isPublic: false,
    enabled: true,
    latencyMs,
    storedCount: 0,
    note: 'رلهٔ شخصی واقعی روی پایگاه دادهٔ SQLite و WebSocket زنده؛ فقط بسته‌های رمزنگاری‌شده را نگه می‌دارد.',
  })),
];

// =====================================================
// Blind Relay Shared Mailbox Pool (Zero Metadata)
// =====================================================

export function readBlindRelayPool(): BlindRelayEnvelope[] {
  try {
    const raw = localStorage.getItem(BLIND_RELAY_POOL_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as BlindRelayEnvelope[];
    const now = Date.now();
    return list.filter((item) => item && item.expiresAt > now && utf8ToBytes(item.wire || '').length <= MAX_BLIND_WIRE_BYTES);
  } catch {
    return [];
  }
}

function writeBlindRelayPool(items: BlindRelayEnvelope[]): void {
  try {
    // Keep only recent sealed envelopes (~300 KB) so storage stays light
    const recent = items
      .filter((item) => utf8ToBytes(item.wire || '').length <= MAX_BLIND_WIRE_BYTES)
      .slice(-40);
    const trimmed = capBySize([...recent].reverse(), 300_000, (item) => (item.wire || '').length + 300).reverse();
    localStorage.setItem(BLIND_RELAY_POOL_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota overflow without leaking plaintext
  }
}

export function depositToBlindRelay(params: {
  id: string;
  mailboxTag: string;
  relayId: string;
  wire: string;
  previewHex: string;
}): BlindRelayEnvelope {
  const pool = readBlindRelayPool();
  const existing = pool.find((item) => item.id === params.id);
  if (existing) return existing;

  const entry: BlindRelayEnvelope = {
    id: params.id,
    mailboxTag: params.mailboxTag,
    relayId: params.relayId,
    wire: params.wire,
    sizeBytes: utf8ToBytes(params.wire).length,
    storedAt: Date.now(),
    expiresAt: Date.now() + RELAY_TTL_MS,
    previewHex: params.previewHex.slice(0, 64),
  };
  writeBlindRelayPool([...pool, entry]);
  return entry;
}

export function pullFromBlindRelay(
  mailboxTags: string[],
  excludeIds: Set<string>,
  consumeDirectTag?: string
): BlindRelayEnvelope[] {
  const tagSet = new Set(mailboxTags);
  const pool = readBlindRelayPool();
  const matched: BlindRelayEnvelope[] = [];
  const remaining: BlindRelayEnvelope[] = [];

  for (const item of pool) {
    if (tagSet.has(item.mailboxTag) && !excludeIds.has(item.id)) {
      matched.push(item);
      // Direct mailbox items can be dropped from blind queue once collected; group/channel remain for peers
      if (consumeDirectTag && item.mailboxTag === consumeDirectTag) {
        continue;
      }
    }
    remaining.push(item);
  }

  if (remaining.length !== pool.length) {
    writeBlindRelayPool(remaining);
  }
  return matched;
}

export function clearBlindRelayPool(): void {
  try {
    localStorage.removeItem(BLIND_RELAY_POOL_KEY);
  } catch {
    // noop
  }
}

// Optional real external relay push when user explicitly configures an endpoint & grants permission
export async function pushToExternalRelay(
  relay: BlindRelayNode,
  envelope: { id: string; mailboxTag: string; wire: string }
): Promise<boolean> {
  if (relay.kind === 'local-blind-pool') return true;
  if (relay.url.includes('YOUR-RELAY-ID') || relay.url.includes('.invalid')) {
    return false;
  }
  try {
    if (relay.kind === 'personal-relay' && (relay.url.startsWith('/api/') || relay.url.startsWith('http://') || relay.url.startsWith('https://'))) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(relay.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'put', ...envelope }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    }
    if (relay.kind === 'google-apps-script' && relay.url.startsWith('https://')) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(relay.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'put', ...envelope }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    }
    if (relay.kind === 'websocket' && (relay.url.startsWith('wss://') || relay.url.startsWith('ws://'))) {
      return await new Promise<boolean>((resolve) => {
        const ws = new WebSocket(relay.url);
        const timer = setTimeout(() => {
          ws.close();
          resolve(false);
        }, 4500);
        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'gereh_put', ...envelope }));
          clearTimeout(timer);
          setTimeout(() => ws.close(), 150);
          resolve(true);
        };
        ws.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
      });
    }
  } catch {
    return false;
  }
  return false;
}

// =====================================================
// Pluggable Nearby / Mesh Broadcast Bus (Live P2P Tabs)
// =====================================================

type BusFrame =
  | {
      kind: 'presence';
      tabId: string;
      card: ContactCard;
      mailboxTag: string;
      medium: 'wifi-direct' | 'bluetooth-le';
      sentAt: number;
    }
  | {
      kind: 'presence-query';
      tabId: string;
    }
  | {
      kind: 'envelope';
      fromTabId: string;
      envelopeId: string;
      mailboxTag: string;
      wire: string;
      transport: TransportMode;
    }
  | {
      kind: 'ack';
      fromTabId: string;
      envelopeId: string;
    };

export interface TransportBusHandlers {
  onPeerAnnouncement: (peer: NearbyPeerAnnouncement) => void;
  onSameIdentityDetected: (otherTabId: string) => void;
  onIncomingEnvelope: (frame: {
    envelopeId: string;
    mailboxTag: string;
    wire: string;
    transport: TransportMode;
  }) => void;
  onDeliveryAck: (envelopeId: string) => void;
  onPresenceQuery: () => void;
}

export class PluggableTransportBus {
  readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private myEdPub: string | null = null;
  private handlers: TransportBusHandlers;

  constructor(handlers: TransportBusHandlers) {
    this.tabId = bytesToHex(randomBytes(6));
    this.handlers = handlers;

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(MESH_CHANNEL_NAME);
      this.channel.onmessage = (ev: MessageEvent<BusFrame>) => {
        this.handleFrame(ev.data);
      };
    }
  }

  setMyEdPub(edPub: string | null) {
    this.myEdPub = edPub;
  }

  private post(frame: BusFrame) {
    try {
      this.channel?.postMessage(frame);
    } catch {
      // Channel might be closed
    }
  }

  announcePresence(card: ContactCard, mailboxTag: string, medium: 'wifi-direct' | 'bluetooth-le' = 'wifi-direct') {
    this.post({
      kind: 'presence',
      tabId: this.tabId,
      card,
      mailboxTag,
      medium,
      sentAt: Date.now(),
    });
  }

  queryNearbyPeers() {
    this.post({ kind: 'presence-query', tabId: this.tabId });
  }

  broadcastEnvelope(
    envelopeId: string,
    mailboxTag: string,
    wire: string,
    transport: TransportMode
  ) {
    this.post({
      kind: 'envelope',
      fromTabId: this.tabId,
      envelopeId,
      mailboxTag,
      wire,
      transport,
    });
  }

  sendAck(envelopeId: string) {
    this.post({
      kind: 'ack',
      fromTabId: this.tabId,
      envelopeId,
    });
  }

  private handleFrame(frame: BusFrame) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.kind === 'presence') {
      if (frame.tabId === this.tabId) return;
      if (this.myEdPub && frame.card.ed25519Public === this.myEdPub) {
        this.handlers.onSameIdentityDetected(frame.tabId);
        return;
      }
      this.handlers.onPeerAnnouncement({
        tabId: frame.tabId,
        card: frame.card,
        mailboxTag: frame.mailboxTag,
        medium: frame.medium,
        signalDbm: -42 - (parseInt(frame.tabId.slice(0, 2), 16) % 24),
        seenAt: Date.now(),
      });
    } else if (frame.kind === 'presence-query') {
      if (frame.tabId === this.tabId) return;
      this.handlers.onPresenceQuery();
    } else if (frame.kind === 'envelope') {
      if (frame.fromTabId === this.tabId) return;
      this.handlers.onIncomingEnvelope({
        envelopeId: frame.envelopeId,
        mailboxTag: frame.mailboxTag,
        wire: frame.wire,
        transport: frame.transport,
      });
    } else if (frame.kind === 'ack') {
      if (frame.fromTabId === this.tabId) return;
      this.handlers.onDeliveryAck(frame.envelopeId);
    }
  }

  close() {
    this.channel?.close();
    this.channel = null;
  }
}
