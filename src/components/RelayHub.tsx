import { useEffect, useMemo, useState } from 'react';
import { Activity, CheckCircle2, ClipboardPaste, Copy, Globe2, LoaderCircle, Plus, Server, Trash2, X } from 'lucide-react';
import { toFaDigits } from '../core/encoding';
import type { PoolRelayStatus } from '../core/nostrRelay';
import { decodeRelayPack, encodeRelayPack, makePersonalRelay, normalizeRelayUrl } from '../core/relayList';
import {
  probeRelayBatch,
  rankRelaysByRegionAndLatency,
  regionLabel,
  RELAY_REGION_OPTIONS,
  type RelayProbeResult,
} from '../core/relayProbe';
import type { BlindRelayNode, RelayRegion } from '../core/types';

export function RelayHub({
  open,
  relays,
  pool,
  brokers,
  waiting,
  meshOnly,
  preferredRegion = 'auto',
  onRegionChange,
  onChange,
  onClose,
  notify,
}: {
  open: boolean;
  relays: BlindRelayNode[];
  pool: PoolRelayStatus[];
  brokers: string[];
  waiting: number;
  meshOnly: boolean;
  preferredRegion?: RelayRegion;
  onRegionChange?: (region: RelayRegion) => void;
  onChange: (relays: BlindRelayNode[]) => void;
  onClose: () => void;
  notify: (text: string) => void;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [probing, setProbing] = useState(false);
  const [probes, setProbes] = useState<Record<string, RelayProbeResult>>({});
  const [filterKind, setFilterKind] = useState<'all' | 'live' | 'mqtt' | 'nostr'>('all');

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const status = useMemo(() => new Map(pool.map((item) => [item.url, item])), [pool]);
  const usable = useMemo(
    () => relays.filter((relay) => ['mqtt-websocket', 'nostr-relay', 'personal-relay', 'google-apps-script'].includes(relay.kind) && !relay.url.includes('YOUR-RELAY')),
    [relays],
  );
  const isLive = (relay: BlindRelayNode) => relay.enabled && (
    relay.kind === 'mqtt-websocket'
      ? brokers.includes(relay.url)
      : relay.kind === 'google-apps-script'
        ? Boolean(probes[relay.url]?.reachable)
        : Boolean(status.get(relay.url)?.connected)
  );
  const rankedPublic = useMemo(() => {
    const pub = usable.filter((r) => r.isPublic).filter((r) => {
      if (filterKind === 'live') return isLive(r) || Boolean(probes[r.url]?.reachable);
      if (filterKind === 'mqtt') return r.kind === 'mqtt-websocket';
      if (filterKind === 'nostr') return r.kind === 'nostr-relay';
      return true;
    });
    return rankRelaysByRegionAndLatency(pub, preferredRegion, probes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, preferredRegion, probes, filterKind, brokers, status]);

  if (!open) return null;

  const personal = usable.filter((relay) => !relay.isPublic);
  const live = usable.filter(isLive).length;

  const add = () => {
    setError('');
    const urls = decodeRelayPack(input) || [normalizeRelayUrl(input)].filter((url): url is string => Boolean(url));
    if (!urls.length) {
      setError('نشانی باید wss://… (یا نشانی Google Apps Script با https://…) یا کد رله‌ها (PGR1.) باشد.');
      return;
    }
    const fresh = urls.filter((url) => !relays.some((relay) => relay.url === url));
    if (!fresh.length) { setError('این رله از قبل در فهرست هست.'); return; }
    onChange([...fresh.map(makePersonalRelay), ...relays]);
    setInput('');
    notify(`${toFaDigits(fresh.length)} رلهٔ جدید اضافه و فعال شد.`);
  };

  const runProbe = async () => {
    if (probing) return;
    setProbing(true);
    try {
      const results = await probeRelayBatch(usable, 5000);
      setProbes(results);
      const updated = relays.map((item) => {
        const hit = results[item.url];
        if (!hit) return item;
        return { ...item, latencyMs: hit.latencyMs ?? item.latencyMs };
      });
      onChange(updated);
      const okCount = Object.values(results).filter((r) => r.reachable).length;
      notify(`آزمون زنده پایان یافت: ${toFaDigits(okCount)} از ${toFaDigits(Object.keys(results).length)} رله پاسخ دادند.`);
    } finally {
      setProbing(false);
    }
  };

  const enableHealthyOnly = () => {
    const tested = Object.keys(probes).length > 0;
    onChange(relays.map((item) => {
      if (!item.isPublic) return item;
      if (tested && probes[item.url]) return { ...item, enabled: probes[item.url].reachable };
      if (!item.url.includes('test.mosquitto.org') && !item.url.includes('.invalid')) return { ...item, enabled: true };
      return item;
    }));
    notify(tested ? 'فقط رله‌های پاسخ‌گو فعال شدند.' : 'همهٔ رله‌های عمومی معتبر روشن شدند.');
  };

  const describe = (relay: BlindRelayNode) => {
    const probe = probes[relay.url];
    const ping = probe?.reachable && probe.latencyMs ? ` · ${toFaDigits(probe.latencyMs)}ms` : relay.latencyMs > 0 && probe === undefined ? '' : '';
    if (!relay.enabled) return `خاموش · ${regionLabel(relay.region)}`;
    if (isLive(relay)) return `متصل${ping} · ${regionLabel(relay.region)}`;
    if (probe && !probe.reachable) return `در دسترس نیست · ${regionLabel(relay.region)}`;
    const item = status.get(relay.url);
    if (item?.connecting) return `در حال اتصال… · ${regionLabel(relay.region)}`;
    return `${item?.lastError || 'قطع؛ تلاش خودکار'} · ${regionLabel(relay.region)}`;
  };

  const row = (relay: BlindRelayNode) => {
    const probe = probes[relay.url];
    return (
      <li key={relay.id} className="relay-row">
        <i className={`pas-live-dot ${isLive(relay) ? 'is-live' : ''}`} />
        <div>
          <strong>{relay.name}</strong>
          <small>{describe(relay)}</small>
        </div>
        {probe && (
          <span className="text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-md border" style={{ borderColor: 'var(--pas-line)', color: probe.reachable ? 'var(--tg-green)' : 'var(--tg-danger)' }} dir="ltr">
            {probe.reachable && probe.latencyMs ? `${probe.latencyMs}ms` : 'off'}
          </span>
        )}
        {!relay.isPublic && (
          <button type="button" className="pas-icon" aria-label={`حذف ${relay.name}`} onClick={() => onChange(relays.filter((item) => item.id !== relay.id))}><Trash2 size={16} /></button>
        )}
        <input
          type="checkbox"
          aria-label={`استفاده از ${relay.name}`}
          checked={relay.enabled}
          onChange={(event) => {
            const enabled = event.currentTarget.checked;
            onChange(relays.map((item) => (item.id === relay.id ? { ...item, enabled } : item)));
          }}
        />
      </li>
    );
  };

  return (
    <div className="pas-overlay" onClick={onClose}>
      <section className="pas-dialog anim-modal" role="dialog" aria-modal="true" aria-labelledby="relay-title" onClick={(event) => event.stopPropagation()}>
        <header className="pas-dialog-head">
          <div className="pas-icon-title">
            <Globe2 size={21} />
            <div>
              <h2 id="relay-title">رله‌ها</h2>
              <p>{toFaDigits(live)} از {toFaDigits(usable.length)} رله متصل</p>
            </div>
          </div>
          <button type="button" className="pas-icon" onClick={onClose} aria-label="بستن رله‌ها"><X size={20} /></button>
        </header>
        <div className="pas-dialog-body relay-body">
          {meshOnly && <p className="relay-note">«فقط شبکهٔ محلی» روشن است و هیچ رله‌ای استفاده نمی‌شود.</p>}
          <p className="relay-note">
            پیام رمزشده هم‌زمان به همهٔ رله‌های روشن می‌رود (MQTT فوری + صندوق‌های Nostr یک‌هفته‌ای + رلهٔ شخصی). تا یکی از آن‌ها باز باشد، پیام می‌رسد.
            {waiting > 0 && <b> {toFaDigits(waiting)} پیام منتظر رسید گیرنده است.</b>}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="pas-btn pas-btn-primary pas-btn-small" onClick={() => void runProbe()} disabled={probing}>
              {probing ? <LoaderCircle size={14} className="spin" /> : <Activity size={14} />}
              {probing ? 'در حال سنجش پینگ…' : 'آزمون زندهٔ پینگ رله‌ها'}
            </button>
            <button type="button" className="pas-btn pas-btn-small" onClick={enableHealthyOnly}>
              <CheckCircle2 size={14} /> فعال‌سازی رله‌های سالم
            </button>
            {onRegionChange && (
              <select
                aria-label="ترجیح منطقه رله"
                value={preferredRegion}
                onChange={(e) => onRegionChange(e.target.value as RelayRegion)}
                className="px-2.5 py-1.5 rounded-lg border text-xs"
                style={{ borderColor: 'var(--pas-line)', background: 'var(--tg-input-bg)', color: 'var(--pas-ink)' }}
              >
                {RELAY_REGION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            )}
          </div>

          <form className="relay-add" onSubmit={(event) => { event.preventDefault(); add(); }}>
            <label htmlFor="relay-input">افزودن رلهٔ شخصی (Store-and-Forward / MQTT / Google Apps Script)</label>
            <input id="relay-input" dir="ltr" value={input} onChange={(event) => setInput(event.currentTarget.value)} placeholder="wss://relay.example.com/secret یا PGR1.…" autoComplete="off" spellCheck={false} />
            <div>
              <button type="submit" className="pas-btn pas-btn-primary" disabled={!input.trim()}><Plus size={15} /> افزودن</button>
              <button type="button" className="pas-btn" onClick={() => navigator.clipboard.readText().then(setInput).catch(() => setError('متن را در کادر جای‌گذاری کنید.'))}><ClipboardPaste size={15} /> چسباندن</button>
            </div>
            {error && <p className="pas-error" role="alert">{error}</p>}
          </form>

          <h3><Server size={15} /> رله‌های شخصی ({toFaDigits(personal.length)})</h3>
          {personal.length ? (
            <>
              <ul>{personal.map(row)}</ul>
              <button type="button" className="pas-btn pas-btn-small" onClick={() => {
                void navigator.clipboard.writeText(encodeRelayPack(personal.map((relay) => relay.url)))
                  .then(() => notify('کد رله‌ها کپی شد. آن را فقط برای افراد مورد اعتماد بفرستید.'))
                  .catch(() => setError('کپی انجام نشد.'));
              }}><Copy size={14} /> کپی کد رله‌ها برای دوستان</button>
            </>
          ) : (
            <p className="relay-note">هنوز رلهٔ شخصی ندارید. راهنمای ساخت در پوشهٔ relay مخزن است، یا می‌توانید نشانی Google Apps Script / کد PGR1 دوستتان را وارد کنید.</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3><Globe2 size={15} /> رله‌های عمومی ({toFaDigits(rankedPublic.length)})</h3>
            <div className="flex flex-wrap gap-1">
              {([
                ['all', 'همه'],
                ['live', 'متصل'],
                ['mqtt', 'MQTT'],
                ['nostr', 'صندوق Nostr'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterKind(id)}
                  className={`pas-btn pas-btn-small ${filterKind === id ? 'is-active' : ''}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ul>{rankedPublic.map(row)}</ul>
        </div>
      </section>
    </div>
  );
}
