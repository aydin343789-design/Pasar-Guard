/**
 * Hybrid Multi-Path Transport Coordinator for Pasargad Messenger.
 * Deduplicates envelopes arriving simultaneously across multiple radios/relays,
 * tracks route cooldowns, and records aggregate-safe failover attempts (no user/message IDs).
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
  profile: HybridPayloadProfile;
  route: HybridTransportId;
  ok: boolean;
  reason?: string;
  latencyMs: number;
  fallbackFrom?: HybridTransportId;
}

const ROUTE_PRIORITY: Record<HybridPayloadProfile, HybridTransportId[]> = {
  discovery: ['bluetooth', 'wifi-direct', 'wifi-lan', 'broadcast', 'ws-relay', 'mqtt', 'nostr'],
  text: ['wifi-direct', 'wifi-lan', 'bluetooth', 'broadcast', 'ws-relay', 'mqtt', 'nostr', 'worker', 'dtn'],
  media: ['wifi-direct', 'wifi-lan', 'broadcast', 'ws-relay', 'worker', 'dtn', 'bluetooth'],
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
  private seenReceived = new Map<string, number>();
  private attemptHistory: RouteAttemptRecord[] = [];
  private cooldownUntil = new Map<HybridTransportId, number>();
  private maxHistory: number;
  private dedupTtlMs: number;
  private duplicatesBlocked = 0;

  constructor(options?: { maxHistory?: number; dedupTtlMs?: number }) {
    this.maxHistory = options?.maxHistory ?? 120;
    this.dedupTtlMs = options?.dedupTtlMs ?? 60 * 60 * 1000;
  }

  /** Single-delivery guard across ALL transports (BLE + Wi-Fi Direct + LAN + Relays). */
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

  recordAttempt(record: Omit<RouteAttemptRecord, 'ts'> & { ts?: number }) {
    const full: RouteAttemptRecord = {
      ts: record.ts ?? Date.now(),
      profile: record.profile,
      route: record.route,
      ok: record.ok,
      reason: record.reason,
      latencyMs: record.latencyMs,
      fallbackFrom: record.fallbackFrom,
    };
    this.attemptHistory.push(full);
    if (this.attemptHistory.length > this.maxHistory) {
      this.attemptHistory.splice(0, this.attemptHistory.length - this.maxHistory);
    }
    if (full.ok) this.cooldownUntil.delete(full.route);
    else this.cooldownUntil.set(full.route, Date.now() + 10_000);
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
