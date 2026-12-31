import {
  Bluetooth,
  CheckCheck,
  Clock,
  MapPin,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { formatTimeFa, toFaDigits } from '../core/encoding';
import type { NativeMeshReadiness } from '../core/native';
import type { OutboxRecord } from '../core/persistentDtn';

export type RadarLifecycle = 'idle' | 'starting' | 'scanning' | 'error';

export interface NearbyRadarProps {
  lifecycle: RadarLifecycle;
  discovered: number;
  connected: number;
  authenticated: number;
  waiting: number;
  readiness: NativeMeshReadiness | null;
  outbox: OutboxRecord[];
  carriedCount?: number;
  offlineMode: boolean;
  onRetry?: () => void;
  onFlushOutbox?: () => void;
  compact?: boolean;
}

function classifyOutboxStatus(record: OutboxRecord): {
  kind: 'recipient' | 'peer' | 'queued';
  label: string;
} {
  if (record.status === 'delivered') {
    return { kind: 'recipient', label: 'تحویل مخاطب' };
  }
  const handedToPeer = record.attemptedRoutes.some((r) =>
    r === 'bluetooth' || r === 'wifi-lan' || r === 'broadcast' || r === 'mqtt' || r === 'nostr' || r === 'worker',
  );
  if (handedToPeer || record.retryCount > 0) {
    return { kind: 'peer', label: 'تلاش ارسال از مسیر ثبت شده · منتظر رسید' };
  }
  return { kind: 'queued', label: 'در صف ارسال' };
}

export function NearbyRadar({
  lifecycle,
  discovered,
  connected,
  authenticated,
  waiting,
  readiness,
  outbox,
  carriedCount = 0,
  offlineMode,
  onRetry,
  onFlushOutbox,
  compact = false,
}: NearbyRadarProps) {
  const isScanning = lifecycle === 'scanning' || lifecycle === 'starting';
  const totalNodes = Math.max(discovered, connected, authenticated);
  const visibleNodes = Math.min(totalNodes, 6);

  const btOk = readiness ? readiness.bluetoothEnabled : null;
  const wifiOk = readiness ? readiness.wifiEnabled : null;
  const locOk = readiness ? readiness.locationEnabled : null;
  const permOk = readiness ? readiness.permissionsGranted : null;

  const recentOutbox = [...outbox]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, compact ? 3 : 5);

  const headline =
    authenticated > 0
      ? `${toFaDigits(authenticated)} پاسارگاد احرازشده متصل`
      : connected > 0
        ? `${toFaDigits(connected)} پاسارگاد نزدیک متصل`
        : discovered > 0
          ? `${toFaDigits(discovered)} پاسارگاد نزدیک پیدا شد`
          : lifecycle === 'error'
            ? 'رادار متوقف است · رادیو یا مجوز را بررسی کن'
            : lifecycle === 'starting'
              ? 'در حال روشن کردن رادار آفلاین…'
              : isScanning
                ? 'در حال اسکن پاسارگادهای نزدیک…'
                : offlineMode
                  ? 'آمادهٔ اسکن آفلاین'
                  : 'حالت آنلاین فعال است';

  return (
    <div className={compact ? 'nearby-radar is-compact' : 'nearby-radar'}>
      <div className="nearby-radar-stage" aria-hidden="true">
        <div className={isScanning ? 'radar-rings is-active' : 'radar-rings'}>
          <span className="radar-ring r1" />
          <span className="radar-ring r2" />
          <span className="radar-ring r3" />
          {isScanning && <span className="radar-sweep" />}
        </div>

        <div className={connected > 0 ? 'radar-core is-connected' : 'radar-core'}>
          <Radio size={compact ? 18 : 22} />
        </div>

        {Array.from({ length: visibleNodes }).map((_, index) => {
          const angle = (index / Math.max(1, visibleNodes)) * Math.PI * 2 - Math.PI / 2;
          const radius = index < authenticated ? 34 : index < connected ? 42 : 48;
          const x = 50 + Math.cos(angle) * radius;
          const y = 50 + Math.sin(angle) * radius;
          const stateClass =
            index < authenticated
              ? 'is-auth'
              : index < connected
                ? 'is-connected'
                : 'is-found';
          return (
            <span
              key={index}
              className={`radar-peer-dot ${stateClass}`}
              style={{ left: `${x}%`, top: `${y}%` }}
              title={
                index < authenticated
                  ? 'همتای احرازشده'
                  : index < connected
                    ? 'همتای متصل'
                    : 'دستگاه کشف‌شده'
              }
            >
              {index < authenticated ? <ShieldCheck size={12} /> : <Smartphone size={11} />}
            </span>
          );
        })}
      </div>

      <div className="nearby-radar-head">
        <strong>{headline}</strong>
        <span className={connected > 0 ? 'pas-live-dot is-live' : 'pas-live-dot'} />
      </div>

      <div className="nearby-radar-metrics">
        <div className="radar-metric">
          <span>کشف‌شده</span>
          <strong>{toFaDigits(discovered)}</strong>
        </div>
        <div className="radar-metric">
          <span>متصل</span>
          <strong className={connected > 0 ? 'is-accent' : ''}>{toFaDigits(connected)}</strong>
        </div>
        <div className="radar-metric">
          <span>احرازشده</span>
          <strong className={authenticated > 0 ? 'is-green' : ''}>{toFaDigits(authenticated)}</strong>
        </div>
        <div className="radar-metric">
          <span>صندوق خروجی</span>
          <strong className={waiting > 0 ? 'is-amber' : ''}>{toFaDigits(waiting)}</strong>
        </div>
      </div>

      <div className="nearby-radar-radios">
        <span className={`radar-pill ${btOk === true ? 'is-ok' : btOk === false ? 'is-off' : ''}`}>
          <Bluetooth size={12} />
          بلوتوث {btOk === null ? '—' : btOk ? 'روشن' : 'خاموش'}
        </span>
        <span className={`radar-pill ${wifiOk === true ? 'is-ok' : wifiOk === false ? 'is-off' : ''}`}>
          <Wifi size={12} />
          وای‌فای {wifiOk === null ? '—' : wifiOk ? 'روشن' : 'خاموش'}
        </span>
        {locOk === false && (
          <span className="radar-pill is-off">
            <MapPin size={12} />
            مکان‌یابی خاموش
          </span>
        )}
        {permOk === false && (
          <span className="radar-pill is-off">
            مجوز نزدیک لازم است
          </span>
        )}
        {carriedCount > 0 && (
          <span className="radar-pill is-ok">
            {toFaDigits(carriedCount)} بستهٔ عبوری
          </span>
        )}
      </div>

      {recentOutbox.length > 0 && (
        <div className="nearby-radar-outbox">
          <div className="nearby-radar-outbox-title">
            <span>وضعیت ارسال پیام‌های آفلاین</span>
            {onFlushOutbox && waiting > 0 && (
              <button type="button" className="pas-btn pas-btn-small" onClick={onFlushOutbox}>
                <Send size={12} /> ارسال الان
              </button>
            )}
          </div>
          {recentOutbox.map((record) => {
            const st = classifyOutboxStatus(record);
            return (
              <div key={record.id} className={`radar-outbox-row is-${st.kind}`}>
                <span className="radar-outbox-icon">
                  {st.kind === 'recipient' ? (
                    <CheckCheck size={14} />
                  ) : st.kind === 'peer' ? (
                    <Send size={13} />
                  ) : (
                    <Clock size={13} />
                  )}
                </span>
                <span className="radar-outbox-label">{st.label}</span>
                <time className="radar-outbox-time">{formatTimeFa(record.createdAt)}</time>
              </div>
            );
          })}
        </div>
      )}

      {(onRetry || (onFlushOutbox && waiting > 0 && recentOutbox.length === 0)) && (
        <div className="nearby-radar-actions">
          {onRetry && (
            <button type="button" className="pas-btn pas-btn-small" onClick={onRetry}>
              <RefreshCw size={13} /> اسکن مجدد
            </button>
          )}
          {onFlushOutbox && waiting > 0 && recentOutbox.length === 0 && (
            <button type="button" className="pas-btn pas-btn-small pas-btn-primary" onClick={onFlushOutbox}>
              <Send size={13} /> ارسال صف ({toFaDigits(waiting)})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
