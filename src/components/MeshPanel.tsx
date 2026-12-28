import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  ArrowDownToLine,
  Bell,
  Bluetooth,
  ClipboardPaste,
  Copy,
  FlaskConical,
  Link2,
  LoaderCircle,
  MessageCircle,
  Network,
  PackageCheck,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Route,
  ScrollText,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { BluetoothMeshSnapshot } from '../core/bluetoothMesh';
import { BTP_MAX_FRAME_BYTES } from '../core/btpFraming';
import { formatBytesFa, formatTimeFa, toFaDigits } from '../core/encoding';
import type { LanMesh, MeshSnapshot } from '../core/lanMesh';
import type { LocalRelaySnapshot } from '../core/localMeshRelay';
import { MESH_MAX_HOP_LIMIT } from '../core/meshRouter';
import { getMeshPlatformCapabilities } from '../core/native';
import type { NostrPoolSnapshot } from '../core/nostrRelay';
import {
  clearMissedAlerts,
  dispatchLongRangeAlert,
  formatAlertRouteLabel,
  getNotificationDiagnostics,
  markAllMissedAlertsRead,
  readMissedAlerts,
  requestNotificationPermission,
  type MissedOfflineAlert,
} from '../core/notifications';
import type { ContactCard } from '../core/types';
import { Avatar } from './Avatar';

type MeshTab = 'pair' | 'router' | 'dtn' | 'nostr' | 'alerts';

