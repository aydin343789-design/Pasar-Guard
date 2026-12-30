import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  ArrowDownToLine,
  BatteryCharging,
  Bluetooth,
  ClipboardPaste,
  Copy,
  FlaskConical,
  HardDrive,
  Link2,
  LoaderCircle,
  MessageCircle,
  Network,
  PackageCheck,
  QrCode,
  Radio,
  RefreshCw,
  Route,
  ScrollText,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type { BluetoothMeshSnapshot } from '../core/bluetoothMesh';
import { BTP_MAX_FRAME_BYTES } from '../core/btpFraming';
import type { DtnBundleManifest } from '../core/dtnBundle';
import { formatBytesFa, formatTimeFa, toFaDigits } from '../core/encoding';
import type { HybridTransportCoordinator } from '../core/hybridTransport';
import type { LanMesh, MeshSnapshot } from '../core/lanMesh';
import { MESH_MAX_HOP_LIMIT, type MeshNodeEntry, type TracerouteResult } from '../core/meshRouter';
import { getMeshPlatformCapabilities, type NativeMeshStats } from '../core/native';
import { getTransferProgressPercent, type PersistentDtnManager } from '../core/persistentDtn';
import { ROUTE_LABELS } from '../core/routeLog';
import type { ContactCard } from '../core/types';
import { Avatar } from './Avatar';

type MeshTab = 'radios' | 'longrange' | 'dtn' | 'tools';

