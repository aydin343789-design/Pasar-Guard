import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, Radio, RefreshCw } from 'lucide-react';
import {
  connectAddChannel,
  connectListSnapshot,
  type ConnectChannel,
  type ConnectPostsByChannel,
  type ConnectStatus,
} from '../core/connect';
import { resolveCloud } from '../core/cloud';
import type { AppSettings, LocalIdentity } from '../core/types';

interface ConnectPanelProps {
  identity: LocalIdentity;
  settings: AppSettings;
  notify: (message: string) => void;
  onSnapshot: (channels: ConnectChannel[], posts: ConnectPostsByChannel) => void;
  onAdded: () => void;
}

export function ConnectPanel({ identity, settings, notify, onSnapshot, onAdded }: ConnectPanelProps) {
  const cloud = resolveCloud(settings).url;
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!cloud) return;
    setLoading(true);
    setError('');
    try {
      const snapshot = await connectListSnapshot(cloud);
      setStatus(snapshot.status);
      onSnapshot(snapshot.channels, snapshot.posts);
    } catch (e) {
      setError((e as Error).message || 'اتصال به Connect ممکن نشد.');
    } finally {
      setLoading(false);
    }
  }, [cloud, onSnapshot]);

  useEffect(() => { void refresh(); }, [refresh]);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{4,64}$/.test(value)) {
      setError('شناسهٔ عمومی کانال را مانند @example_channel وارد کنید.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await connectAddChannel(cloud, identity, value);
      setUsername('');
      await refresh();
      notify('کانال به Pasargad اضافه شد و در صفحهٔ گفتگوها قرار گرفت.');
      onAdded();
    } catch (e) {
      setError((e as Error).message || 'افزودن کانال انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="connect-page" dir="rtl">
      <header className="connect-hero">
        <div>
          <span className="connect-eyebrow"><Radio size={15} /> PASARGAD CONNECT</span>
          <h1>افزودن کانال عمومی تلگرام</h1>
          <p>فقط شناسهٔ عمومی کانال را وارد کنید. کانال و پست‌های آن در صفحهٔ «گفتگوها» و مثل سایر کانال‌های پاسارگاد باز می‌شوند.</p>
        </div>
        <button className="pas-btn" type="button" onClick={() => void refresh()} disabled={loading || busy}>
          <RefreshCw size={16} className={loading ? 'spin' : undefined} /> تازه‌سازی
        </button>
      </header>

      <section className={`connect-status ${status?.enabled ? 'is-ready' : 'is-off'}`}>
        <strong>{status?.enabled ? 'منبع دریافت فعال است' : 'منبع دریافت هنوز تنظیم نشده است'}</strong>
        <span>{status?.enabled ? 'پس از افزودن، پست‌ها در همان کانال در صفحهٔ اصلی نمایش داده می‌شوند.' : 'مدیر باید CONNECT_INGEST_URL و secret لازم را در Cloudflare تنظیم کند؛ هیچ توکنی داخل APK نیست.'}</span>
      </section>

      <form className="connect-add" onSubmit={add}>
        <div>
          <label htmlFor="connect-channel">افزودن کانال عمومی</label>
          <input
            id="connect-channel"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="@channel_username"
            dir="ltr"
            autoComplete="off"
          />
        </div>
        <button className="pas-btn pas-btn-primary" type="submit" disabled={busy || !cloud}>
          {busy ? <LoaderCircle className="spin" size={16} /> : null} افزودن به پاسارگاد
        </button>
      </form>

      {error && <p className="connect-error" role="alert">{error}</p>}
      {loading && <p className="connect-error" role="status"><LoaderCircle className="spin" size={15} /> در حال به‌روزرسانی اطلاعات…</p>}
    </main>
  );
}
