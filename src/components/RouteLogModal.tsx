import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Download,
  RefreshCw,
  ScrollText,
  Trash2,
  X,
} from 'lucide-react';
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
import { requestNotificationPermission, showSystemNotification } from '../core/notifications';

type LogFilter = 'all' | 'send' | 'receive' | 'relay' | 'worker' | 'offline' | 'failed';

const RELAY_ROUTES = new Set<RouteChannel>(['mqtt', 'nostr', 'ws-relay']);
const OFFLINE_ROUTES = new Set<RouteChannel>(['wifi-lan', 'bluetooth', 'dtn', 'broadcast', 'manual']);

interface RouteLogModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const RouteLogModal: React.FC<RouteLogModalProps> = ({ open, onClose, onNotify }) => {
  const [entries, setEntries] = useState<RouteLogEntry[]>([]);
  const [filter, setFilter] = useState<LogFilter>('all');
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    return subscribeRouteLog((next) => {
      setEntries((prev) =>
        prev.length === next.length &&
        prev[0]?.id === next[0]?.id &&
        prev[prev.length - 1]?.id === next[next.length - 1]?.id
          ? prev
          : next
      );
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (filter === 'all') return true;
      if (filter === 'send') return e.direction === 'send' || e.direction === 'retry';
      if (filter === 'receive') return e.direction === 'receive';
      if (filter === 'relay') return RELAY_ROUTES.has(e.route);
      if (filter === 'worker') return e.route === 'worker';
      if (filter === 'offline') return OFFLINE_ROUTES.has(e.route);
      if (filter === 'failed') return e.outcome === 'failed' || e.outcome === 'rejected';
      return true;
    });
  }, [entries, filter]);

  const summary = useMemo(() => {
    let relay = 0;
    let worker = 0;
    let offline = 0;
    let queued = 0;
    for (const e of entries) {
      if (RELAY_ROUTES.has(e.route)) relay += 1;
      else if (e.route === 'worker') worker += 1;
      else if (OFFLINE_ROUTES.has(e.route)) offline += 1;
      if (e.outcome === 'queued') queued += 1;
    }
    return { relay, worker, offline, queued };
  }, [entries]);

  if (!open) return null;

  const handleExport = () => {
    const json = exportRouteLogJson();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `iran-route-log-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onNotify('گزارش مسیر ارسال ذخیره شد.');
  };

  const handleTestNotification = async () => {
    const granted = await requestNotificationPermission();
    if (!granted) {
      onNotify('مجوز اعلان در مرورگر فعال نشد.');
      return;
    }
    const ok = await showSystemNotification('ایران', 'اعلان‌های دریافت پیام فعال هستند.');
    onNotify(ok ? 'اعلان آزمایشی ارسال شد.' : 'مرورگر امکان نمایش اعلان ندارد.');
  };

  const outcomeColor = (outcome: RouteLogEntry['outcome']) => {
    if (outcome === 'delivered' || outcome === 'relayed') return 'var(--tg-green)';
    if (outcome === 'queued') return 'var(--tg-accent)';
    return 'var(--tg-danger)';
  };

  const kindLabel = (kind: RouteLogEntry['payloadKind']) => {
    if (kind === 'image') return 'تصویر';
    if (kind === 'file') return 'فایل';
    if (kind === 'voice') return 'صدا';
    if (kind === 'reaction') return 'واکنش';
    if (kind === 'ack') return 'رسید تحویل';
    return 'متن';
  };

  const filters: Array<{ id: LogFilter; label: string }> = [
    { id: 'all', label: `همه (${toFaDigits(entries.length)})` },
    { id: 'send', label: 'ارسال' },
    { id: 'receive', label: 'دریافت' },
    { id: 'relay', label: `رله (${toFaDigits(summary.relay)})` },
    { id: 'worker', label: `ورکر (${toFaDigits(summary.worker)})` },
    { id: 'offline', label: `آفلاین (${toFaDigits(summary.offline)})` },
    { id: 'failed', label: 'ناموفق / ردشده' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--tg-overlay)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-3xl shadow-2xl border overflow-hidden anim-modal max-h-[90vh] flex flex-col"
        style={{ backgroundColor: 'var(--tg-modal-bg)', borderColor: 'var(--tg-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 flex items-center justify-between border-b"
          style={{ borderColor: 'var(--tg-border)' }}
        >
          <div className="flex items-center gap-2 font-bold text-sm">
            <ScrollText size={18} style={{ color: 'var(--tg-accent)' }} />
            <span>گزارش مسیر ارسال و دریافت (لاگ شبکه)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن گزارش مسیر"
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer hover:bg-[var(--tg-bg-hover)]"
            style={{ color: 'var(--tg-text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto tg-scroll">
          {/* Summary counts */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <SummaryBox label="رله‌ها" value={summary.relay} />
            <SummaryBox label="ورکر ابری" value={summary.worker} />
            <SummaryBox label="مسیر آفلاین" value={summary.offline} />
            <SummaryBox label="در صف" value={summary.queued} />
          </div>

          {/* Filter controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                  filter === f.id
                    ? 'bg-[var(--tg-accent)] text-white'
                    : 'border border-[var(--tg-border)] text-[var(--tg-text-secondary)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleTestNotification();
              }}
              className="pas-btn pas-btn-small whitespace-nowrap"
            >
              <Bell size={14} /> فعال‌سازی / تست اعلان
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={entries.length === 0}
              className="pas-btn pas-btn-small whitespace-nowrap disabled:opacity-50"
            >
              <Download size={14} /> خروجی JSON
            </button>
            <button
              type="button"
              onClick={() => {
                clearRouteLog();
                onNotify('گزارش مسیر پاک شد.');
              }}
              disabled={entries.length === 0}
              className="pas-btn pas-btn-small whitespace-nowrap disabled:opacity-50"
            >
              <Trash2 size={14} /> پاک‌سازی
            </button>
          </div>

          {/* Log entries */}
          {filtered.length === 0 ? (
            <div
              className="p-8 rounded-2xl border text-center text-xs"
              style={{ borderColor: 'var(--tg-border)', color: 'var(--tg-text-secondary)' }}
            >
              هنوز رکوردی در این فیلتر ثبت نشده است. با ارسال یا دریافت هر پیام یا فایل، مسیر دقیق آن (رله، ورکر، وای‌فای محلی، بلوتوث یا DTN) اینجا ثبت می‌شود.
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl border text-[11px] flex items-start justify-between gap-3"
                  style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-0.5 shrink-0" style={{ color: outcomeColor(item.outcome) }}>
                      {item.direction === 'receive' ? (
                        <ArrowDownLeft size={16} />
                      ) : item.direction === 'retry' || item.direction === 'forward' ? (
                        <RefreshCw size={15} />
                      ) : (
                        <ArrowUpRight size={16} />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold flex flex-wrap items-center gap-1.5">
                        <span>{ROUTE_LABELS[item.route]}</span>
                        <span aria-hidden="true">·</span>
                        <span style={{ color: outcomeColor(item.outcome) }}>
                          {OUTCOME_LABELS[item.outcome]}
                        </span>
                      </div>
                      <div style={{ color: 'var(--tg-text-secondary)' }}>
                        {DIRECTION_LABELS[item.direction]} {kindLabel(item.payloadKind)}
                        {item.chatTitle ? ` · ${item.chatTitle}` : ''}
                        {item.sizeBytes > 0 ? ` · ${formatBytesFa(item.sizeBytes)}` : ''}
                        {item.cipher ? ` · ${item.cipher}` : ''}
                        {typeof item.hops === 'number' ? ` · ${toFaDigits(item.hops)} جهش` : ''}
                      </div>
                      {item.detail && (
                        <div className="opacity-75 break-words">{item.detail}</div>
                      )}
                    </div>
                  </div>
                  <div className="text-left shrink-0 tabular-nums" style={{ color: 'var(--tg-text-secondary)' }}>
                    <div>{formatTimeFa(item.ts)}</div>
                    <div className="font-mono-ltr text-[10px] opacity-70">{item.envelopeId || '—'}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const SummaryBox: React.FC<{ label: string; value: number }> = ({ label, value }) => (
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
