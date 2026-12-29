import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Battery,
  BatteryCharging,
  Bluetooth,
  HardDrive,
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
import type { PoolRelayStatus } from '../core/nostrRelay';
import { getMeshPlatformCapabilities, type NativeMeshStats } from '../core/native';
import { getTransferProgressPercent, type PersistentDtnManager } from '../core/persistentDtn';
import { OUTCOME_LABELS, ROUTE_LABELS, subscribeRouteLog, type RouteLogEntry } from '../core/routeLog';
import type { RelayConnectionSnapshot } from '../core/mqttRelay';
import type { NearbyPeerAnnouncement } from '../core/types';

interface BatteryInfo {
  supported: boolean;
  levelPct?: number;
  charging?: boolean;
}

function metricKey(entry: RouteLogEntry): string {
  return `${entry.windowStart}-${entry.route}-${entry.direction}-${entry.outcome}-${entry.errorCode}-${entry.sizeBucket}-${entry.count}`;
}

/**
 * Privacy-safe Mesh Diagnostics bottom sheet.
 * Displays ONLY aggregate transport metrics & radio states (zero plaintext, zero MAC/IP/RSSI, zero user/message IDs).
 */
export function MeshDiagnosticsSheet({
  open,
  onClose,
  meshStatus,
  nativeStats,
  bluetoothStatus,
  poolStatus,
  relayStatus,
  nearbyPeers,
  dtnManager,
  hybridCoordinator,
}: {
  open: boolean;
  onClose: () => void;
  meshStatus: MeshSnapshot;
  nativeStats: NativeMeshStats | null;
  bluetoothStatus: BluetoothMeshSnapshot | null;
  poolStatus: PoolRelayStatus[];
  relayStatus: RelayConnectionSnapshot;
  nearbyPeers: NearbyPeerAnnouncement[];
  dtnManager: PersistentDtnManager;
  hybridCoordinator: HybridTransportCoordinator;
}) {
  const [routeLog, setRouteLog] = useState<RouteLogEntry[]>([]);
  const [battery, setBattery] = useState<BatteryInfo>({ supported: false });
  const [, setTick] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const caps = getMeshPlatformCapabilities();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const unsubLog = subscribeRouteLog((entries) => {
      if (!cancelled) setRouteLog(entries);
    });
    const unsubDtn = dtnManager.subscribe(() => {
      if (!cancelled) setTick((t) => t + 1);
    });
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    if (nav.getBattery) {
      void nav.getBattery().then((b) => {
        if (!cancelled) setBattery({ supported: true, levelPct: Math.round(b.level * 100), charging: b.charging });
      }).catch(() => {});
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      unsubLog();
      unsubDtn();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, dtnManager]);

  if (!open) return null;

  const outbox = dtnManager.listOutbox();
  const transfers = dtnManager.listTransfers();
  const dtnCounts = dtnManager.counts();
  const attempts = hybridCoordinator.getAttemptHistory().slice(0, 12);
  const duplicatesBlocked = hybridCoordinator.getDuplicatesBlocked();
  const nativePeerTotal = nativeStats?.connected ?? 0;
  const totalDiscovered =
    meshStatus.peers.filter((p) => p.state === 'connected').length +
    nearbyPeers.length +
    nativePeerTotal +
    (bluetoothStatus?.connected ? 1 : 0);

  const connectedNostr = poolStatus.filter((r) => r.connected).length;

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center" dir="rtl" style={{ backgroundColor: 'rgba(0,0,0,0.58)' }} onClick={onClose}>
      <section
        className="w-full max-w-3xl max-h-[86vh] rounded-t-3xl border-t border-x flex flex-col overflow-hidden shadow-2xl anim-modal"
        style={{ backgroundColor: 'var(--tg-modal-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' }}
        onClick={(e) => e.stopPropagation()}
        aria-label="پنل عیب‌یابی شبکه مش"
      >
        <div className="flex flex-col items-center pt-2.5 pb-1">
          <div className="w-12 h-1.5 rounded-full opacity-40" style={{ backgroundColor: 'var(--tg-text)' }} />
        </div>

        <header className="px-5 py-3 border-b flex items-center justify-between gap-3" style={{ borderColor: 'var(--tg-border)' }}>
          <div className="flex items-center gap-2.5 min-w-0">
            <Activity size={19} style={{ color: 'var(--tg-accent)' }} />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">عیب‌یابی رادیوها و مسیرهای مش</h2>
              <p className="text-[11px] opacity-70 truncate">متریک‌های تجمیعی امن · بدون متن پیام، کلید، آدرس MAC یا IP</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl border cursor-pointer" style={{ borderColor: 'var(--tg-border)' }} aria-label="بستن">
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <StatCard icon={<Wifi size={15} />} label="همتاهای نزدیک فعال" value={toFaDigits(totalDiscovered)} />
            <StatCard icon={<HardDrive size={15} />} label="صف / حمل ۷۲ ساعته" value={`${toFaDigits(dtnCounts.outbox)} / ${toFaDigits((nativeStats?.storedFrames ?? 0) + dtnCounts.bundles)}`} />
            <StatCard icon={<ShieldCheck size={15} />} label="تکراری مسدودشده" value={toFaDigits(duplicatesBlocked)} />
            <StatCard
              icon={battery.charging ? <BatteryCharging size={15} /> : <Battery size={15} />}
              label="وضعیت باتری"
              value={battery.supported && battery.levelPct !== undefined ? `${toFaDigits(battery.levelPct)}٪${battery.charging ? ' (شارژ)' : ''}` : 'نامشخص'}
            />
          </div>

          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="flex items-center gap-2 font-bold">
              <Bluetooth size={15} style={{ color: 'var(--tg-accent)' }} />
              <span>ماتریس رادیوها و رله‌های واقعی</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <LinkBadge
                name="Nearby (P2P_CLUSTER)"
                active={(nativeStats?.nearbyPeers ?? 0) > 0}
                detail={caps.nativeNearby ? `${toFaDigits(nativeStats?.nearbyPeers ?? 0)} همتا` : 'مخصوص APK اندروید'}
              />
              <LinkBadge
                name="بلوتوث BLE GATT"
                active={Boolean(bluetoothStatus?.connected) || (nativeStats?.blePeers ?? 0) > 0}
                detail={
                  caps.nativeBle
                    ? `${toFaDigits(nativeStats?.blePeers ?? 0)} همتا (بیکن چرخشی)`
                    : bluetoothStatus?.connected
                      ? `متصل (${toFaDigits(bluetoothStatus.txChunks)}/${toFaDigits(bluetoothStatus.rxChunks)})`
                      : caps.webBluetooth ? 'آماده اتصال دستی' : 'نیاز به Chrome یا APK'
                }
              />
              <LinkBadge
                name="هات‌اسپات / LAN بومی"
                active={(nativeStats?.lanPeers ?? 0) > 0}
                detail={caps.nativeLan ? `${toFaDigits(nativeStats?.lanPeers ?? 0)} همتا (UDP/TCP)` : 'مخصوص APK اندروید'}
              />
              <LinkBadge
                name="Wi-Fi Direct (P2P)"
                active={(nativeStats?.wifiDirectPeers ?? 0) > 0}
                detail={caps.nativeWifiDirect ? `${toFaDigits(nativeStats?.wifiDirectPeers ?? 0)} همتا` : 'مخصوص APK اندروید'}
              />
              <LinkBadge
                name="WebRTC LAN"
                active={meshStatus.peers.some((p) => p.state === 'connected')}
                detail={`${toFaDigits(meshStatus.peers.filter((p) => p.state === 'connected').length)} همتا متصل`}
              />
              <LinkBadge
                name="رله‌های MQTT + Nostr"
                active={relayStatus.connected || connectedNostr > 0}
                detail={`${toFaDigits(relayStatus.connectedBrokers.length)} MQTT · ${toFaDigits(connectedNostr)} Nostr`}
              />
            </div>
          </div>

          <div className="rounded-2xl border p-3 flex items-start gap-2.5" style={{ borderColor: 'var(--tg-border)' }}>
            <Smartphone size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--tg-accent)' }} />
            <div className="space-y-0.5">
              <div className="font-bold">محیط اجرا: {caps.runtime === 'android-native' ? 'اندروید بومی (چندرادیویی بدون نیاز به اینترنت)' : 'مرورگر وب / PWA'}</div>
              <div className="opacity-75 leading-relaxed">
                ذخیره دائمی DTN: {caps.persistentIndexedDb ? 'IndexedDB فعال' : 'حافظه موقت'} ·
                حامل ۷۲ ساعته روی گوشی: {caps.runtime === 'android-native' ? `${toFaDigits(nativeStats?.storedFrames ?? 0)} بستهٔ رمزشده` : 'فعال در APK'}
              </div>
            </div>
          </div>

          {transfers.length > 0 && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="font-bold">انتقال‌های فایل قابل‌ادامه</div>
              <div className="space-y-2">
                {transfers.slice(0, 6).map((cp, idx) => {
                  const pct = getTransferProgressPercent(cp);
                  return (
                    <div key={`${cp.medium}-${idx}`} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span>{ROUTE_LABELS[cp.medium]}</span>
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

          {attempts.length > 0 && (
            <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
              <div className="font-bold">تلاش‌های مسیر جایگزین (Failover)</div>
              <div className="space-y-1">
                {attempts.map((a, i) => (
                  <div key={`${a.ts}-${a.route}-${i}`} className="flex items-center justify-between gap-2 text-[11px] opacity-85">
                    <span>{a.profile}</span>
                    <span>{a.route}{a.fallbackFrom ? ` ← جایگزین ${a.fallbackFrom}` : ''}</span>
                    <span className={a.ok ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>{a.ok ? 'موفق' : a.reason || 'ناموفق'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="font-bold">صف پیام‌های منتظر رسید ({toFaDigits(outbox.length)})</div>
            {outbox.length === 0 ? (
              <div className="opacity-60">صف ارسال خالی است.</div>
            ) : (
              <div className="space-y-1.5">
                {outbox.slice(0, 8).map((item, idx) => (
                  <div key={`out-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[11px]" style={{ borderColor: 'var(--tg-border)' }}>
                    <span>تلاش: {toFaDigits(item.retryCount)}</span>
                    <span>{formatBytesFa(item.sizeBytes)}</span>
                    <span>{item.lastAttemptAt ? formatTimeFa(item.lastAttemptAt) : 'در انتظار'}</span>
                    <span className="font-bold">{item.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border p-3.5 space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
            <div className="flex items-center gap-2 font-bold">
              <Route size={15} style={{ color: 'var(--tg-accent)' }} />
              <span>آخرین متریک‌های تجمیعی مسیر</span>
            </div>
            {routeLog.length === 0 ? (
              <div className="opacity-60">هنوز متریکی ثبت نشده است.</div>
            ) : (
              <div className="space-y-1">
                {routeLog.slice(0, 16).map((r) => (
                  <div key={metricKey(r)} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded-lg border text-[11px]" style={{ borderColor: 'var(--tg-border)' }}>
                    <span className="font-mono opacity-70">{formatTimeFa(r.windowStart)}</span>
                    <span>{ROUTE_LABELS[r.route]}</span>
                    <span>جهش: {r.hopBucket} · {toFaDigits(r.count)}×</span>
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
      <div className="flex items-center gap-1.5 opacity-70 text-[11px]">{icon}<span className="truncate">{label}</span></div>
      <div className="text-base font-extrabold tabular-nums">{value}</div>
    </div>
  );
}

function LinkBadge({ name, active, detail }: { name: string; active: boolean; detail: string }) {
  return (
    <div className="rounded-xl border px-2.5 py-2 space-y-0.5" style={{ borderColor: 'var(--tg-border)' }}>
      <div className="flex items-center justify-between gap-1.5">
        <span className="font-bold truncate">{name}</span>
        <span className={`pas-live-dot ${active ? 'is-live' : ''}`} />
      </div>
      <div className="text-[11px] opacity-75 truncate">{detail}</div>
    </div>
  );
}
