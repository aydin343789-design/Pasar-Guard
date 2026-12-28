import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Battery,
  BatteryCharging,
  Bluetooth,
  Database,
  HardDrive,
  RefreshCw,
  Route,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import type { BluetoothMeshSnapshot } from '../core/bluetoothMesh';
import { formatBytesFa, formatTimeFa, toFaDigits } from '../core/encoding';
import type { HybridTransportCoordinator } from '../core/hybridTransport';
import type { MeshSnapshot } from '../core/lanMesh';
import type { LocalRelaySnapshot } from '../core/localMeshRelay';
import { getMeshPlatformCapabilities } from '../core/native';
import type { NostrPoolSnapshot } from '../core/nostrRelay';
import {
  getTransferProgressPercent,
  type PersistentDtnManager,
} from '../core/persistentDtn';
import {
  OUTCOME_LABELS,
  ROUTE_LABELS,
  subscribeRouteLog,
  type RouteLogEntry,
} from '../core/routeLog';
import type { RelayConnectionSnapshot } from '../core/mqttRelay';
import type { NearbyPeerAnnouncement } from '../core/types';

interface ServerDiag {
  ok?: boolean;
  connectedPeers?: number;
  engine?: string;
  activeDtnBundles?: number;
  dtnStorageBytes?: number;
  persistedEnvelopes?: number;
  seenCacheEntries?: number;
  packetsForwarded?: number;
  duplicatesSuppressed?: number;
  bundlesRejected?: number;
  nostrEventsRelayed?: number;
}

interface BatteryInfo {
  supported: boolean;
  levelPct?: number;
  charging?: boolean;
}

function sameRouteLog(prev: RouteLogEntry[], next: RouteLogEntry[]): boolean {
  if (prev.length !== next.length) return false;
  if (prev.length === 0) return true;
  return prev[0]?.id === next[0]?.id && prev[prev.length - 1]?.id === next[next.length - 1]?.id;
}

/**
 * Hidden swipe-up Mesh Diagnostics bottom sheet.
 * Strictly NEVER displays message plaintext, private keys, passwords, or secrets.
 */
