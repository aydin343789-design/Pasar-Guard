/**
 * Client for Pasargad's built-in Blind Mesh / DTN / Nostr relay (/ws/mesh).
 * Complements external MQTT and Nostr relays with zero-config same-origin
 * store-and-forward delivery, Meshtastic-header traceroute, and DTN bundle sync.
 */
import {
  decodeMeshHeader,
  encodeMeshHeader,
  MeshFloodRouter,
  MESH_DEFAULT_HOP_LIMIT,
  nodeIdToUint32,
  type MeshNodeEntry,
  type TracerouteHop,
  type TracerouteResult,
} from './meshRouter';
import {
  decodeWireBundle,
  DtnBundleStore,
  encodeWireBundle,
  diffBundleInventory,
  type DtnBundle,
  type DtnBundleManifest,
  type DtnInventoryEntry,
  type WireDtnBundle,
} from './dtnBundle';
import { base64UrlToBytes, bytesToBase64Url, randomBytes, utf8ToBytes, bytesToUtf8 } from './encoding';
import type { NostrEvent } from './nostrRelay';

export interface LocalRelaySnapshot {
  connected: boolean;
  connecting: boolean;
  wsUrl: string;
  serverPeers: number;
  serverDtnBundles: number;
  serverPacketsForwarded: number;
  serverDuplicatesSuppressed: number;
  serverNostrEventsRelayed: number;
  localDtnCount: number;
  localDtnManifests: DtnBundleManifest[];
  nodes: MeshNodeEntry[];
  traces: TracerouteResult[];
  routerStats: ReturnType<MeshFloodRouter['getStats']>;
  lastError?: string;
}

