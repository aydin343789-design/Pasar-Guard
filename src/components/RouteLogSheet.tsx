import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, RefreshCw, ScrollText, Trash2, X } from 'lucide-react';
import { formatBytesFa, formatTimeFa, toFaDigits } from '../core/encoding';
import { clearMeshDiagnostics, subscribeMeshDiagnostics, type MeshDiagnosticEntry } from '../core/meshDiagnostics';
import {
  clearRouteLog,
  CURRENT_ROUTE_SESSION_ID,
  DIRECTION_LABELS,
  exportRouteLogJson,
  OUTCOME_LABELS,
  ROUTE_LABELS,
  subscribeRouteLog,
  type RouteChannel,
  type RouteLogEntry,
} from '../core/routeLog';

type Filter = 'all' | 'send' | 'receive' | 'relay' | 'offline' | 'queued' | 'retry' | 'failed';
type SessionScope = 'current' | 'all' | 'previous';
const RELAYS = new Set<RouteChannel>(['mqtt', 'nostr', 'ws-relay']);
const OFFLINE = new Set<RouteChannel>(['wifi-lan', 'bluetooth', 'dtn', 'broadcast', 'manual']);

type MeshIndicatorStatus = 'dormant' | 'starting' | 'scanning' | 'peer-found' | 'stopped';

