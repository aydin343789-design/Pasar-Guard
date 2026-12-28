/**
 * Hybrid Multi-Path Transport Coordinator for Iran Messenger.
 * Automatically picks the best available route by payload profile
 * (control/discovery vs text vs large file), fails over to alternate
 * routes on errors, and guarantees single-delivery deduplication when
 * the same packet arrives simultaneously over multiple paths.
 */
import type { RouteChannel } from './routeLog';

export type HybridPayloadProfile = 'discovery' | 'text' | 'media' | 'file';

export type HybridTransportId =
  | 'bluetooth'
  | 'wifi-direct'
  | 'wifi-lan'
  | 'broadcast'
  | 'ws-relay'
  | 'mqtt'
  | 'nostr'
  | 'worker'
  | 'dtn';

export interface RouteAttemptRecord {
  ts: number;
  envelopeId: string;
  profile: HybridPayloadProfile;
  route: HybridTransportId;
  ok: boolean;
  reason?: string;
  latencyMs: number;
  fallbackFrom?: HybridTransportId;
}

export interface TransportAdapter {
  id: HybridTransportId;
  isAvailable: () => boolean;
  send: (envelopeId: string, payloadBytes: number) => Promise<{ ok: boolean; reason?: string }>;
}

const ROUTE_PRIORITY: Record<HybridPayloadProfile, HybridTransportId[]> = {
  // Small discovery & heartbeats prefer low-power local transports first
  discovery: ['bluetooth', 'wifi-direct', 'wifi-lan', 'broadcast', 'ws-relay', 'mqtt', 'nostr'],
  // Text messages prefer lowest-latency direct offline link, then relays, then DTN store-and-forward
  text: ['wifi-direct', 'wifi-lan', 'bluetooth', 'broadcast', 'ws-relay', 'mqtt', 'nostr', 'worker', 'dtn'],
  // Images/voice prefer high-throughput local Wi-Fi before relays/DTN
  media: ['wifi-direct', 'wifi-lan', 'broadcast', 'ws-relay', 'worker', 'dtn', 'bluetooth'],
  // Large files strongly prefer Wi-Fi Direct / LAN, avoiding low-MTU BLE unless no other path exists
  file: ['wifi-direct', 'wifi-lan', 'ws-relay', 'worker', 'dtn', 'broadcast', 'bluetooth'],
};

export function rankRoutesForProfile(
  profile: HybridPayloadProfile,
  available: Set<HybridTransportId>
): HybridTransportId[] {
  return ROUTE_PRIORITY[profile].filter((id) => available.has(id));
}

export function transportToRouteChannel(id: HybridTransportId): RouteChannel {
  if (id === 'wifi-direct') return 'wifi-lan';
  return id;
}

export class HybridTransportCoordinator {
  private seenReceived = new Map<string, number>(); // envelopeId -> ts
  private attemptHistory: RouteAttemptRecord[] = [];
  private cooldownUntil = new Map<HybridTransportId, number>();
  private maxHistory: number;
  private dedupTtlMs: number;
  private duplicatesBlocked = 0;

  constructor(options?: { maxHistory?: number; dedupTtlMs?: number }) {
    this.maxHistory = options?.maxHistory ?? 120;
    this.dedupTtlMs = options?.dedupTtlMs ?? 60 * 60 * 1000;
  }

  /**
   * Single-delivery guard across ALL transports (BLE + Wi-Fi Direct + LAN + Relay).
   * Returns true if this is the FIRST time the envelope is delivered; false if duplicate.
   */
  claimIncomingEnvelope(envelopeId: string, now = Date.now()): boolean {
    for (const [k, ts] of this.seenReceived) {
      if (now - ts > this.dedupTtlMs) this.seenReceived.delete(k);
    }
    if (this.seenReceived.has(envelopeId)) {
      this.duplicatesBlocked += 1;
      return false;
    }
    this.seenReceived.set(envelopeId, now);
    return true;
  }

  /**
   * Attempts delivery using the highest-priority available route.
   * Stops immediately on first successful delivery (prevents multi-path flooding)
   * and fails over automatically to alternate routes when one fails.
   */
  async sendWithFailover(params: {
    envelopeId: string;
    profile: HybridPayloadProfile;
    payloadBytes: number;
    adapters: TransportAdapter[];
    now?: number;
  }): Promise<{ delivered: boolean; routeUsed?: HybridTransportId; attempts: RouteAttemptRecord[] }> {
    const now = params.now ?? Date.now();
    const byId = new Map(params.adapters.map((a) => [a.id, a]));
    const available = new Set<HybridTransportId>();
    for (const a of params.adapters) {
      const cd = this.cooldownUntil.get(a.id) ?? 0;
      if (a.isAvailable() && cd <= now) available.add(a.id);
    }

    const ordered = rankRoutesForProfile(params.profile, available);
    const attempts: RouteAttemptRecord[] = [];
    let previousRoute: HybridTransportId | undefined;

    for (const routeId of ordered) {
      const adapter = byId.get(routeId);
      if (!adapter) continue;
      const t0 = performance.now();
      let res: { ok: boolean; reason?: string };
      try {
        res = await adapter.send(params.envelopeId, params.payloadBytes);
      } catch (err) {
        res = { ok: false, reason: err instanceof Error ? err.message : 'send_exception' };
      }
      const latencyMs = Math.max(0.1, Number((performance.now() - t0).toFixed(1)));
      const record: RouteAttemptRecord = {
        ts: Date.now(),
        envelopeId: params.envelopeId.slice(0, 16),
        profile: params.profile,
        route: routeId,
        ok: res.ok,
        reason: res.reason,
        latencyMs,
        fallbackFrom: previousRoute,
      };
      attempts.push(record);
      this.attemptHistory.push(record);
      if (this.attemptHistory.length > this.maxHistory) {
        this.attemptHistory.splice(0, this.attemptHistory.length - this.maxHistory);
      }

      if (res.ok) {
        this.cooldownUntil.delete(routeId);
        return { delivered: true, routeUsed: routeId, attempts };
      }
      // Brief cooldown on failed route to prefer healthy alternatives
      this.cooldownUntil.set(routeId, Date.now() + 10_000);
      previousRoute = routeId;
    }

    return { delivered: false, attempts };
  }

  getAttemptHistory(): RouteAttemptRecord[] {
    return [...this.attemptHistory].reverse();
  }

  getDuplicatesBlocked(): number {
    return this.duplicatesBlocked;
  }

  clearCooldowns() {
    this.cooldownUntil.clear();
  }
}