export class LocalMeshRelayClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectTimer: number | null = null;
  private backoffMs = 1500;
  private connected = false;
  private connecting = false;
  private lastError?: string;
  private myNodeId = '';
  private topics = new Set<string>();

  private serverPeers = 0;
  private serverDtnBundles = 0;
  private serverPacketsForwarded = 0;
  private serverDuplicatesSuppressed = 0;
  private serverNostrEventsRelayed = 0;

  readonly router: MeshFloodRouter;
  readonly dtnStore: DtnBundleStore;
  readonly wsUrl: string;

  constructor(
    nodeIdHex: string,
    private handlers: {
      onStatus: (snapshot: LocalRelaySnapshot) => void;
      onBlindEnvelope?: (topic: string, id: string, wire: string) => void;
      onDtnBundle?: (bundle: DtnBundle) => void;
      onNostrEvent?: (event: NostrEvent) => void;
    }
  ) {
    this.myNodeId = nodeIdHex.slice(0, 8);
    this.router = new MeshFloodRouter(this.myNodeId);
    this.dtnStore = new DtnBundleStore(200);
    const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
    this.wsUrl = `${proto}//${host}/ws/mesh`;
  }

  setNodeId(idHex: string) {
    this.myNodeId = idHex.slice(0, 8);
    if (this.connected) this.send({ op: 'hello', nodeId: this.myNodeId });
  }

  connect() {
    if (typeof window === 'undefined') return;
    this.stopped = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.open();
    void this.refreshServerStats();
  }

  private open() {
    if (this.stopped) return;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connecting = true;
    this.emit();

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.wsUrl);
    } catch {
      this.connecting = false;
      this.lastError = 'اتصال به رله محلی برقرار نشد.';
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.connecting = false;
      this.lastError = undefined;
      this.backoffMs = 1500;
      this.send({ op: 'hello', nodeId: this.myNodeId });
      for (const topic of this.topics) {
        this.send({ op: 'sub', topic });
      }
      // Perform anti-entropy DTN inventory check on connect
      this.send({ op: 'dtn_offer' });
      void this.refreshServerStats();
      this.emit();
    };

    ws.onmessage = (ev) => {
      this.handleFrame(String(ev.data || ''));
    };

    ws.onerror = () => {
      this.lastError = 'خطا در اتصال به رله محلی.';
    };

    ws.onclose = () => {
      this.connected = false;
      this.connecting = false;
      if (this.ws === ws) this.ws = null;
      this.emit();
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    this.reconnectTimer = window.setTimeout(() => this.open(), this.backoffMs);
    this.backoffMs = Math.min(20_000, Math.round(this.backoffMs * 1.6));
  }

  private send(obj: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  async refreshServerStats() {
    try {
      const res = await fetch('/api/v1/mesh/stats', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        connectedPeers?: number;
        activeDtnBundles?: number;
        packetsForwarded?: number;
        duplicatesSuppressed?: number;
        nostrEventsRelayed?: number;
      };
      const nextPeers = data.connectedPeers ?? this.serverPeers;
      const nextBundles = data.activeDtnBundles ?? this.serverDtnBundles;
      const nextForwarded = data.packetsForwarded ?? this.serverPacketsForwarded;
      const nextDup = data.duplicatesSuppressed ?? this.serverDuplicatesSuppressed;
      const nextNostr = data.nostrEventsRelayed ?? this.serverNostrEventsRelayed;
      const changed =
        nextPeers !== this.serverPeers ||
        nextBundles !== this.serverDtnBundles ||
        nextForwarded !== this.serverPacketsForwarded ||
        nextDup !== this.serverDuplicatesSuppressed ||
        nextNostr !== this.serverNostrEventsRelayed;
      this.serverPeers = nextPeers;
      this.serverDtnBundles = nextBundles;
      this.serverPacketsForwarded = nextForwarded;
      this.serverDuplicatesSuppressed = nextDup;
      this.serverNostrEventsRelayed = nextNostr;
      if (changed) this.emit();
    } catch {
      // ignore offline
    }
  }

  subscribeTopics(tags: string[]) {
    for (const tag of tags) {
      if (!tag) continue;
      if (!this.topics.has(tag)) {
        this.topics.add(tag);
        if (this.connected) this.send({ op: 'sub', topic: tag });
      }
    }
  }

  publishBlindEnvelope(topic: string, id: string, wire: string): boolean {
    return this.send({ op: 'pub', topic, id, wire });
  }

  publishNostrEvent(event: NostrEvent): boolean {
    return this.send({ op: 'nostr_event', event });
  }

  publishDtnBundle(bundle: DtnBundle): { localAccepted: boolean; pushed: boolean; reason?: string } {
    const local = this.dtnStore.put(bundle);
    const pushed = this.send({ op: 'dtn_put', bundle: encodeWireBundle(bundle) });
    this.emit();
    return { localAccepted: local.accepted, pushed, reason: local.reason };
  }

  requestDtnSync(): boolean {
    return this.send({ op: 'dtn_offer' });
  }

  removeLocalDtnBundle(id: string) {
    this.dtnStore.remove(id);
    this.emit();
  }

  /**
   * Sends a real Meshtastic-header multi-hop traceroute request through the relay.
   */
  sendTraceroute(targetNodeIdHex?: string, hopLimit = MESH_DEFAULT_HOP_LIMIT): TracerouteResult {
    const target = targetNodeIdHex ? targetNodeIdHex.slice(0, 8) : 'ffffffff';
    const trace = this.router.recordTracerouteStart(target);
    const header = this.router.createHeader({
      destinationId: targetNodeIdHex ? nodeIdToUint32(target) : 0xffffffff,
      hopLimit,
      wantAck: true,
    });
    const payload = {
      type: 'traceroute_req',
      requestId: trace.requestId,
      originNodeId: this.router.myNodeId,
      forwardPath: trace.forwardPath,
    };
    this.send({
      op: 'mesh_packet',
      senderId: this.router.myNodeId,
      packetId: String(header.packetId),
      hopLimit: header.hopLimit,
      headerB64: bytesToBase64Url(encodeMeshHeader(header)),
      payloadB64: bytesToBase64Url(utf8ToBytes(JSON.stringify(payload))),
    });
    this.emit();
    return trace;
  }

  private handleFrame(raw: string) {
    try {
      const msg = JSON.parse(raw) as Record<string, unknown>;
      const op = String(msg.op || '');

      if (op === 'welcome') {
        this.serverPeers = Number(msg.peers || 0);
        this.serverDtnBundles = Number(msg.dtnBundles || 0);
        this.emit();
        return;
      }

      if (op === 'envelope') {
        const topic = String(msg.topic || '');
        const id = String(msg.id || '');
        const wire = String(msg.wire || '');
        if (topic && id && wire) this.handlers.onBlindEnvelope?.(topic, id, wire);
        return;
      }

      if (op === 'dtn_inventory') {
        const items = (msg.items as DtnInventoryEntry[]) || [];
        const localMap = new Map(
          this.dtnStore.listInventory().map((e) => [e.id, { version: e.version, expiresAt: e.expiresAt }])
        );
        const wanted = diffBundleInventory(localMap, items);
        for (const id of wanted) {
          this.send({ op: 'dtn_get', id });
        }
        return;
      }

      if (op === 'dtn_bundle' && msg.bundle) {
        const decoded = decodeWireBundle(msg.bundle as WireDtnBundle);
        if (decoded) {
          const res = this.dtnStore.put(decoded);
          if (res.accepted) {
            this.handlers.onDtnBundle?.(decoded);
            this.emit();
          }
        }
        return;
      }

      if (op === 'nostr_event' && msg.event) {
        this.handlers.onNostrEvent?.(msg.event as NostrEvent);
        return;
      }

      if (op === 'mesh_packet') {
        const headerB64 = String(msg.headerB64 || '');
        const payloadB64 = String(msg.payloadB64 || '');
        if (!headerB64 || !payloadB64) return;
        const header = decodeMeshHeader(base64UrlToBytes(headerB64));
        if (!header) return;
        const decision = this.router.processIncoming(header, 'ws-relay');
        if (decision.action === 'drop_duplicate') {
          this.emit();
          return;
        }
        const payload = JSON.parse(bytesToUtf8(base64UrlToBytes(payloadB64))) as {
          type?: string;
          requestId?: string;
          originNodeId?: string;
          forwardPath?: TracerouteHop[];
          reversePath?: TracerouteHop[];
        };
        if (payload.type === 'traceroute_req' && payload.requestId && payload.originNodeId) {
          const fwd: TracerouteHop[] = [
            ...(payload.forwardPath || []),
            { nodeId: this.router.myNodeId, medium: 'ws-relay', ts: Date.now() },
          ];
          const replyHeader = this.router.createHeader({
            destinationId: nodeIdToUint32(payload.originNodeId),
            hopLimit: Math.max(1, header.hopStart),
          });
          const replyPayload = {
            type: 'traceroute_reply',
            requestId: payload.requestId,
            originNodeId: this.router.myNodeId,
            forwardPath: fwd,
            reversePath: [{ nodeId: this.router.myNodeId, medium: 'ws-relay', ts: Date.now() }],
          };
          this.send({
            op: 'mesh_packet',
            senderId: this.router.myNodeId,
            packetId: String(replyHeader.packetId),
            hopLimit: replyHeader.hopLimit,
            headerB64: bytesToBase64Url(encodeMeshHeader(replyHeader)),
            payloadB64: bytesToBase64Url(utf8ToBytes(JSON.stringify(replyPayload))),
          });
        } else if (payload.type === 'traceroute_reply' && payload.requestId && payload.originNodeId) {
          this.router.recordTracerouteReply({
            requestId: payload.requestId,
            fromNodeId: payload.originNodeId,
            medium: 'ws-relay',
            forwardPath: payload.forwardPath || [],
            reversePath: payload.reversePath || [],
          });
        }
        this.emit();
      }
    } catch {
      // ignore malformed frames
    }
  }

  getSnapshot(): LocalRelaySnapshot {
    return {
      connected: this.connected,
      connecting: this.connecting,
      wsUrl: this.wsUrl,
      serverPeers: this.serverPeers,
      serverDtnBundles: this.serverDtnBundles,
      serverPacketsForwarded: this.serverPacketsForwarded,
      serverDuplicatesSuppressed: this.serverDuplicatesSuppressed,
      serverNostrEventsRelayed: this.serverNostrEventsRelayed,
      localDtnCount: this.dtnStore.size,
      localDtnManifests: this.dtnStore.listManifests(),
      nodes: this.router.getNodes(),
      traces: this.router.getTraces(),
      routerStats: this.router.getStats(),
      lastError: this.lastError,
    };
  }

  private emit() {
    this.handlers.onStatus(this.getSnapshot());
  }

  close() {
    this.stopped = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    try { this.ws?.close(); } catch { /* noop */ }
    this.ws = null;
    this.connected = false;
    this.connecting = false;
  }
}

export function createTestPacketTag(): string {
  return bytesToBase64Url(randomBytes(6));
}