export function RouteLogSheet({ open, onClose, notify, meshStatus, meshPeers, meshConnected, meshDetail, onRetryMesh }: { open: boolean; onClose: () => void; notify: (text: string) => void; meshStatus: MeshIndicatorStatus; meshPeers: number; meshConnected: number; meshDetail: string; onRetryMesh: () => void }) {
  const [entries, setEntries] = useState<RouteLogEntry[]>([]);
  const [meshEntries, setMeshEntries] = useState<MeshDiagnosticEntry[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [sessionScope, setSessionScope] = useState<SessionScope>('current');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const unsubscribe = subscribeRouteLog(setEntries);
    const unsubscribeMesh = subscribeMeshDiagnostics(setMeshEntries);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { unsubscribe(); unsubscribeMesh(); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const scopedEntries = useMemo(() => entries.filter((entry) => {
    if (sessionScope === 'all') return true;
    if (sessionScope === 'current') return entry.sessionId === CURRENT_ROUTE_SESSION_ID;
    return entry.sessionId !== CURRENT_ROUTE_SESSION_ID;
  }), [entries, sessionScope]);

  const filtered = useMemo(() => scopedEntries.filter((entry) => {
    if (filter === 'all') return true;
    if (filter === 'send') return entry.direction === 'send' || entry.direction === 'retry';
    if (filter === 'receive') return entry.direction === 'receive';
    if (filter === 'relay') return RELAYS.has(entry.route);
    if (filter === 'offline') return OFFLINE.has(entry.route) || entry.outcome === 'queued' || entry.errorCode === 'offline';
    if (filter === 'queued') return entry.outcome === 'queued';
    if (filter === 'retry') return entry.direction === 'retry' || entry.retryBucket !== '0';
    return entry.outcome === 'failed' || entry.outcome === 'rejected';
  }), [scopedEntries, filter]);

  const summary = useMemo(() => scopedEntries.reduce((result, entry) => ({
    relay: result.relay + (RELAYS.has(entry.route) && (entry.outcome === 'relayed' || entry.outcome === 'delivered') ? entry.count : 0),
    offline: result.offline + (OFFLINE.has(entry.route) || entry.outcome === 'queued' || entry.errorCode === 'offline' ? entry.count : 0),
    queued: result.queued + (entry.outcome === 'queued' ? entry.count : 0),
    retry: result.retry + (entry.direction === 'retry' || entry.retryBucket !== '0' ? entry.count : 0),
    failed: result.failed + (entry.outcome === 'failed' || entry.outcome === 'rejected' ? entry.count : 0),
  }), { relay: 0, offline: 0, queued: 0, retry: 0, failed: 0 }), [scopedEntries]);

  if (!open) return null;
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportRouteLogJson()], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'pasargad-route-metrics.json'; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    notify('گزارش متریک‌های غیرحساس ذخیره شد.');
  };
  const color = (outcome: RouteLogEntry['outcome']) => outcome === 'queued' ? 'var(--tg-accent)' : outcome === 'failed' || outcome === 'rejected' ? 'var(--tg-danger)' : 'var(--tg-green)';
  const payloadLabel = (kind: RouteLogEntry['payloadKind'] | undefined) => ({ text: 'متن', image: 'تصویر', video: 'ویدئو', file: 'فایل', social: 'اجتماعی', ack: 'ACK', unknown: 'نامشخص' }[kind || 'unknown']);
  const meshEventLabel = (event: MeshDiagnosticEntry['event']) => ({ agent_started: 'شروع ایجنت', permission_check: 'بررسی مجوزها', permission_blocked: 'مجوز مسدود', radio_blocked: 'رادیو خاموش', radio_ready: 'رادیو آماده شد', discovery_started: 'شروع کشف همتا', discovery_failed: 'خطای شروع کشف', peer_discovered: 'همتای پیدا‌شده', connection_requested: 'درخواست اتصال', connection_connected: 'اتصال برقرار شد', connection_failed: 'اتصال ناموفق', peer_authenticated: 'هویت همتا تأیید شد', peer_rejected: 'همتای ناشناس رد شد', peer_lost: 'قطع همتا', payload_received: 'داده دریافت شد', payload_sent: 'داده ارسال شد', payload_failed: 'ارسال ناموفق', duplicate_frame: 'بسته تکراری', frame_rejected: 'بسته رد شد', app_paused: 'توقف با پس‌زمینه/قفل', app_resumed: 'بازگشت برنامه', discovery_stopped: 'توقف کشف' }[event]);
  const filters: Array<[Filter, string]> = [['all', `همه (${toFaDigits(scopedEntries.length)})`], ['send', 'ارسال'], ['receive', 'دریافت'], ['relay', `رله (${toFaDigits(summary.relay)})`], ['offline', `آفلاین (${toFaDigits(summary.offline)})`], ['queued', `در صف (${toFaDigits(summary.queued)})`], ['retry', `تلاش مجدد (${toFaDigits(summary.retry)})`], ['failed', `ناموفق (${toFaDigits(summary.failed)})`]];

  return <div className="pas-overlay route-log-overlay" onClick={onClose}>
    <section className="pas-dialog route-log-sheet anim-modal" role="dialog" aria-modal="true" aria-labelledby="route-log-title" onClick={(event) => event.stopPropagation()}>
      <div className="route-log-grabber" aria-hidden="true" />
      <header className="pas-dialog-head"><div className="pas-icon-title"><ScrollText size={20} /><div><h2 id="route-log-title">لاگ مسیر</h2><p>متریک‌های تجمیعی، بدون شناسهٔ پیام یا مخاطب</p></div></div><button type="button" className="pas-icon" onClick={onClose} aria-label="بستن لاگ مسیر"><X size={19} /></button></header>
      <div className="pas-dialog-body route-log-body">
        <div className="route-log-filters" aria-label="بازه نشست لاگ"><button type="button" className={`pas-btn pas-btn-small ${sessionScope === 'current' ? 'is-active' : ''}`} onClick={() => setSessionScope('current')}>این نشست</button><button type="button" className={`pas-btn pas-btn-small ${sessionScope === 'previous' ? 'is-active' : ''}`} onClick={() => setSessionScope('previous')}>نشست‌های قبلی</button><button type="button" className={`pas-btn pas-btn-small ${sessionScope === 'all' ? 'is-active' : ''}`} onClick={() => setSessionScope('all')}>همه نشست‌ها</button></div>
        <div className="route-log-summary"><Summary label="رله" value={summary.relay} /><Summary label="آفلاین" value={summary.offline} /><Summary label="در صف" value={summary.queued} /><Summary label="ناموفق" value={summary.failed} /></div>
        <section className="route-log-mesh-status" aria-live="polite" aria-label="وضعیت Mesh" style={{ border: '1px solid var(--tg-border, rgba(148,163,184,.25))', borderRadius: 14, padding: 12, margin: '12px 0', background: 'var(--tg-panel, rgba(148,163,184,.06))' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <strong>وضعیت Mesh</strong>
            <span style={{ fontWeight: 800, fontSize: 12, letterSpacing: '.04em' }}>{({ dormant: 'MESH: DORMANT', starting: 'MESH: STARTING', scanning: 'MESH: SCANNING', 'peer-found': 'MESH: PEER FOUND', stopped: 'MESH: STOPPED' })[meshStatus]}</span>
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 12, opacity: .8 }}>{meshDetail}</p>
          <small style={{ display: 'block', marginTop: 6, opacity: .75 }}>اتصال‌های رادیویی: {toFaDigits(meshConnected)} · همتاهای احرازشده: {toFaDigits(meshPeers)}</small>
          <button type="button" className="pas-btn pas-btn-small" style={{ marginTop: 8 }} onClick={onRetryMesh}>بررسی مجدد آمادگی Mesh</button>
        </section>
        <section className="route-log-mesh-diagnostics" style={{ border: '1px solid var(--tg-border, rgba(148,163,184,.2))', borderRadius: 12, padding: 10, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><strong>رویدادهای تشخیصی Mesh</strong><small>{toFaDigits(meshEntries.length)} رکورد تجمیعی</small></div>
          <p style={{ fontSize: 11, opacity: .7, margin: '5px 0 8px' }}>فقط شمارنده‌های پنج‌دقیقه‌ای؛ بدون شناسهٔ گوشی، همتا یا پیام. حداکثر ۱۲۰ رکورد ذخیره می‌شود.</p>
          {!meshEntries.length ? <small>هنوز رویداد تشخیصی ثبت نشده است.</small> : <div style={{ display: 'grid', gap: 6 }}>{meshEntries.slice(0, 10).map((entry, index) => <div key={`${entry.windowStart}-${entry.event}-${entry.medium}-${entry.reason}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11 }}><span>{meshEventLabel(entry.event)} · {entry.medium} · {entry.reason}</span><span style={{ whiteSpace: 'nowrap' }}>{toFaDigits(entry.count)} × {formatTimeFa(entry.windowStart)}</span></div>)}</div>}
          <button type="button" className="pas-btn pas-btn-small" style={{ marginTop: 8 }} onClick={() => { clearMeshDiagnostics(); notify('لاگ تشخیصی Mesh پاک شد.'); }} disabled={!meshEntries.length}><Trash2 size={13} /> پاک‌سازی لاگ Mesh</button>
        </section>
        <div className="route-log-filters">{filters.map(([id, label]) => <button key={id} type="button" className={`pas-btn pas-btn-small ${filter === id ? 'is-active' : ''}`} onClick={() => setFilter(id)}>{label}</button>)}</div>
        <div className="route-log-actions"><button type="button" className="pas-btn pas-btn-small" onClick={download} disabled={!entries.length && !meshEntries.length}><Download size={14} /> خروجی امن JSON (شامل Mesh)</button><button type="button" className="pas-btn pas-btn-small" onClick={() => { clearRouteLog(); clearMeshDiagnostics(); notify('تمام لاگ‌های مسیر و Mesh پاک شد.'); }} disabled={!entries.length && !meshEntries.length}><Trash2 size={14} /> پاک‌سازی همه لاگ‌ها</button></div>
        {!filtered.length ? <div className="route-log-empty">برای این نشست و فیلتر انتخاب‌شده متریکی ثبت نشده است. رکوردهای قدیمی با برچسب نشست قبلی جداگانه قابل مشاهده‌اند.</div> : <div className="route-log-list">{filtered.slice(0, 40).map((entry) => <article className="route-log-item" key={`${entry.windowStart}-${entry.route}-${entry.direction}-${entry.outcome}-${entry.errorCode}-${entry.sizeBucket}-${entry.latencyBucket}-${entry.hopBucket}-${entry.retryBucket}-${entry.queueDepthBucket}`}>
          <span className="route-log-icon" style={{ color: color(entry.outcome) }}>{entry.direction === 'receive' ? <ArrowDownLeft size={16} /> : entry.direction === 'retry' || entry.direction === 'forward' ? <RefreshCw size={15} /> : <ArrowUpRight size={16} />}</span>
          <div className="route-log-main"><strong>{ROUTE_LABELS[entry.route]}{entry.relayLabel ? ` · ${entry.relayLabel}` : ''} · <span style={{ color: color(entry.outcome) }}>{OUTCOME_LABELS[entry.outcome]}</span></strong><small>{DIRECTION_LABELS[entry.direction]} · {payloadLabel(entry.payloadKind)} · {toFaDigits(entry.count)} رویداد · خطای عمومی: {entry.errorCode} · اندازه: {entry.sizeBucket} · تأخیر: {entry.latencyBucket} · جهش: {entry.hopBucket} · تلاش: {entry.retryBucket} · صف: {entry.queueDepthBucket}</small></div>
          <time>{formatTimeFa(entry.windowStart)}<br />{formatBytesFa(entry.totalBytes)}</time>
        </article>)}</div>}
      </div>
    </section>
  </div>;
}
function Summary({ label, value }: { label: string; value: number }) { return <div><b>{toFaDigits(value)}</b><small>{label}</small></div>; }