export function MeshDiagnosticsSheet({
  open,
  onClose,
  meshStatus,
  bluetoothStatus,
  localRelay,
  nostrStatus,
  relayStatus,
  nearbyPeers,
  dtnManager,
  hybridCoordinator,
}: {
  open: boolean;
  onClose: () => void;
  meshStatus: MeshSnapshot;
  bluetoothStatus: BluetoothMeshSnapshot | null;
  localRelay: LocalRelaySnapshot | null;
  nostrStatus: NostrPoolSnapshot | null;
  relayStatus: RelayConnectionSnapshot;
  nearbyPeers: NearbyPeerAnnouncement[];
  dtnManager: PersistentDtnManager;
  hybridCoordinator: HybridTransportCoordinator;
}) {
  const [routeLog, setRouteLog] = useState<RouteLogEntry[]>([]);
  const [serverDiag, setServerDiag] = useState<ServerDiag | null>(null);
  const [battery, setBattery] = useState<BatteryInfo>({ supported: false });
  const [loading, setLoading] = useState(false);
  const [, setTick] = useState(0);
  const onCloseRef = useRef(onClose);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const caps = getMeshPlatformCapabilities();

  const refreshServer = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const res = await fetch('/api/v1/mesh/diagnostics', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok && mountedRef.current && !controller.signal.aborted) {
        const data = (await res.json()) as ServerDiag;
        setServerDiag(data);
      }
    } catch {
      if (mountedRef.current && !controller.signal.aborted) {
        setServerDiag(null);
      }
    } finally {
      if (mountedRef.current && abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const unsubLog = subscribeRouteLog((entries) => {
      if (cancelled) return;
      setRouteLog((prev) => (sameRouteLog(prev, entries) ? prev : entries));
    });
    const unsubDtn = dtnManager.subscribe(() => {
      if (!cancelled) setTick((t) => t + 1);
    });
    void refreshServer();

    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (nav.getBattery) {
      void nav
        .getBattery()
        .then((b) => {
          if (cancelled) return;
          const levelPct = Math.round(b.level * 100);
          setBattery((prev) =>
            prev.supported && prev.levelPct === levelPct && prev.charging === b.charging
              ? prev
              : { supported: true, levelPct, charging: b.charging }
          );
        })
        .catch(() => {
          if (cancelled) return;
          setBattery((prev) => (prev.supported ? { supported: false } : prev));
        });
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      unsubLog();
      unsubDtn();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, dtnManager, refreshServer]);

  if (!open) return null;

  const outbox = dtnManager.listOutbox();
  const transfers = dtnManager.listTransfers();
  const dtnCounts = dtnManager.counts();
  const attempts = hybridCoordinator.getAttemptHistory().slice(0, 12);
  const duplicatesBlocked = hybridCoordinator.getDuplicatesBlocked();
  const totalDiscovered =
    meshStatus.peers.length +
    nearbyPeers.length +
    (localRelay?.nodes.length || 0) +
    (bluetoothStatus?.connected ? 1 : 0);

  const recentEntries = routeLog.slice(0, 20);
  const connectedNostr = nostrStatus?.relays.filter((r) => r.connected).length || 0;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center"
      dir="rtl"
      style={{ backgroundColor: 'rgba(0,0,0,0.58)' }}
      onClick={onClose}
    >
      <section
        className="w-full max-w-3xl max-h-[86vh] rounded-t-3xl border-t border-x flex flex-col overflow-hidden shadow-2xl anim-modal"
        style={{
          backgroundColor: 'var(--tg-modal-bg)',
          borderColor: 'var(--tg-border)',
          color: 'var(--tg-text)',
        }}
        onClick={(e) => e.stopPropagation()}
        aria-label="پنل مخفی عیب‌یابی شبکه مش"
      >
        <div className="flex flex-col items-center pt-2.5 pb-1">
          <div className="w-12 h-1.5 rounded-full opacity-40" style={{ backgroundColor: 'var(--tg-text)' }} />
        </div>

        <header
          className="px-5 py-3 border-b flex items-center justify-between gap-3"
          style={{ borderColor: 'var(--tg-border)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Activity size={19} style={{ color: 'var(--tg-accent)' }} />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">عیب‌یابی شبکه مش آفلاین (مخفی)</h2>
              <p className="text-[11px] opacity-70 truncate">
                بدون نمایش متن پیام، کلید خصوصی یا رمز · فقط متادیتای فنی
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshServer()}
              className="p-2 rounded-xl border text-xs cursor-pointer"
              style={{ borderColor: 'var(--tg-border)' }}
              aria-label="به‌روزرسانی"
            >
              <RefreshCw size={15} className={loading ? 'spin' : undefined} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border cursor-pointer"
              style={{ borderColor: 'var(--tg-border)' }}
              aria-label="بستن"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Top summary KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <StatCard
              icon={<Wifi size={15} />}
              label="دستگاه‌های کشف‌شده"
              value={toFaDigits(totalDiscovered)}
            />
            <StatCard
              icon={<HardDrive size={15} />}
              label="صف / بسته‌های DTN"
              value={`${toFaDigits(dtnCounts.outbox)} / ${toFaDigits(dtnCounts.bundles)}`}
            />
            <StatCard
              icon={<ShieldCheck size={15} />}
              label="تکراری مسدودشده"
              value={toFaDigits(duplicatesBlocked + (serverDiag?.duplicatesSuppressed || 0))}
            />
            <StatCard
              icon={battery.charging ? <BatteryCharging size={15} /> : <Battery size={15} />}
              label="وضعیت باتری"
              value={
                battery.supported && battery.levelPct !== undefined
                  ? `${toFaDigits(battery.levelPct)}٪${battery.charging ? ' (شارژ)' : ''}`
                  : 'نامشخص در مرورگر'
              }
            />
          </div>

          {/* Active link matrix */}
          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="flex items-center gap-2 font-bold">
              <Bluetooth size={15} style={{ color: 'var(--tg-accent)' }} />
              <span>وضعیت واقعی لینک‌ها و قابلیت‌های دستگاه</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <LinkBadge
                name="بلوتوث (BLE)"
                active={Boolean(bluetoothStatus?.connected)}
                detail={
                  caps.nativeBle
                    ? 'Native GATT فعال'
                    : bluetoothStatus?.connected
                      ? `متصل (${toFaDigits(bluetoothStatus.txChunks)}/${toFaDigits(bluetoothStatus.rxChunks)})`
                      : caps.webBluetooth
                        ? 'Web BLE آماده (انتخاب دستی)'
                        : 'نیاز به APK یا Chrome'
                }
              />
              <LinkBadge
                name="Wi-Fi Direct"
                active={caps.nativeWifiDirect}
                detail={caps.nativeWifiDirect ? 'Native P2P فعال' : 'ماژول Kotlin آماده برای APK'}
              />
              <LinkBadge
                name="LAN / WebRTC BTP"
                active={meshStatus.peers.some((p) => p.state === 'connected')}
                detail={`${toFaDigits(meshStatus.peers.filter((p) => p.state === 'connected').length)} همتا متصل`}
              />
              <LinkBadge
                name="رله داخلی (SQLite)"
                active={Boolean(localRelay?.connected)}
                detail={
                  localRelay?.connected
                    ? `${toFaDigits(serverDiag?.activeDtnBundles ?? localRelay.serverDtnBundles)} بسته پایدار`
                    : 'آفلاین'
                }
              />
              <LinkBadge
                name="رله MQTT"
                active={relayStatus.connected}
                detail={relayStatus.connected ? `${toFaDigits(relayStatus.connectedBrokers.length)} بروکر` : 'قطع'}
              />
              <LinkBadge
                name="رله Nostr"
                active={connectedNostr > 0}
                detail={`${toFaDigits(connectedNostr)} متصل`}
              />
            </div>
          </div>

          {/* Native platform honesty badge */}
          <div
            className="rounded-2xl border p-3 flex items-start gap-2.5"
            style={{ borderColor: 'var(--tg-border)' }}
          >
            <Smartphone size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--tg-accent)' }} />
            <div className="space-y-0.5">
              <div className="font-bold">
                محیط اجرا: {caps.runtime === 'android-native' ? 'اندروید بومی (Native APK)' : 'مرورگر وب / PWA'}
              </div>
              <div className="opacity-75 leading-relaxed">
                ذخیره‌سازی دائمی DTN مرورگر: {caps.persistentIndexedDb ? 'IndexedDB فعال' : 'حافظه موقت'} ·
                رله سرور: {serverDiag?.engine === 'sqlite-wal' ? 'SQLite WAL پایدار (ضدری‌استارت)' : 'در دسترس نیست'} ·
                کدهای Kotlin بومی BLE، Wi-Fi Direct، Keystore و Foreground Service در پوشه android-native قرار دارند.
              </div>
            </div>
          </div>

          {/* Discovered Nodes & Hop Distance */}
          {(meshStatus.peers.length > 0 || (localRelay?.nodes.length || 0) > 0 || nearbyPeers.length > 0) && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="font-bold">گره‌ها و دستگاه‌های شناسایی‌شده</div>
              <div className="space-y-1.5">
                {meshStatus.peers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <span className="font-mono text-[11px]">{p.id.slice(0, 10)}</span>
                    <span className="opacity-75">WebRTC BTP</span>
                    <span className="font-bold">{p.state === 'connected' ? 'متصل' : p.state}</span>
                  </div>
                ))}
                {(localRelay?.nodes || []).map((n) => (
                  <div
                    key={n.nodeId}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <span className="font-mono text-[11px]">{n.nodeId}</span>
                    <span className="opacity-75">
                      {n.medium} · {toFaDigits(n.lastHopDistance)} جهش
                    </span>
                    <span className="font-bold">
                      {n.lastRttMs ? `${toFaDigits(n.lastRttMs)}ms` : 'فعال'}
                    </span>
                  </div>
                ))}
                {nearbyPeers.map((np) => (
                  <div
                    key={np.tabId}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <span className="font-mono text-[11px]">{np.tabId.slice(0, 8)}</span>
                    <span className="opacity-75">{np.medium} · {toFaDigits(np.signalDbm)} dBm</span>
                    <span className="font-bold">نزدیک</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Persistent SQLite Server Relay Stats */}
          {serverDiag?.ok && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="flex items-center gap-2 font-bold">
                <Database size={15} style={{ color: 'var(--tg-accent)' }} />
                <span>آمار رله پایدار سرور (SQLite WAL)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 opacity-90">
                <div>بسته‌های DTN: <strong>{toFaDigits(serverDiag.activeDtnBundles || 0)}</strong></div>
                <div>حجم DTN: <strong>{formatBytesFa(serverDiag.dtnStorageBytes || 0)}</strong></div>
                <div>پاکت‌های صندوق: <strong>{toFaDigits(serverDiag.persistedEnvelopes || 0)}</strong></div>
                <div>بسته‌های ردشده: <strong>{toFaDigits(serverDiag.bundlesRejected || 0)}</strong></div>
              </div>
            </div>
          )}

          {/* Resumable File Transfers */}
          {transfers.length > 0 && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="font-bold">انتقال‌های فایل قابل‌ادامه</div>
              <div className="space-y-2">
                {transfers.slice(0, 6).map((cp) => {
                  const pct = getTransferProgressPercent(cp);
                  return (
                    <div key={cp.transferId} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-mono">{cp.transferId.slice(0, 12)} ({ROUTE_LABELS[cp.medium]})</span>
                        <span>{toFaDigits(pct)}٪ · {cp.status}</span>
                      </div>
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--tg-border)' }}>
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: 'var(--tg-accent)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Hybrid Failover Attempts */}
          {attempts.length > 0 && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="font-bold">تلاش‌های مسیر جایگزین (Failover)</div>
              <div className="space-y-1">
                {attempts.map((a, i) => (
                  <div key={`${a.envelopeId}-${i}`} className="flex items-center justify-between gap-2 text-[11px] opacity-85">
                    <span className="font-mono">{a.envelopeId.slice(0, 10)}</span>
                    <span>
                      {a.route}
                      {a.fallbackFrom ? ` ← جایگزین ${a.fallbackFrom}` : ''}
                    </span>
                    <span className={a.ok ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                      {a.ok ? 'موفق' : a.reason || 'ناموفق'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Persistent Outbox Queue */}
          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="font-bold">صف پیام‌های ارسال‌نشده ({toFaDigits(outbox.length)})</div>
            {outbox.length === 0 ? (
              <div className="opacity-60">صف ارسال خالی است.</div>
            ) : (
              <div className="space-y-1.5">
                {outbox.slice(0, 10).map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[11px]"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <span className="font-mono">{item.envelopeId.slice(0, 10)}</span>
                    <span>تلاش: {toFaDigits(item.retryCount)}</span>
                    <span>{item.lastAttemptAt ? formatTimeFa(item.lastAttemptAt) : 'در انتظار'}</span>
                    <span className="font-bold">{item.status}</span>
                    {item.lastError && <span className="text-rose-500">{item.lastError}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Route Log (Zero Plaintext) */}
          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="flex items-center gap-2 font-bold">
              <Route size={15} style={{ color: 'var(--tg-accent)' }} />
              <span>آخرین مسیرهای ثبت‌شده (بدون متن پیام)</span>
            </div>
            {recentEntries.length === 0 ? (
              <div className="opacity-60">هنوز رویدادی ثبت نشده است.</div>
            ) : (
              <div className="space-y-1">
                {recentEntries.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded-lg border text-[11px]"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <span className="font-mono opacity-70">{formatTimeFa(r.ts)}</span>
                    <span>{ROUTE_LABELS[r.route]}</span>
                    {r.hops !== undefined && <span>{toFaDigits(r.hops)} جهش</span>}
                    <span className="font-bold">{OUTCOME_LABELS[r.outcome]}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-2xl border p-3 space-y-1" style={{ borderColor: 'var(--tg-border)' }}>
      <div className="flex items-center gap-1.5 opacity-70 text-[11px]">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-sm font-bold truncate">{value}</div>
    </div>
  );
}

function LinkBadge({ name, active, detail }: { name: string; active: boolean; detail: string }) {
  return (
    <div className="rounded-xl border p-2.5 space-y-0.5" style={{ borderColor: 'var(--tg-border)' }}>
      <div className="flex items-center justify-between gap-1 font-bold text-[11px]">
        <span className="truncate">{name}</span>
        <span className={active ? 'text-emerald-500' : 'opacity-40'}>●</span>
      </div>
      <div className="text-[10px] opacity-75 truncate">{detail}</div>
    </div>
  );
}