export function MeshPanel({
  open,
  controller,
  snapshot,
  nativeActive = false,
  nativePeers = 0,
  nativeStats = null,
  bluetoothStatus = null,
  hopLimit = 3,
  ephemeralNodeTag,
  meshNodes = [],
  traces = [],
  dtnBundles = [],
  dtnManager,
  hybridCoordinator,
  waiting = 0,
  only,
  forward,
  initialCode,
  onOnly,
  onForward,
  onHopLimit = () => {},
  onRotateMeshId = () => {},
  onFlushNativeMesh = () => {},
  onRequestMeshPermissions = () => {},
  onFlushOutbox = () => {},
  onSyncDtn = () => {},
  onDeleteDtn = () => {},
  onTraceroute = () => {},
  onConnectBluetooth = () => {},
  onDisconnectBluetooth = () => {},
  onOpenRelays = () => {},
  onOpenRouteLog = () => {},
  onOpenDiagnostics = () => {},
  onOpenSecurityLab = () => {},
  onOpenManualPacket = () => {},
  onClose,
  onContact,
  notify,
}: {
  open: boolean;
  controller: LanMesh | null;
  snapshot: MeshSnapshot;
  nativeActive?: boolean;
  nativePeers?: number;
  nativeStats?: NativeMeshStats | null;
  bluetoothStatus?: BluetoothMeshSnapshot | null;
  hopLimit?: number;
  ephemeralNodeTag?: string;
  meshNodes?: MeshNodeEntry[];
  traces?: TracerouteResult[];
  dtnBundles?: DtnBundleManifest[];
  dtnManager?: PersistentDtnManager;
  hybridCoordinator?: HybridTransportCoordinator;
  waiting?: number;
  only: boolean;
  forward: boolean;
  initialCode: string;
  onOnly: (value: boolean) => void;
  onForward: (value: boolean) => void;
  onHopLimit?: (hops: number) => void;
  onRotateMeshId?: () => void;
  onFlushNativeMesh?: () => void;
  onRequestMeshPermissions?: () => void;
  onFlushOutbox?: () => void;
  onSyncDtn?: () => void;
  onDeleteDtn?: (id: string) => void;
  onTraceroute?: (targetNodeId?: string) => void;
  onConnectBluetooth?: () => void;
  onDisconnectBluetooth?: () => void;
  onOpenRelays?: () => void;
  onOpenRouteLog?: () => void;
  onOpenDiagnostics?: () => void;
  onOpenSecurityLab?: () => void;
  onOpenManualPacket?: () => void;
  onClose: () => void;
  onContact: (contact: ContactCard) => void;
  notify: (message: string) => void;
}) {
  const [tab, setTab] = useState<MeshTab>('radios');
  const [input, setInput] = useState('');
  const [issued, setIssued] = useState<{ token: string; kind: 'offer' | 'answer' } | null>(null);
  const [qr, setQr] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [traceTarget, setTraceTarget] = useState('');
  const [, setTick] = useState(0);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const caps = getMeshPlatformCapabilities();
  const webrtcConnected = snapshot.peers.filter((peer) => peer.state === 'connected');
  const nativeCount = nativeStats?.connected ?? nativePeers;
  const connectedCount = nativeCount + webrtcConnected.length + (bluetoothStatus?.connected ? 1 : 0);

  useEffect(() => {
    if (initialCode) {
      setInput(initialCode);
      setTab('radios');
    }
  }, [initialCode]);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', close);
    const unsubDtn = dtnManager?.subscribe(() => setTick((n) => n + 1));
    return () => {
      window.removeEventListener('keydown', close);
      unsubDtn?.();
    };
  }, [open, dtnManager]);

  useEffect(() => {
    setQr('');
    if (!showQr || !issued) return;
    let alive = true;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = `mesh=${issued.token}`;
    QRCode.toDataURL(url.toString(), { width: 340, margin: 4, errorCorrectionLevel: 'L' }).then((src) => {
      if (alive) setQr(src);
    }).catch(() => { if (alive) setError('کد برای QR طولانی است. آن را کپی کنید یا به صورت فایل بفرستید.'); });
    return () => { alive = false; };
  }, [issued, showQr]);

  if (!open) return null;

  const action = async (create: boolean) => {
    if (!controller || working) return;
    setWorking(true);
    setError('');
    setShowQr(false);
    if (create) setIssued(null);
    try {
      if (create) setIssued({ token: await controller.offer(), kind: 'offer' });
      else {
        const response = await controller.applyCode(input);
        setInput('');
        if (response.type === 'answer') setIssued({ token: response.token, kind: 'answer' });
        else { setIssued(null); notify('پاسخ ثبت شد. منتظر برقراری اتصال بمانید.'); }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'اتصال انجام نشد. دوباره تلاش کنید.'); }
    finally { setWorking(false); }
  };

  const outbox = dtnManager?.listOutbox() || [];
  const transfers = dtnManager?.listTransfers() || [];
  const attempts = hybridCoordinator?.getAttemptHistory().slice(0, 10) || [];
  const duplicatesBlocked = hybridCoordinator?.getDuplicatesBlocked() || 0;

  const tabBtn = (id: MeshTab, label: string, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`pas-btn pas-btn-small whitespace-nowrap shrink-0 ${tab === id ? 'is-active' : ''}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="pas-overlay" onClick={onClose}>
      <section className="pas-dialog mesh-dialog anim-modal" role="dialog" aria-modal="true" aria-labelledby="mesh-title" onClick={(e) => e.stopPropagation()}>
        <header className="pas-dialog-head">
          <div className="pas-icon-title">
            <Network size={21} />
            <div>
              <h2 id="mesh-title">شبکهٔ مش</h2>
              <p>ارتباط آفلاین چندرادیویی، چندجهشه و برد بلند</p>
            </div>
          </div>
          <button type="button" className="pas-icon" onClick={onClose} aria-label="بستن شبکه مش"><X size={20} /></button>
        </header>

        <div className="px-4 pt-2 pb-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b" style={{ borderColor: 'var(--pas-line)' }} role="tablist" aria-label="بخش‌های شبکه مش">
          {tabBtn('radios', 'رادیو و همتاها', <Radio size={14} />)}
          {tabBtn('longrange', 'برد بلند و جهش', <Route size={14} />)}
          {tabBtn('dtn', `صندوق DTN (${toFaDigits(outbox.length + dtnBundles.length)})`, <HardDrive size={14} />)}
          {tabBtn('tools', 'ابزارهای آفلاین', <Activity size={14} />)}
        </div>

        <div className="pas-dialog-body mesh-body">
          <div className="mesh-state">
            <div className="mesh-orbit"><Radio size={21} /></div>
            <div>
              <strong>
                {connectedCount
                  ? `${toFaDigits(connectedCount)} همتا در مسیرهای محلی متصل`
                  : nativeActive
                    ? 'کشف خودکار همتاهای Nearby فعال است'
                    : snapshot.pending
                      ? 'در انتظار تکمیل اتصال محلی'
                      : 'آمادهٔ اتصال آفلاین و چندجهشه'}
              </strong>
              <p>
                {nativeActive
                  ? 'Nearby Connections از رادیوهای در دسترس اندروید استفاده می‌کند. مسیرهای مستقل BLE GATT و Wi‑Fi Direct هنوز جداگانه پیاده‌سازی و تأیید نشده‌اند؛ ارسال فقط پس از احراز هویت همتای مورداعتماد انجام می‌شود.'
                  : 'می‌توانید با بلوتوث، هات‌اسپات، وای‌فای مشترک (WebRTC) یا کد دستی بدون اینترنت پیام بفرستید.'}
              </p>
            </div>
            <span className={connectedCount ? 'pas-live-dot is-live' : 'pas-live-dot'} />
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button type="button" className="pas-btn pas-btn-small" onClick={onOpenRouteLog}><ScrollText size={14} /> لاگ مسیر</button>
            <button type="button" className="pas-btn pas-btn-small" onClick={onOpenRelays}><Radio size={14} /> رله‌ها</button>
            <button type="button" className="pas-btn pas-btn-small" onClick={onOpenDiagnostics}><Activity size={14} /> عیب‌یابی</button>
          </div>

          {waiting > 0 && (
            <div className="mesh-codebox" role="status">
              <div className="flex items-center justify-between gap-2">
                <strong>{toFaDigits(waiting)} پیام در صف آفلاین</strong>
                <button type="button" className="pas-btn pas-btn-small pas-btn-primary" onClick={onFlushOutbox}>
                  <RefreshCw size={13} /> ارسال الان
                </button>
              </div>
              <p>تا ۱۴ روز نگه داشته می‌شود و به‌محض باز شدن هر مسیر آفلاین یا رله، خودکار ارسال و با رسید امضاشده بسته می‌شود.</p>
            </div>
          )}

          {tab === 'radios' && (
            <>
              {(nativeActive || caps.runtime === 'android-native') && (
                <div className="mesh-codebox space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <strong>مش چندرادیویی اندروید (حمل‌ونقل ۷۲ ساعته)</strong>
                    <span className="text-[11px] font-bold" style={{ color: 'var(--tg-green)' }}>
                      {toFaDigits(nativeStats?.storedFrames ?? 0)} بستهٔ ذخیره‌شده
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <RadioTile label="Nearby · همتای احرازشده" count={nativeStats?.nearbyPeers ?? nativePeers} />
                    <RadioTile label="BLE GATT مستقل · در دست توسعه" count={nativeStats?.blePeers ?? 0} />
                    <RadioTile label="هات‌اسپات / LAN بومی" count={nativeStats?.lanPeers ?? 0} />
                    <RadioTile label="Wi‑Fi Direct مستقل · در دست توسعه" count={nativeStats?.wifiDirectPeers ?? 0} />
                  </div>
                  <p className="text-[11px] opacity-80 leading-relaxed">
                    برای <strong>برد بلند بدون اینترنت و سیم‌کارت</strong> (۵۰ تا ۱۵۰+ متر در فضای باز): روی یک گوشی <strong>هات‌اسپات وای‌فای</strong> را روشن کنید و بقیه به آن وصل شوند — پیام‌ها و فایل‌ها خودکار و رمزنگاری‌شده بدون نیاز به کد ردوبدل می‌شوند. هر گوشی بسته را تا ۷۲ ساعت برای گوشی‌های بعدی می‌برد.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className="pas-btn pas-btn-small pas-btn-primary" onClick={onFlushNativeMesh}>
                      <RefreshCw size={13} /> همگام‌سازی فوری رادیوها
                    </button>
                    <button type="button" className="pas-btn pas-btn-small" onClick={onRequestMeshPermissions}>
                      <BatteryCharging size={13} /> مجوز رادیو و باتری
                    </button>
                  </div>
                </div>
              )}

              {/* Direct Web Bluetooth LE GATT */}
              <div className="mesh-codebox space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold">
                    <Bluetooth size={15} style={{ color: bluetoothStatus?.connected ? 'var(--tg-green)' : 'var(--tg-accent)' }} />
                    <span>بلوتوث مستقیم (BLE GATT · 0xFE99)</span>
                  </div>
                  <span className="text-[11px]" style={{ color: bluetoothStatus?.connected ? 'var(--tg-green)' : 'var(--pas-quiet)' }}>
                    {bluetoothStatus?.connected ? 'متصل' : bluetoothStatus?.connecting ? 'در حال اتصال…' : bluetoothStatus?.supported ? 'آماده' : 'مخصوص Chrome / APK'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="tabular-nums opacity-75">
                    قطعات ۱۸۰ بایتی · ارسال: {toFaDigits(bluetoothStatus?.txChunks || 0)} · دریافت: {toFaDigits(bluetoothStatus?.rxChunks || 0)}
                  </span>
                  {bluetoothStatus?.connected ? (
                    <button type="button" className="pas-btn pas-btn-small" onClick={onDisconnectBluetooth}>قطع بلوتوث</button>
                  ) : (
                    <button
                      type="button"
                      className="pas-btn pas-btn-small pas-btn-primary"
                      disabled={!bluetoothStatus?.supported || bluetoothStatus?.connecting}
                      onClick={onConnectBluetooth}
                    >
                      <Bluetooth size={13} /> اتصال بلوتوث
                    </button>
                  )}
                </div>
                {bluetoothStatus?.lastError && <p className="pas-error">{bluetoothStatus.lastError}</p>}
              </div>

              {/* WebRTC LAN / Hotspot Manual Pairing */}
              <div className="mesh-steps">
                <div><span>۱</span><p>روی دستگاه اول «ساخت کد اتصال» را بزنید (روی وای‌فای یا هات‌اسپات مشترک بدون اینترنت کار می‌کند).</p></div>
                <div><span>۲</span><p>کد را روی دستگاه دوم وارد کنید و کد پاسخ را بگیرید.</p></div>
                <div><span>۳</span><p>پاسخ را روی دستگاه اول وارد کنید تا انتقال فایل و پیام باز شود.</p></div>
              </div>
              <button type="button" className="pas-btn pas-btn-primary w-full" disabled={!controller || working} onClick={() => { void action(true); }}>
                {working ? <LoaderCircle className="animate-spin" size={17} /> : <Link2 size={17} />} ساخت کد اتصال
              </button>
              {issued && (
                <div className="mesh-codebox">
                  <div className="flex items-center justify-between gap-2"><strong>{issued.kind === 'offer' ? 'کد دعوت محلی' : 'کد پاسخ برای دستگاه اول'}</strong><small>معتبر تا ۸ دقیقه</small></div>
                  <textarea dir="ltr" rows={2} readOnly value={issued.token} aria-label="کد ساخته‌شده" onFocus={(e) => e.currentTarget.select()} />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => navigator.clipboard.writeText(issued.token).then(() => notify('کد کپی شد.')).catch(() => { setError('کد را از کادر بالا دستی کپی کنید.'); })}><Copy size={15} /> کپی</button>
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => setShowQr((value) => !value)}><QrCode size={15} /> کد تصویری</button>
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => {
                      const url = URL.createObjectURL(new Blob([issued.token], { type: 'text/plain' }));
                      const a = document.createElement('a'); a.href = url; a.download = `pasargad-${issued.kind}.txt`; a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 30_000);
                    }}><ArrowDownToLine size={15} /> فایل کد</button>
                  </div>
                  {showQr && qr && <img className="mesh-qr" src={qr} alt="کد تصویری اتصال مش" />}
                </div>
              )}
              <form className="mesh-pair-form" onSubmit={(e) => { e.preventDefault(); void action(false); }}>
                <label htmlFor="mesh-input">کد دعوت یا پاسخ دستگاه دیگر</label>
                <textarea id="mesh-input" dir="ltr" rows={2} value={input} onChange={(e) => setInput(e.target.value)} placeholder="PGM1.…" maxLength={28_000} />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" className="pas-btn" disabled={!controller || working || !input.trim()}>ثبت کد</button>
                  <button type="button" className="pas-btn" onClick={() => navigator.clipboard.readText().then(setInput).catch(() => setError('کد را در کادر جای‌گذاری کنید.'))}><ClipboardPaste size={15} /> چسباندن</button>
                  <label className="pas-text-button cursor-pointer">ورود فایل<input className="sr-only" type="file" accept=".txt,text/plain" onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file && file.size < 28_000) void file.text().then(setInput); }} /></label>
                </div>
              </form>
              {error && <p className="pas-error" role="alert">{error}</p>}
              {snapshot.transfer && <div className="mesh-progress" role="status"><span>{snapshot.transfer.direction === 'out' ? 'ارسال محلی' : 'دریافت محلی'} · {formatBytesFa(snapshot.transfer.bytes)} از {formatBytesFa(snapshot.transfer.total)}</span><progress value={snapshot.transfer.bytes} max={snapshot.transfer.total} /></div>}
              {snapshot.peers.length > 0 && <div className="mesh-peers" aria-label="دستگاه‌های مش">
                {snapshot.peers.map((peer) => <div key={peer.id} className="mesh-peer"><Avatar name={peer.card.displayName} color={peer.card.avatarColor} size="sm" /><div><strong>{peer.card.displayName}</strong><small>{peer.state === 'connected' ? 'متصل' : peer.state === 'disconnected' ? 'قطع موقت' : 'در حال اتصال'}</small></div>
                  {peer.state === 'connected' && <button type="button" className="pas-icon" aria-label={`گفتگو با ${peer.card.displayName}`} onClick={() => onContact(peer.card)}><MessageCircle size={17} /></button>}
                  <button type="button" className="pas-icon" aria-label={`قطع اتصال ${peer.card.displayName}`} onClick={() => controller?.disconnect(peer.id)}><X size={17} /></button>
                </div>)}
              </div>}

              <label className="mesh-toggle"><span><strong>فقط شبکهٔ محلی</strong><small>رله‌های اینترنتی خاموش می‌شوند؛ پیام فقط از بلوتوث، وای‌فای و هات‌اسپات می‌رود.</small></span><input type="checkbox" checked={only} onChange={(e) => onOnly(e.currentTarget.checked)} /></label>
              <label className="mesh-toggle"><span><strong>حامل پیام دیگران (Store-Carry-Forward)</strong><small>روی گوشی تا ۷۲ ساعت و روی وای‌فای مشترک تا ۴۸ ساعت پیام رمزشدهٔ بقیه را نگه می‌دارد تا به دستشان برسد.</small></span><input type="checkbox" checked={forward} onChange={(e) => onForward(e.currentTarget.checked)} /></label>
            </>
          )}

          {tab === 'longrange' && (
            <div className="space-y-3">
              <div className="mesh-codebox space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong>شناسهٔ چرخشی موقت این دستگاه</strong>
                  <button type="button" className="pas-btn pas-btn-small" onClick={onRotateMeshId}>
                    <RefreshCw size={13} /> چرخش فوری
                  </button>
                </div>
                <div className="text-[11px] font-mono" dir="ltr">
                  Tag: {ephemeralNodeTag}
                  {nativeStats?.ephemeralBeacon ? ` · BLE Beacon: ${nativeStats.ephemeralBeacon}` : ''}
                </div>
                <p className="text-[11px] opacity-75">هر ۱۵ دقیقه خودکار عوض می‌شود تا هیچ شنوندهٔ رادیویی نتواند گوشی شما را ردیابی کند.</p>
              </div>

              <div className="mesh-codebox space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong>سقف جهش چندگوشی (Hop Limit)</strong>
                  <span className="font-bold tabular-nums" style={{ color: 'var(--tg-accent)' }}>{toFaDigits(hopLimit)} از {toFaDigits(MESH_MAX_HOP_LIMIT)} جهش</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onHopLimit(h)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold tabular-nums cursor-pointer ${
                        hopLimit === h ? 'bg-[var(--tg-accent)] text-white' : 'border border-[var(--pas-line)]'
                      }`}
                    >
                      {toFaDigits(h)}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] opacity-75">
                  هر گوشی میانی که پاسارگاد دارد پیام رمزشده را یک جهش جلوتر می‌برد (مطابق سربرگ ۱۶ بایتی Meshtastic تا سقف ۷ جهش). هرچه hop بیشتر باشد، برد غیرمستقیم شبکه گسترده‌تر می‌شود.
                </p>
              </div>

              <form
                className="mesh-codebox space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  onTraceroute(traceTarget.trim() || undefined);
                  notify('درخواست ردیابی مسیر چندجهشه (Traceroute) روی شبکهٔ مش و رله‌ها ارسال شد.');
                }}
              >
                <strong>ردیابی مسیر چندجهشه (Traceroute)</strong>
                <div className="flex items-center gap-2">
                  <input
                    dir="ltr"
                    value={traceTarget}
                    onChange={(e) => setTraceTarget(e.target.value)}
                    placeholder="Node Tag مقصد (خالی = همگانی)"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border text-xs bg-transparent"
                    style={{ borderColor: 'var(--pas-line)' }}
                  />
                  <button type="submit" className="pas-btn pas-btn-primary pas-btn-small shrink-0">
                    <Route size={14} /> ردیابی
                  </button>
                </div>
              </form>

              {traces.length > 0 && (
                <div className="mesh-codebox space-y-2">
                  <strong>گزارش‌های زندهٔ Traceroute</strong>
                  {traces.slice(0, 6).map((tr) => (
                    <div key={tr.requestId} className="p-2 rounded-lg border text-[11px] space-y-1" style={{ borderColor: 'var(--pas-line)' }}>
                      <div className="flex justify-between font-mono" dir="ltr">
                        <span>target: {tr.targetId}</span>
                        <span>{formatTimeFa(tr.completedAt || tr.startedAt)}</span>
                      </div>
                      <div className="font-mono opacity-85" dir="ltr">
                        {tr.forwardPath.map((h) => h.nodeId).join(' → ')}
                        {tr.reversePath.length > 0 ? ` ↺ ${tr.reversePath.map((h) => `${h.nodeId}${h.rttMs ? ` (${h.rttMs}ms)` : ''}`).join(' → ')}` : ' (در انتظار پاسخ…)'}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {meshNodes.length > 0 && (
                <div className="mesh-codebox space-y-1.5">
                  <strong>گره‌های کشف‌شده در این نشست ({toFaDigits(meshNodes.length)})</strong>
                  {meshNodes.slice(0, 10).map((n) => (
                    <div key={n.nodeId} className="flex items-center justify-between text-[11px] py-1 border-b last:border-b-0" style={{ borderColor: 'var(--pas-line)' }}>
                      <span className="font-mono" dir="ltr">{n.nodeId} · {n.medium}</span>
                      <span>{toFaDigits(n.lastHopDistance)} جهش{n.lastRttMs ? ` · ${toFaDigits(n.lastRttMs)}ms` : ''}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mesh-codebox space-y-1.5">
                <div className="flex items-center justify-between">
                  <strong>هماهنگ‌کنندهٔ چندمسیره (Failover)</strong>
                  <span className="text-[11px] opacity-75">بسته تکراری مسدودشده: {toFaDigits(duplicatesBlocked)}</span>
                </div>
                {attempts.length === 0 ? (
                  <p className="text-[11px] opacity-75">با ارسال پیام، مسیر انتخابی و جایگزینی خودکار بین رادیوها اینجا ثبت می‌شود.</p>
                ) : attempts.slice(0, 5).map((a, idx) => (
                  <div key={`${a.ts}-${idx}`} className="flex items-center justify-between text-[11px]">
                    <span>{a.route}{a.fallbackFrom ? ` ← ${a.fallbackFrom}` : ''}</span>
                    <span style={{ color: a.ok ? 'var(--tg-green)' : 'var(--tg-danger)' }}>{a.ok ? 'موفق' : a.reason || 'ناموفق'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'dtn' && (
            <div className="space-y-3">
              <div className="mesh-codebox space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong>صف پیام‌های منتظر رسید ({toFaDigits(outbox.length)})</strong>
                  <button type="button" className="pas-btn pas-btn-small pas-btn-primary" onClick={onFlushOutbox}>
                    <RefreshCw size={13} /> تلاش مجدد
                  </button>
                </div>
                {outbox.length === 0 ? (
                  <p className="text-[11px] opacity-75">صف ارسال خالی است؛ تمام پیام‌های مستقیم تحویل شده‌اند.</p>
                ) : (
                  <div className="space-y-1.5">
                    {outbox.slice(0, 15).map((item) => (
                      <div key={item.id} className="p-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ borderColor: 'var(--pas-line)' }}>
                        <span>{formatBytesFa(item.sizeBytes)} · تلاش {toFaDigits(item.retryCount)}</span>
                        <span>مسیرها: {item.attemptedRoutes.length ? item.attemptedRoutes.join(', ') : 'در صف'}</span>
                        <span className="font-bold">{item.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mesh-codebox space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong>بسته‌های امضاشدهٔ DTN (Serval Rhizome)</strong>
                  <button type="button" className="pas-btn pas-btn-small" onClick={onSyncDtn}>
                    <PackageCheck size={13} /> همگام‌سازی
                  </button>
                </div>
                {dtnBundles.length === 0 ? (
                  <p className="text-[11px] opacity-75">بستهٔ DTN در انتظار همگام‌سازی نیست. هر پیام مش به‌صورت بستهٔ امضاشده در حافظه ذخیره و با گوشی‌های بعدی تبادل می‌شود.</p>
                ) : (
                  <div className="space-y-1.5">
                    {dtnBundles.slice(0, 15).map((m) => (
                      <div key={m.id} className="p-2 rounded-lg border flex items-center justify-between gap-2 text-[11px]" style={{ borderColor: 'var(--pas-line)' }}>
                        <div className="min-w-0">
                          <div className="font-mono truncate" dir="ltr">{m.id.slice(0, 14)}… · v{m.version} · {m.service}</div>
                          <div className="opacity-75">{formatBytesFa(m.size)} · انقضا {formatTimeFa(m.expiresAt)}</div>
                        </div>
                        <button type="button" className="pas-icon" aria-label="حذف بسته DTN" onClick={() => onDeleteDtn(m.id)}><Trash2 size={14} /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {transfers.length > 0 && (
                <div className="mesh-codebox space-y-2">
                  <strong>انتقال‌های فایل قابل‌ادامه</strong>
                  {transfers.slice(0, 6).map((cp) => {
                    const pct = getTransferProgressPercent(cp);
                    return (
                      <div key={cp.transferId} className="space-y-1 text-[11px]">
                        <div className="flex justify-between">
                          <span>{ROUTE_LABELS[cp.medium]}</span>
                          <span>{toFaDigits(pct)}٪</span>
                        </div>
                        <progress value={pct} max={100} className="w-full" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'tools' && (
            <div className="space-y-2.5">
              <div className="mesh-codebox space-y-1.5">
                <div className="flex items-center gap-2 font-bold">
                  <ShieldCheck size={16} style={{ color: 'var(--tg-green)' }} />
                  <span>قاب‌بندی BTP + رمزنگاری انتهابه‌انتها</span>
                </div>
                <p className="text-[11px] opacity-80">
                  سقف قاب جریانی Briar BTP: {toFaDigits(BTP_MAX_FRAME_BYTES)} بایت · ChaCha20-Poly1305 · رسید تحویل Ed25519 · پشتیبانی از APK اندروید و مرورگر (<Smartphone size={12} className="inline" /> {caps.runtime === 'android-native' ? 'اندروید بومی' : 'مرورگر'}).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" className="pas-btn" onClick={() => { onClose(); onOpenManualPacket(); }}>
                  <Wifi size={15} /> بستهٔ دستی / پیامک / QR (GEREH1)
                </button>
                <button type="button" className="pas-btn" onClick={() => { onClose(); onOpenDiagnostics(); }}>
                  <Activity size={15} /> پنل عیب‌یابی رادیوها
                </button>
                <button type="button" className="pas-btn" onClick={() => { onClose(); onOpenSecurityLab(); }}>
                  <FlaskConical size={15} /> آزمایشگاه تست امنیتی
                </button>
                <button type="button" className="pas-btn" onClick={() => { onClose(); onOpenRelays(); }}>
                  <Radio size={15} /> مدیریت رله‌ها ({toFaDigits(waiting)} منتظر)
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function RadioTile({ label, count }: { label: string; count: number }) {
  return (
    <div className="p-2 rounded-lg border flex items-center justify-between gap-2" style={{ borderColor: 'var(--pas-line)' }}>
      <span className="truncate">{label}</span>
      <span className="font-bold tabular-nums" style={{ color: count > 0 ? 'var(--tg-green)' : 'var(--pas-quiet)' }}>
        {toFaDigits(count)}
      </span>
    </div>
  );
}