export function MeshPanel({
  open,
  controller,
  snapshot,
  bluetoothStatus,
  localRelay,
  nostrStatus,
  hopLimit,
  only,
  forward,
  initialCode,
  onOnly,
  onForward,
  onConnectBluetooth,
  onDisconnectBluetooth,
  onHopLimit,
  onTraceroute,
  onSyncDtn,
  onDeleteDtn,
  onAddNostrRelay,
  onRemoveNostrRelay,
  onOpenSecurityLab,
  onOpenRouteLog,
  onClose,
  onContact,
  notify,
}: {
  open: boolean;
  controller: LanMesh | null;
  snapshot: MeshSnapshot;
  bluetoothStatus: BluetoothMeshSnapshot | null;
  localRelay: LocalRelaySnapshot | null;
  nostrStatus: NostrPoolSnapshot | null;
  hopLimit: number;
  only: boolean;
  forward: boolean;
  initialCode: string;
  onOnly: (value: boolean) => void;
  onForward: (value: boolean) => void;
  onConnectBluetooth: () => void;
  onDisconnectBluetooth: () => void;
  onHopLimit: (hops: number) => void;
  onTraceroute: (targetNodeId?: string) => void;
  onSyncDtn: () => void;
  onDeleteDtn: (id: string) => void;
  onAddNostrRelay: (url: string) => boolean;
  onRemoveNostrRelay: (url: string) => void;
  onOpenSecurityLab: () => void;
  onOpenRouteLog: () => void;
  onClose: () => void;
  onContact: (contact: ContactCard) => void;
  notify: (message: string) => void;
}) {
  const [tab, setTab] = useState<MeshTab>('pair');
  const [input, setInput] = useState('');
  const [issued, setIssued] = useState<{ token: string; kind: 'offer' | 'answer' } | null>(null);
  const [qr, setQr] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [relayInput, setRelayInput] = useState('');
  const [traceTarget, setTraceTarget] = useState('');
  const [missedAlerts, setMissedAlerts] = useState<MissedOfflineAlert[]>([]);
  const [notifRefresh, setNotifRefresh] = useState(0);
  const connected = snapshot.peers.filter((peer) => peer.state === 'connected');

  useEffect(() => {
    if (open && tab === 'alerts') {
      setMissedAlerts(readMissedAlerts());
    }
  }, [open, tab, notifRefresh]);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (initialCode) {
      setInput(initialCode);
      setTab('pair');
    }
  }, [initialCode]);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  useEffect(() => {
    setQr('');
    if (!showQr || !issued) return;
    let alive = true;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = `mesh=${issued.token}`;
    QRCode.toDataURL(url.toString(), { width: 340, margin: 4, errorCorrectionLevel: 'L' })
      .then((src) => {
        if (alive) setQr(src);
      })
      .catch(() => {
        if (alive) setError('کد برای QR طولانی است. آن را کپی کنید یا به صورت فایل بفرستید.');
      });
    return () => {
      alive = false;
    };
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
        else {
          setIssued(null);
          notify('پاسخ ثبت شد. منتظر برقراری اتصال بمانید.');
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'اتصال انجام نشد. دوباره تلاش کنید.');
    } finally {
      setWorking(false);
    }
  };

  const handleAddNostr = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = relayInput.trim();
    if (!trimmed) return;
    if (onAddNostrRelay(trimmed)) {
      setRelayInput('');
      notify('رله Nostr اضافه شد.');
    } else {
      notify('نشانی باید با wss:// یا ws:// شروع شود.');
    }
  };

  const tabBtnClass = (active: boolean) =>
    `flex-1 min-w-0 px-2 py-2 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
      active
        ? 'bg-[var(--tg-accent)] text-white shadow-sm'
        : 'text-[var(--tg-text-secondary)] hover:bg-[var(--tg-bg-hover)]'
    }`;

  return (
    <div className="pas-overlay" onClick={onClose}>
      <section
        className="pas-dialog mesh-dialog anim-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mesh-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="pas-dialog-head">
          <div className="pas-icon-title">
            <Network size={21} />
            <div>
              <h2 id="mesh-title">شبکهٔ مش و رله‌های غیرمتمرکز</h2>
              <p>BTP (Briar) · DTN (Serval) · Routing (Meshtastic) · Nostr (Zemzeme)</p>
            </div>
          </div>
          <button type="button" className="pas-icon" onClick={onClose} aria-label="بستن شبکه مش">
            <X size={20} />
          </button>
        </header>

        {/* Interactive protocol tabs */}
        <div
          className="px-4 py-2.5 flex items-center gap-1.5 border-b overflow-x-auto no-scrollbar"
          style={{ borderColor: 'var(--tg-border)' }}
        >
          <button type="button" className={tabBtnClass(tab === 'pair')} onClick={() => setTab('pair')}>
            <Radio size={14} /> اتصال محلی
          </button>
          <button type="button" className={tabBtnClass(tab === 'router')} onClick={() => setTab('router')}>
            <Route size={14} /> مسیریابی
          </button>
          <button type="button" className={tabBtnClass(tab === 'dtn')} onClick={() => setTab('dtn')}>
            <PackageCheck size={14} /> DTN ({toFaDigits(localRelay?.localDtnCount || 0)})
          </button>
          <button type="button" className={tabBtnClass(tab === 'nostr')} onClick={() => setTab('nostr')}>
            <Activity size={14} /> Nostr ({toFaDigits(nostrStatus?.connectedRelays || 0)})
          </button>
          <button type="button" className={tabBtnClass(tab === 'alerts')} onClick={() => setTab('alerts')}>
            <Bell size={14} /> اعلان و اندروید
          </button>
        </div>

        <div className="pas-dialog-body mesh-body">
          {/* Shared Briar BTP transport summary + Security Lab shortcut */}
          <div
            className="p-3 rounded-2xl border flex flex-wrap items-center justify-between gap-2 text-[11px]"
            style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck size={16} style={{ color: 'var(--tg-green)' }} className="shrink-0" />
              <div className="min-w-0">
                <div className="font-bold truncate">قاب‌بندی جریانی Briar BTP فعال است</div>
                <div className="opacity-75 tabular-nums">
                  سقف قاب: {toFaDigits(BTP_MAX_FRAME_BYTES)} بایت · ChaCha20-Poly1305 · چرخش دوره کلید
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                className="pas-btn pas-btn-small whitespace-nowrap shrink-0"
                onClick={() => {
                  onClose();
                  onOpenRouteLog();
                }}
              >
                <ScrollText size={14} /> لاگ مسیر
              </button>
              <button
                type="button"
                className="pas-btn pas-btn-small whitespace-nowrap shrink-0"
                onClick={() => {
                  onClose();
                  onOpenSecurityLab();
                }}
              >
                <FlaskConical size={14} /> تست‌ها
              </button>
            </div>
          </div>

          {tab === 'pair' && (
            <>
              {/* Real Bluetooth LE GATT direct offline pairing */}
              <div
                className="p-3 rounded-2xl border space-y-2 text-xs"
                style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    <Bluetooth size={16} style={{ color: bluetoothStatus?.connected ? 'var(--tg-green)' : 'var(--tg-accent)' }} />
                    <span>بلوتوث آفلاین (BLE GATT · بدون اینترنت)</span>
                  </div>
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: bluetoothStatus?.connected ? 'var(--tg-green)' : 'var(--tg-text-secondary)' }}
                  >
                    {bluetoothStatus?.connected
                      ? 'متصل (شناسه موقت BLE)'
                      : bluetoothStatus?.connecting
                      ? 'در حال اتصال…'
                      : bluetoothStatus?.supported
                      ? 'آماده اتصال'
                      : 'پشتیبانی‌نشده در این مرورگر'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                  <span className="tabular-nums">
                    قطعات ۱۸۰ بایتی · ارسال: {toFaDigits(bluetoothStatus?.txChunks || 0)} · دریافت: {toFaDigits(bluetoothStatus?.rxChunks || 0)}
                  </span>
                  {bluetoothStatus?.connected ? (
                    <button type="button" className="pas-btn pas-btn-small" onClick={onDisconnectBluetooth}>
                      قطع بلوتوث
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pas-btn pas-btn-primary pas-btn-small"
                      disabled={!bluetoothStatus?.supported || bluetoothStatus?.connecting}
                      onClick={onConnectBluetooth}
                    >
                      <Bluetooth size={14} /> جستجو و اتصال بلوتوث
                    </button>
                  )}
                </div>
                {bluetoothStatus?.lastError && (
                  <p className="text-[11px]" style={{ color: 'var(--tg-danger)' }}>
                    {bluetoothStatus.lastError}
                  </p>
                )}
              </div>
              <div className="mesh-state">
                <div className="mesh-orbit">
                  <Radio size={21} />
                </div>
                <div>
                  <strong>
                    {connected.length
                      ? `${toFaDigits(connected.length)} دستگاه متصل`
                      : snapshot.pending
                      ? 'در انتظار تکمیل اتصال'
                      : 'برای اتصال محلی آماده است'}
                  </strong>
                  <p>هر دو دستگاه به یک وای‌فای یا هات‌اسپات وصل باشند.</p>
                </div>
                <span className={connected.length ? 'pas-live-dot is-live' : 'pas-live-dot'} />
              </div>

              <div className="mesh-steps">
                <div><span>۱</span><p>روی دستگاه اول «ساخت کد اتصال» را بزنید.</p></div>
                <div><span>۲</span><p>کد را روی دستگاه دوم وارد کنید و کد پاسخ را بگیرید.</p></div>
                <div><span>۳</span><p>پاسخ را روی دستگاه اول وارد کنید تا مسیر باز شود.</p></div>
              </div>

              <button
                type="button"
                className="pas-btn pas-btn-primary w-full"
                disabled={!controller || working}
                onClick={() => {
                  void action(true);
                }}
              >
                {working ? <LoaderCircle className="animate-spin" size={17} /> : <Link2 size={17} />} ساخت کد اتصال
              </button>

              {issued && (
                <div className="mesh-codebox">
                  <div className="flex items-center justify-between gap-2">
                    <strong>{issued.kind === 'offer' ? 'کد دعوت محلی' : 'کد پاسخ برای دستگاه اول'}</strong>
                    <small>معتبر تا ۸ دقیقه</small>
                  </div>
                  <textarea
                    dir="ltr"
                    rows={2}
                    readOnly
                    value={issued.token}
                    aria-label="کد ساخته‌شده"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="pas-btn pas-btn-small"
                      onClick={() =>
                        navigator.clipboard
                          .writeText(issued.token)
                          .then(() => notify('کد کپی شد.'))
                          .catch(() => {
                            setError('کد را از کادر بالا دستی کپی کنید.');
                          })
                      }
                    >
                      <Copy size={15} /> کپی
                    </button>
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => setShowQr((value) => !value)}>
                      <QrCode size={15} /> کد تصویری
                    </button>
                    <button
                      type="button"
                      className="pas-btn pas-btn-small"
                      onClick={() => {
                        const url = URL.createObjectURL(new Blob([issued.token], { type: 'text/plain' }));
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `pasargad-${issued.kind}.txt`;
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 30_000);
                      }}
                    >
                      <ArrowDownToLine size={15} /> فایل کد
                    </button>
                  </div>
                  {showQr && qr && <img className="mesh-qr" src={qr} alt="کد تصویری اتصال مش" />}
                </div>
              )}

              <form
                className="mesh-pair-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(false);
                }}
              >
                <label htmlFor="mesh-input">کد دعوت یا پاسخ دستگاه دیگر</label>
                <textarea
                  id="mesh-input"
                  dir="ltr"
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="PGM1.…"
                  maxLength={28_000}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" className="pas-btn" disabled={!controller || working || !input.trim()}>
                    ثبت کد
                  </button>
                  <button
                    type="button"
                    className="pas-btn"
                    onClick={() =>
                      navigator.clipboard
                        .readText()
                        .then(setInput)
                        .catch(() => setError('کد را در کادر جای‌گذاری کنید.'))
                    }
                  >
                    <ClipboardPaste size={15} /> چسباندن
                  </button>
                  <label className="pas-text-button cursor-pointer">
                    ورود فایل
                    <input
                      className="sr-only"
                      type="file"
                      accept=".txt,text/plain"
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (file && file.size < 28_000) void file.text().then(setInput);
                      }}
                    />
                  </label>
                </div>
              </form>

              {error && (
                <p className="pas-error" role="alert">
                  {error}
                </p>
              )}

              {snapshot.transfer && (
                <div className="mesh-progress" role="status">
                  <span>
                    {snapshot.transfer.direction === 'out' ? 'ارسال محلی' : 'دریافت محلی'} ·{' '}
                    {formatBytesFa(snapshot.transfer.bytes)} از {formatBytesFa(snapshot.transfer.total)}
                  </span>
                  <progress value={snapshot.transfer.bytes} max={snapshot.transfer.total} />
                </div>
              )}

              {snapshot.peers.length > 0 && (
                <div className="mesh-peers" aria-label="دستگاه‌های مش">
                  {snapshot.peers.map((peer) => (
                    <div key={peer.id} className="mesh-peer">
                      <Avatar name={peer.card.displayName} color={peer.card.avatarColor} size="sm" />
                      <div>
                        <strong>{peer.card.displayName}</strong>
                        <small>
                          {peer.state === 'connected' ? 'متصل' : peer.state === 'disconnected' ? 'قطع موقت' : 'در حال اتصال'}
                        </small>
                      </div>
                      {peer.state === 'connected' && (
                        <button
                          type="button"
                          className="pas-icon"
                          aria-label={`گفتگو با ${peer.card.displayName}`}
                          onClick={() => onContact(peer.card)}
                        >
                          <MessageCircle size={17} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="pas-icon"
                        aria-label={`قطع اتصال ${peer.card.displayName}`}
                        onClick={() => controller?.disconnect(peer.id)}
                      >
                        <X size={17} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <label className="mesh-toggle">
                <span>
                  <strong>فقط شبکهٔ محلی</strong>
                  <small>رله‌های اینترنتی (MQTT و Nostr) خاموش می‌شوند.</small>
                </span>
                <input type="checkbox" checked={only} onChange={(e) => onOnly(e.target.checked)} />
              </label>

              <label className="mesh-toggle">
                <span>
                  <strong>کمک به رساندن پیام‌ها (Store &amp; Forward)</strong>
                  <small>بسته‌های DTN را تا ۴۸ ساعت نگه می‌دارد و با گره‌های جدید همگام می‌کند.</small>
                </span>
                <input type="checkbox" checked={forward} onChange={(e) => onForward(e.target.checked)} />
              </label>
            </>
          )}

          {tab === 'router' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <MetricBox label="همتاهای رله" value={localRelay?.serverPeers || 0} />
                <MetricBox label="بسته ارسال‌شده" value={(localRelay?.serverPacketsForwarded || 0) + (localRelay?.routerStats.forwardedCount || 0)} />
                <MetricBox label="تکراری حذف‌شده" value={(localRelay?.serverDuplicatesSuppressed || 0) + (localRelay?.routerStats.duplicatesSuppressed || 0)} />
              </div>

              <div
                className="p-3 rounded-2xl border space-y-2 text-xs"
                style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold">رله داخلی /ws/mesh</span>
                  <span className="text-[11px] font-semibold" style={{ color: localRelay?.connected ? 'var(--tg-green)' : 'var(--tg-text-secondary)' }}>
                    {localRelay?.connected ? 'متصل' : localRelay?.connecting ? 'در حال اتصال…' : 'آفلاین'}
                  </span>
                </div>
                <div className="text-[11px] font-mono-ltr opacity-75 truncate">
                  Node ID: {localRelay?.routerStats.myNodeId || '--------'} · {localRelay?.wsUrl || '/ws/mesh'}
                </div>
              </div>

              {/* Hop limit control (Meshtastic 1..7 ceiling) */}
              <div
                className="p-3 rounded-2xl border space-y-2"
                style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold">سقف جهش (Hop Limit)</span>
                  <span className="tabular-nums font-bold" style={{ color: 'var(--tg-accent)' }}>
                    {toFaDigits(hopLimit)} از {toFaDigits(MESH_MAX_HOP_LIMIT)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onHopLimit(h)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold tabular-nums cursor-pointer ${
                        hopLimit === h
                          ? 'bg-[var(--tg-accent)] text-white'
                          : 'border border-[var(--tg-border)] text-[var(--tg-text-secondary)]'
                      }`}
                    >
                      {toFaDigits(h)}
                    </button>
                  ))}
                </div>
                <p className="text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                  مطابق پروتکل Meshtastic، سقف جهش در سربرگ ۱۶ بایتی ۳ بیت (حداکثر ۷ جهش) است.
                </p>
              </div>

              {/* Live Traceroute */}
              <form
                className="p-3 rounded-2xl border space-y-2"
                style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  onTraceroute(traceTarget.trim() || undefined);
                  notify('درخواست Traceroute در شبکه ارسال شد.');
                }}
              >
                <div className="text-xs font-bold">ردیابی مسیر چندجهشه (Traceroute)</div>
                <div className="flex items-center gap-2">
                  <input
                    dir="ltr"
                    value={traceTarget}
                    onChange={(e) => setTraceTarget(e.target.value)}
                    placeholder="Node ID (خالی = همگانی)"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs bg-transparent outline-none"
                    style={{ borderColor: 'var(--tg-border)' }}
                  />
                  <button type="submit" className="pas-btn pas-btn-primary pas-btn-small whitespace-nowrap shrink-0">
                    <Route size={14} /> ارسال
                  </button>
                </div>
              </form>

              {localRelay && localRelay.traces.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold opacity-75">آخرین گزارش‌های Traceroute</div>
                  {localRelay.traces.slice(0, 5).map((tr) => (
                    <div
                      key={tr.requestId}
                      className="p-2.5 rounded-xl border text-[11px] space-y-1"
                      style={{ borderColor: 'var(--tg-border)' }}
                    >
                      <div className="flex items-center justify-between font-mono-ltr">
                        <span>target: {tr.targetId}</span>
                        <span>{formatTimeFa(tr.completedAt || tr.startedAt)}</span>
                      </div>
                      <div className="font-mono-ltr opacity-80">
                        {tr.forwardPath.map((h) => h.nodeId).join(' → ')}
                        {tr.reversePath.length > 0 ? ` ↺ ${tr.reversePath.map((h) => `${h.nodeId}${h.rttMs ? ` (${h.rttMs}ms)` : ''}`).join(' → ')}` : ' (در انتظار پاسخ…)'}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {localRelay && localRelay.nodes.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold opacity-75">گره‌های کشف‌شده (NodeDB)</div>
                  {localRelay.nodes.map((n) => (
                    <div
                      key={n.nodeId}
                      className="p-2.5 rounded-xl border flex items-center justify-between text-[11px]"
                      style={{ borderColor: 'var(--tg-border)' }}
                    >
                      <div className="font-mono-ltr">
                        <strong>{n.nodeId}</strong> · {n.medium} · {toFaDigits(n.lastHopDistance)} hop
                      </div>
                      <span className="tabular-nums opacity-75">
                        {n.lastRttMs ? `${toFaDigits(n.lastRttMs)} ms` : `${toFaDigits(n.packetsSeen)} pkt`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'dtn' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold">بسته‌های امضاشدهٔ DTN (Serval Rhizome)</div>
                  <div className="text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                    محلی: {toFaDigits(localRelay?.localDtnCount || 0)} · روی رله: {toFaDigits(localRelay?.serverDtnBundles || 0)}
                  </div>
                </div>
                <button
                  type="button"
                  className="pas-btn pas-btn-small whitespace-nowrap shrink-0"
                  onClick={() => {
                    onSyncDtn();
                    notify('درخواست همگام‌سازی ضدآنتروپی ارسال شد.');
                  }}
                >
                  <RefreshCw size={14} /> همگام‌سازی
                </button>
              </div>

              {!localRelay || localRelay.localDtnManifests.length === 0 ? (
                <div
                  className="p-5 rounded-2xl border text-center text-xs"
                  style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-text-secondary)' }}
                >
                  هنوز بستهٔ DTN فعالی در صف نیست. هر پیام ارسالی به‌صورت خودکار با مانیفست امضاشدهٔ Ed25519 اینجا ثبت می‌شود.
                </div>
              ) : (
                <div className="space-y-2">
                  {localRelay.localDtnManifests.slice(0, 20).map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-2xl border flex items-center justify-between gap-2 text-[11px]"
                      style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-mono-ltr font-bold truncate">
                          {m.id.slice(0, 14)}… · v{m.version} · {m.service}
                        </div>
                        <div style={{ color: 'var(--tg-text-secondary)' }}>
                          {formatBytesFa(m.size)} · انقضا {formatTimeFa(m.expiresAt)} · اولویت {toFaDigits(m.priority)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="pas-icon shrink-0"
                        aria-label="حذف بسته DTN"
                        onClick={() => onDeleteDtn(m.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'nostr' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <MetricBox label="رله متصل" value={nostrStatus?.connectedRelays || 0} />
                <MetricBox label="رویداد ارسالی" value={nostrStatus?.eventsSent || 0} />
                <MetricBox label="رویداد دریافتی" value={nostrStatus?.eventsReceived || 0} />
              </div>

              <div
                className="p-3 rounded-2xl border space-y-1 text-[11px]"
                style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
              >
                <div className="font-bold">کلید موقت ناشناس (BIP-340 Schnorr · NIP-01)</div>
                <div className="font-mono-ltr opacity-80 truncate">
                  {nostrStatus?.ephemeralPubkey || '—'}
                </div>
                <div style={{ color: 'var(--tg-text-secondary)' }}>
                  فقط بایت‌های رمزشدهٔ GEREH1 با برچسب کور صندوق در رویدادهای موقت (kind 20077) منتشر می‌شوند.
                </div>
              </div>

              <form className="flex items-center gap-2" onSubmit={handleAddNostr}>
                <input
                  dir="ltr"
                  value={relayInput}
                  onChange={(e) => setRelayInput(e.target.value)}
                  placeholder="wss://relay.example.com"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs bg-transparent outline-none"
                  style={{ borderColor: 'var(--tg-border)' }}
                />
                <button type="submit" className="pas-btn pas-btn-primary pas-btn-small whitespace-nowrap shrink-0">
                  <Plus size={14} /> افزودن
                </button>
              </form>

              <div className="space-y-1.5">
                {(nostrStatus?.relays || []).map((r) => (
                  <div
                    key={r.url}
                    className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-[11px]"
                    style={{ borderColor: 'var(--tg-border)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-mono-ltr font-semibold truncate">{r.url}</div>
                      <div style={{ color: r.connected ? 'var(--tg-green)' : 'var(--tg-text-secondary)' }}>
                        {r.connected ? 'متصل' : r.connecting ? 'در حال اتصال…' : r.lastError || 'قطع'} · ↑{toFaDigits(r.sentCount)} ↓{toFaDigits(r.receivedCount)}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="pas-icon shrink-0"
                      aria-label={`حذف ${r.url}`}
                      onClick={() => onRemoveNostrRelay(r.url)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'alerts' && (() => {
            const notifDiag = getNotificationDiagnostics();
            const plat = getMeshPlatformCapabilities();
            const capItem = (label: string, ok: boolean, detail: string) => (
              <div
                key={label}
                className="p-2.5 rounded-xl border flex items-center justify-between text-[11px]"
                style={{ borderColor: 'var(--tg-border)', backgroundColor: 'var(--tg-code-bg)' }}
              >
                <span className="font-semibold">{label}</span>
                <span style={{ color: ok ? 'var(--tg-green)' : 'var(--tg-text-muted)' }}>
                  {detail}
                </span>
              </div>
            );
            return (
              <div className="space-y-3">
                <div className="p-3 rounded-2xl border space-y-2" style={{ borderColor: 'var(--tg-border)' }}>
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <Smartphone size={15} style={{ color: 'var(--tg-accent)' }} />
                    وضعیت واقعی اندروید بومی و اعلان‌های آفلاین
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {capItem('محیط اجرا', plat.runtime === 'android-native', plat.runtime === 'android-native' ? 'APK اندروید بومی' : 'مرورگر وب')}
                    {capItem('مجوز اعلان سیستم', notifDiag.permission === 'granted', notifDiag.permission === 'granted' ? 'فعال' : notifDiag.permission === 'denied' ? 'مسدود' : 'در انتظار اجازه')}
                    {capItem('Service Worker پوش', notifDiag.serviceWorkerActive, notifDiag.serviceWorkerActive ? 'فعال' : 'غیرفعال')}
                    {capItem('بلوتوث BLE', plat.nativeBle || plat.webBluetooth, plat.nativeBle ? 'GATT بومی' : plat.webBluetooth ? 'Web BLE' : 'نیاز به APK')}
                    {capItem('Wi-Fi Direct', plat.nativeWifiDirect, plat.nativeWifiDirect ? 'P2P بومی' : 'نیاز به APK')}
                    {capItem('لرزش و صدای هشدار', notifDiag.vibrationSupported || notifDiag.audioSupported, notifDiag.audioSupported ? 'آماده' : 'محدود')}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      className="pas-btn pas-btn-primary pas-btn-small"
                      onClick={() => void requestNotificationPermission().then((ok) => {
                        setNotifRefresh((n) => n + 1);
                        notify(ok ? 'مجوز اعلان فعال شد.' : 'اجازهٔ اعلان صادر نشد.');
                      })}
                    >
                      <Bell size={14} /> فعال‌سازی اعلان
                    </button>
                    <button
                      type="button"
                      className="pas-btn pas-btn-small"
                      onClick={() => void dispatchLongRangeAlert({
                        id: `test-normal-${Date.now()}`,
                        chatId: '',
                        title: 'آزمایش اعلان آفلاین ایران',
                        body: 'این یک اعلان آزمایشی از مسیر BLE / شبکه مش است.',
                        route: 'ble-gatt',
                        priority: 'normal',
                      }).then(() => {
                        setNotifRefresh((n) => n + 1);
                        notify('اعلان عادی آزمایش شد.');
                      })}
                    >
                      تست اعلان عادی
                    </button>
                    <button
                      type="button"
                      className="pas-btn pas-btn-small"
                      style={{ borderColor: '#f59e0b', color: '#d97706' }}
                      onClick={() => void dispatchLongRangeAlert({
                        id: `test-lr-${Date.now()}`,
                        chatId: 'ch-pasargad-official',
                        title: 'آزمایش اعلان اضطراری دوربرد',
                        body: 'هشدار رسمی آزمایشی از طریق مسیر چندمرحله‌ای و DTN.',
                        route: 'dtn',
                        priority: 'high',
                      }).then(() => {
                        setNotifRefresh((n) => n + 1);
                        notify('اعلان دوربرد با صدا و لرزش اجرا شد.');
                      })}
                    >
                      تست اعلان دوربرد
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <b className="text-xs">صف اعلان‌های دریافت‌شده ({toFaDigits(missedAlerts.length)})</b>
                    {missedAlerts.length > 0 && (
                      <div className="flex items-center gap-2 text-[10.5px]">
                        <button
                          type="button"
                          className="cursor-pointer font-semibold"
                          style={{ color: 'var(--tg-accent)' }}
                          onClick={() => {
                            setMissedAlerts(markAllMissedAlertsRead());
                            notify('همه اعلان‌ها خوانده شدند.');
                          }}
                        >
                          علامت‌گذاری خوانده
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer text-rose-500 font-semibold"
                          onClick={() => {
                            clearMissedAlerts();
                            setMissedAlerts([]);
                          }}
                        >
                          پاک کردن
                        </button>
                      </div>
                    )}
                  </div>
                  {missedAlerts.length === 0 ? (
                    <div className="p-4 rounded-2xl border text-center text-[11px]" style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-text-muted)' }}>
                      هنوز اعلان آفلاینی در صف ثبت نشده است.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {missedAlerts.map((alert) => (
                        <div
                          key={alert.id}
                          className="p-2.5 rounded-xl border text-[11px] space-y-1"
                          style={{
                            borderColor: alert.priority === 'high' ? '#f59e0b' : 'var(--tg-border)',
                            backgroundColor: alert.read ? 'transparent' : 'var(--tg-code-bg)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold truncate">{alert.title}</span>
                            <span className="text-[9.5px] shrink-0 opacity-75">
                              {formatAlertRouteLabel(alert.route)} · {formatTimeFa(alert.timestamp)}
                            </span>
                          </div>
                          <div className="opacity-85 leading-relaxed">{alert.body}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-2.5 rounded-xl border text-[10.5px] leading-relaxed" style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-text-secondary)' }}>
                  ماژول‌های بومی Kotlin در مسیر <code>android-native/</code> با شناسه‌های موقت چرخشی، حذف MAC/نام دستگاه/RSSI، پایگاه‌داده رمزنگاری‌شده با Keystore، محافظت در برابر Replay و رسید تحویل احرازشده (HMAC-SHA256) آمادهٔ ساخت APK در Android Studio هستند. مشخصات کامل پروتکل در <code>docs/MESH_PROTOCOL_SPEC.md</code> قرار دارد.
                </div>
              </div>
            );
          })()}
        </div>
      </section>
    </div>
  );
}

function MetricBox({ label, value }: { label: string; value: number }) {
  return (
    <div
      className="rounded-2xl py-2 px-2 border"
      style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
    >
      <div className="text-base font-extrabold tabular-nums">{toFaDigits(value)}</div>
      <div className="text-[10px]" style={{ color: 'var(--tg-text-secondary)' }}>
        {label}
      </div>
    </div>
  );
}