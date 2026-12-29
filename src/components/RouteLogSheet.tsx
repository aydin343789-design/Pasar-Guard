import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, RefreshCw, ScrollText, Trash2, X } from 'lucide-react';
import { formatBytesFa, formatTimeFa, toFaDigits } from '../core/encoding';
import {
  clearRouteLog,
  DIRECTION_LABELS,
  exportRouteLogJson,
  OUTCOME_LABELS,
  ROUTE_LABELS,
  subscribeRouteLog,
  type RouteChannel,
  type RouteLogEntry,
} from '../core/routeLog';

type Filter = 'all' | 'send' | 'receive' | 'relay' | 'offline' | 'failed';
const RELAYS = new Set<RouteChannel>(['mqtt', 'nostr', 'ws-relay']);
const OFFLINE = new Set<RouteChannel>(['wifi-lan', 'bluetooth', 'dtn', 'broadcast', 'manual']);

export function RouteLogSheet({ open, onClose, notify }: { open: boolean; onClose: () => void; notify: (text: string) => void }) {
  const [entries, setEntries] = useState<RouteLogEntry[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const unsubscribe = subscribeRouteLog(setEntries);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { unsubscribe(); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const filtered = useMemo(() => entries.filter((entry) => {
    if (filter === 'all') return true;
    if (filter === 'send') return entry.direction === 'send' || entry.direction === 'retry';
    if (filter === 'receive') return entry.direction === 'receive';
    if (filter === 'relay') return RELAYS.has(entry.route);
    if (filter === 'offline') return OFFLINE.has(entry.route);
    return entry.outcome === 'failed' || entry.outcome === 'rejected';
  }), [entries, filter]);

  const summary = useMemo(() => entries.reduce((result, entry) => ({
    relay: result.relay + (RELAYS.has(entry.route) ? entry.count : 0),
    offline: result.offline + (OFFLINE.has(entry.route) ? entry.count : 0),
    queued: result.queued + (entry.outcome === 'queued' ? entry.count : 0),
    failed: result.failed + (entry.outcome === 'failed' || entry.outcome === 'rejected' ? entry.count : 0),
  }), { relay: 0, offline: 0, queued: 0, failed: 0 }), [entries]);

  if (!open) return null;
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportRouteLogJson()], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'pasargad-route-metrics.json'; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    notify('گزارش متریک‌های غیرحساس ذخیره شد.');
  };
  const color = (outcome: RouteLogEntry['outcome']) => outcome === 'queued' ? 'var(--tg-accent)' : outcome === 'failed' || outcome === 'rejected' ? 'var(--tg-danger)' : 'var(--tg-green)';
  const payloadLabel = (kind: RouteLogEntry['payloadKind'] | undefined) => ({ text: 'متن', image: 'تصویر', video: 'ویدئو', file: 'فایل', social: 'اجتماعی', ack: 'ACK', unknown: 'نامشخص' }[kind || 'unknown']);
  const filters: Array<[Filter, string]> = [['all', `همه (${toFaDigits(entries.length)})`], ['send', 'ارسال'], ['receive', 'دریافت'], ['relay', `رله (${toFaDigits(summary.relay)})`], ['offline', `آفلاین (${toFaDigits(summary.offline)})`], ['failed', `ناموفق (${toFaDigits(summary.failed)})`]];

  return <div className="pas-overlay route-log-overlay" onClick={onClose}>
    <section className="pas-dialog route-log-sheet anim-modal" role="dialog" aria-modal="true" aria-labelledby="route-log-title" onClick={(event) => event.stopPropagation()}>
      <div className="route-log-grabber" aria-hidden="true" />
      <header className="pas-dialog-head"><div className="pas-icon-title"><ScrollText size={20} /><div><h2 id="route-log-title">لاگ مسیر</h2><p>متریک‌های تجمیعی، بدون شناسهٔ پیام یا مخاطب</p></div></div><button type="button" className="pas-icon" onClick={onClose} aria-label="بستن لاگ مسیر"><X size={19} /></button></header>
      <div className="pas-dialog-body route-log-body">
        <div className="route-log-summary"><Summary label="رله" value={summary.relay} /><Summary label="آفلاین" value={summary.offline} /><Summary label="در صف" value={summary.queued} /><Summary label="ناموفق" value={summary.failed} /></div>
        <div className="route-log-filters">{filters.map(([id, label]) => <button key={id} type="button" className={`pas-btn pas-btn-small ${filter === id ? 'is-active' : ''}`} onClick={() => setFilter(id)}>{label}</button>)}</div>
        <div className="route-log-actions"><button type="button" className="pas-btn pas-btn-small" onClick={download} disabled={!entries.length}><Download size={14} /> خروجی امن JSON</button><button type="button" className="pas-btn pas-btn-small" onClick={() => { clearRouteLog(); notify('متریک‌های مسیر پاک شد.'); }} disabled={!entries.length}><Trash2 size={14} /> پاک‌سازی</button></div>
        {!filtered.length ? <div className="route-log-empty">هنوز متریک مسیری ثبت نشده است. این پنجره فقط وضعیت مسیر، نتیجه، خطای عمومی و اندازه‌های بازه‌ای را نمایش می‌دهد.</div> : <div className="route-log-list">{filtered.slice(0, 40).map((entry) => <article className="route-log-item" key={`${entry.windowStart}-${entry.route}-${entry.direction}-${entry.outcome}-${entry.errorCode}-${entry.sizeBucket}-${entry.latencyBucket}-${entry.hopBucket}-${entry.retryBucket}-${entry.queueDepthBucket}`}>
          <span className="route-log-icon" style={{ color: color(entry.outcome) }}>{entry.direction === 'receive' ? <ArrowDownLeft size={16} /> : entry.direction === 'retry' || entry.direction === 'forward' ? <RefreshCw size={15} /> : <ArrowUpRight size={16} />}</span>
          <div className="route-log-main"><strong>{ROUTE_LABELS[entry.route]}{entry.relayLabel ? ` · ${entry.relayLabel}` : ''} · <span style={{ color: color(entry.outcome) }}>{OUTCOME_LABELS[entry.outcome]}</span></strong><small>{DIRECTION_LABELS[entry.direction]} · {payloadLabel(entry.payloadKind)} · {toFaDigits(entry.count)} رویداد · خطای عمومی: {entry.errorCode} · اندازه: {entry.sizeBucket} · تأخیر: {entry.latencyBucket} · جهش: {entry.hopBucket} · تلاش: {entry.retryBucket} · صف: {entry.queueDepthBucket}</small></div>
          <time>{formatTimeFa(entry.windowStart)}<br />{formatBytesFa(entry.totalBytes)}</time>
        </article>)}</div>}
      </div>
    </section>
  </div>;
}
function Summary({ label, value }: { label: string; value: number }) { return <div><b>{toFaDigits(value)}</b><small>{label}</small></div>; }
