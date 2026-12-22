'use client';

import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Globe2,
  Info,
  Link2,
  LoaderCircle,
  RefreshCw,
  Search,
  Server,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  buildXrayJson,
  extractShareLinks,
  GOOGLE_MIRROR_ROUTES,
  type ParsedShareConfig,
} from '../core/lmlRoutes';
import { LML_TELEGRAM_CHANNELS } from '../core/lmlChannels';
import { connectFetchConfigs, connectProbeRoutes, type ConnectRouteProbe } from '../core/connect';
import { cloudHealth, resolveCloud } from '../core/cloud';
import { toFaDigits } from '../core/encoding';
import { useBackLayer } from '../core/backStack';
import { nativeBridge } from '../core/native';
import '../telegram-routes.css';
import type { AppSettings } from '../core/types';

type RoutesPanelTab = 'routes' | 'configs';

interface TelegramRoutesPanelProps {
  settings: AppSettings;
  relayLive: boolean;
  onAddTelegramChannel?: (username: string) => void;
  notify: (msg: string) => void;
}

const ROUTE_NAMES: Record<string, string> = {
  'google-fronted': 'Google Fronted (t-me.translate.goog)',
  'google-translate': 'Google Translate مستقیم',
  'google-maps': 'Google Maps Front',
  'google-mail': 'Google Mail Front',
  'direct-tme': 'اتصال مستقیم t.me',
};

function downloadTextFile(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Remaining non-VPN parts of the old Shield section:
 *  - مسیرهای تلگرام و رله
 *  - کانفیگ و ۶۰۰ کانال
 * VPN engines (Aether, Psiphon, Tor, Argo), clean-IP scanner and VPN profiles are removed.
 * Telegram info ingestion continues without filter-breaker via public mirror/relay routes.
 */
export function TelegramRoutesPanel({ settings, relayLive, onAddTelegramChannel, notify }: TelegramRoutesPanelProps) {
  const cloud = resolveCloud(settings).url;
  const [tab, setTab] = useState<RoutesPanelTab>('routes');
  useBackLayer(tab === 'configs', () => setTab('routes'));

  // Telegram & Relay route tester state
  const [routeProbing, setRouteProbing] = useState(false);
  const [telegramRoutes, setTelegramRoutes] = useState<ConnectRouteProbe[]>([]);
  const [relayHealth, setRelayHealth] = useState<{ ok: boolean; version?: string; latencyMs: number } | null>(null);

  // Config parser & 600-channel discovery state (direct Xray only, no VPN chain)
  const [rawLinks, setRawLinks] = useState('');
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [channelQuery, setChannelQuery] = useState('');
  const [discoverBusy, setDiscoverBusy] = useState<string | null>(null);

  const parsedConfigs = useMemo(() => extractShareLinks(rawLinks), [rawLinks]);
  const activeConfig: ParsedShareConfig | undefined = parsedConfigs.find((c) => c.id === selectedConfigId) || parsedConfigs[0];
  const xrayJson = useMemo(() => {
    if (!activeConfig) return '';
    return JSON.stringify(buildXrayJson(activeConfig), null, 2);
  }, [activeConfig]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text);
    notify(`${label} کپی شد.`);
  };

  const probeAllRoutes = async () => {
    if (routeProbing) return;
    setRouteProbing(true);
    try {
      const t0 = performance.now();
      const healthUrl = cloud || (typeof window !== 'undefined' ? window.location.origin : '');
      const [health, tg] = await Promise.all([
        healthUrl
          ? cloudHealth(healthUrl)
              .then((h) => (h ? { ok: true, version: h.version, latencyMs: Math.max(1, Math.round(performance.now() - t0)) } : { ok: false, latencyMs: Math.max(1, Math.round(performance.now() - t0)) }))
              .catch(() => ({ ok: false, latencyMs: Math.max(1, Math.round(performance.now() - t0)) }))
          : Promise.resolve(null),
        connectProbeRoutes(cloud, 'telegram').catch(() => null),
      ]);
      setRelayHealth(health);
      if (tg?.routes) {
        setTelegramRoutes(tg.routes);
      } else if (!nativeBridge()) {
        // Fallback probe through our same-origin non-VPN server route.
        try {
          const res = await fetch(`/api/v1/connect/routes?username=telegram`, { credentials: 'omit' });
          const body = (await res.json()) as { routes?: ConnectRouteProbe[] };
          if (Array.isArray(body.routes)) setTelegramRoutes(body.routes);
        } catch { /* keep existing list */ }
      }
      notify(tg?.routes?.some((r) => r.ok) ? 'مسیرهای بدون فیلتر تلگرام آزمون و رتبه‌بندی شدند.' : 'آزمون مسیرهای تلگرام و رله انجام شد.');
    } finally {
      setRouteProbing(false);
    }
  };

  const discoverFromChannel = async (channelName: string) => {
    setDiscoverBusy(channelName);
    try {
      let res: Awaited<ReturnType<typeof connectFetchConfigs>> | null = null;
      if (cloud) {
        res = await connectFetchConfigs(cloud, channelName).catch(() => null);
      }
      if (!res && !nativeBridge()) {
        const local = await fetch(`/api/v1/connect/configs?channel=${encodeURIComponent(channelName)}`, { credentials: 'omit' });
        if (local.ok) {
          const body = (await local.json()) as Awaited<ReturnType<typeof connectFetchConfigs>>;
          if (body?.links) res = body;
        }
      }
      if (!res || !res.links.length) {
        notify(`لینک معتبری در @${channelName} پیدا نشد.`);
        return;
      }
      const added = res.links.map((l) => l.raw).join('\n');
      setRawLinks((prev) => `${added}\n${prev}`.trim());
      setTab('configs');
      notify(`${toFaDigits(res.links.length)} کانفیگ از @${channelName} (مسیر ${res.route || 'mirror'} — بدون فیلترشکن) دریافت شد.`);
    } catch {
      notify(`دریافت از @${channelName} ممکن نشد.`);
    } finally {
      setDiscoverBusy(null);
    }
  };

  const filteredChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase().replace(/^@/, '');
    const list = q ? LML_TELEGRAM_CHANNELS.filter((c) => c.toLowerCase().includes(q)) : LML_TELEGRAM_CHANNELS;
    return list.slice(0, 24);
  }, [channelQuery]);

  return (
    <main className="shield-page" dir="rtl">
      <div className="shield-wrap">
        <header className="shield-head">
          <div>
            <span className="shield-eyebrow"><Globe2 size={15} /> PASARGAD TELEGRAM · DIRECT &amp; RELAY ROUTES</span>
            <h1>مسیرهای تلگرام و کانفیگ</h1>
            <p>مسیرهای دریافت تلگرام بدون فیلترشکن، وضعیت رله، تجزیهٔ کانفیگ و بانک ۶۰۰ کانال — بدون موتورهای فیلترشکن.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="pas-btn" onClick={() => void probeAllRoutes()} disabled={routeProbing}>
              <RefreshCw size={16} className={routeProbing ? 'spin' : undefined} /> {routeProbing ? 'در حال آزمون…' : 'آزمون مسیرهای تلگرام'}
            </button>
          </div>
        </header>

        <div className="shield-note">
          <Info size={16} />
          <div>
            <strong>مسیر دریافت اطلاعات تلگرام بدون فیلترشکن باقی مانده است:</strong> دریافت پست‌ها، عکس‌ها، آلبوم‌ها و ویدئوهای کانال‌های عمومی در «گفتگوها» و «Connect» از صفحات عمومی <code>t.me</code> و مسیرهای آینه‌ای Google Translate (مثل <code>t-me.translate.goog</code>) و رله انجام می‌شود و به هیچ فیلترشکن یا تونلی وصل نمی‌شود. از بخش قبلی فقط دو بخش زیر باقی مانده‌اند.
          </div>
        </div>

        <nav className="shield-tabs" aria-label="بخش‌های مسیرهای تلگرام و کانفیگ">
          {[
            { id: 'routes' as const, label: 'مسیرهای تلگرام و رله', icon: Globe2 },
            { id: 'configs' as const, label: 'کانفیگ و ۶۰۰ کانال', icon: Server },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`shield-tab ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {tab === 'routes' && (
          <section className="shield-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2>مسیرهای دریافت بدون فیلتر تلگرام و پاسارگاد</h2>
                <p className="shield-sub">مسیرهای آینه‌ای Google Translate برای تلگرام به‌همراه رله‌های MQTT و سرویس Cloudflare — همگی بدون فیلترشکن.</p>
              </div>
              <button type="button" className="pas-btn pas-btn-primary" onClick={() => void probeAllRoutes()} disabled={routeProbing}>
                <RefreshCw size={15} className={routeProbing ? 'spin' : undefined} /> آزمون زندهٔ مسیرها
              </button>
            </div>
            <div className="shield-list">
              <div className={`shield-row ${relayLive ? 'is-ok' : ''}`}>
                <div><strong>رله‌های موازی MQTT (EMQX + HiveMQ + Mosquitto)</strong><div className="text-[11px] opacity-75" dir="ltr">wss://broker.emqx.io · wss://broker.hivemq.com · wss://test.mosquitto.org</div></div>
                <span className={`shield-badge ${relayLive ? 'ok' : 'warn'}`}>{relayLive ? 'متصل' : 'در حال اتصال'}</span>
              </div>
              {relayHealth && (
                <div className={`shield-row ${relayHealth.ok ? 'is-ok' : 'is-fail'}`}>
                  <div><strong>رلهٔ ابری Cloudflare (Connect + صندوق آفلاین + ربات)</strong><div className="text-[11px] opacity-75" dir="ltr">{cloud || 'هم‌دامنه'} {relayHealth.version ? `· v${relayHealth.version}` : ''}</div></div>
                  <span className={`shield-badge ${relayHealth.ok ? 'ok' : 'warn'}`} dir="ltr">{relayHealth.ok ? `${relayHealth.latencyMs} ms` : 'ناموفق'}</span>
                </div>
              )}
              {(telegramRoutes.length ? telegramRoutes : GOOGLE_MIRROR_ROUTES.map((r) => ({ id: r.id, ok: false, latencyMs: 0, error: 'آزمون نشده' }))).map((r) => (
                <div key={r.id} className={`shield-row ${r.latencyMs > 0 ? (r.ok ? 'is-ok' : 'is-fail') : ''}`}>
                  <div className="min-w-0">
                    <strong>{ROUTE_NAMES[r.id] || GOOGLE_MIRROR_ROUTES.find((g) => g.id === r.id)?.label || r.id}</strong>
                    <div className="text-[11px] opacity-75" dir="ltr">
                      {GOOGLE_MIRROR_ROUTES.find((g) => g.id === r.id)?.hostname || r.error || ''}
                    </div>
                  </div>
                  {r.latencyMs > 0 ? (
                    <span className={`shield-badge ${r.ok ? 'ok' : 'warn'}`} dir="ltr">
                      {r.ok ? <><CheckCircle2 size={12} /> {r.latencyMs} ms</> : <><XCircle size={12} /> ناموفق</>}
                    </span>
                  ) : (
                    <span className="shield-badge">آماده</span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'configs' && (
          <div className="shield-grid">
            <section className="shield-card">
              <h2><Link2 size={16} className="inline ml-1" /> تجزیه و ساخت کانفیگ Xray</h2>
              <p className="shield-sub">لینک‌های <code>vless://</code>، <code>vmess://</code>، <code>trojan://</code> یا <code>ss://</code> را وارد کنید تا بررسی و به JSON آمادهٔ Xray تبدیل شوند.</p>
              <label className="shield-field mt-3">لینک‌های کانفیگ
                <textarea dir="ltr" rows={5} value={rawLinks} onChange={(e) => setRawLinks(e.target.value)} placeholder="vless://...&#10;vmess://...&#10;trojan://...&#10;ss://..." />
              </label>
              {parsedConfigs.length > 0 && (
                <>
                  <div className="shield-list">
                    {parsedConfigs.map((cfg) => (
                      <button
                        key={cfg.id}
                        type="button"
                        onClick={() => setSelectedConfigId(cfg.id)}
                        className={`shield-row text-right cursor-pointer ${activeConfig?.id === cfg.id ? 'is-ok' : ''}`}
                      >
                        <div className="min-w-0">
                          <strong dir="ltr">{cfg.scheme.toUpperCase()} · {cfg.address}:{cfg.port}</strong>
                          <div className="text-[11px] opacity-75">{cfg.remark || `${cfg.network} / ${cfg.security}`}</div>
                        </div>
                        <span className="shield-badge">{cfg.security}</span>
                      </button>
                    ))}
                  </div>
                  <pre className="shield-code">{xrayJson}</pre>
                  <div className="flex gap-2 mt-2">
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => copyText(xrayJson, 'کانفیگ Xray')}><Copy size={13} /> کپی JSON</button>
                    <button type="button" className="pas-btn pas-btn-small" onClick={() => downloadTextFile('pasargad-xray-config.json', xrayJson)}><Download size={13} /> دانلود JSON</button>
                  </div>
                </>
              )}
            </section>

            <section className="shield-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2>بانک {toFaDigits(LML_TELEGRAM_CHANNELS.length)} کانال عمومی</h2>
                  <p className="shield-sub">کشف لینک کانفیگ بدون فیلترشکن از مسیر آینهٔ Google یا افزودن کانال به «گفتگوها» (دریافت تلگرام بدون فیلترشکن).</p>
                </div>
                <div className="connect-search-box">
                  <Search size={14} />
                  <input value={channelQuery} onChange={(e) => setChannelQuery(e.target.value)} placeholder="جستجو در ۶۰۰ کانال…" dir="ltr" />
                </div>
              </div>
              <div className="shield-list">
                {filteredChannels.map((name) => (
                  <div key={name} className="shield-row">
                    <span dir="ltr" className="font-semibold text-xs">@{name}</span>
                    <div className="flex gap-1.5">
                      <button type="button" className="pas-btn pas-btn-small" disabled={discoverBusy === name} onClick={() => void discoverFromChannel(name)}>
                        {discoverBusy === name ? <LoaderCircle size={12} className="spin" /> : <Zap size={12} />} استخراج
                      </button>
                      {onAddTelegramChannel && (
                        <button type="button" className="pas-btn pas-btn-small" onClick={() => onAddTelegramChannel(name)}>افزودن به چت</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
