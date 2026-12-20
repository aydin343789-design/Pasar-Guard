import { useCallback, useEffect, useState } from 'react';
import { Download, File, Image, LoaderCircle, Radio, RefreshCw, Video } from 'lucide-react';
import { connectAddChannel, connectListChannels, connectListPosts, connectStatus, connectSyncChannel, type ConnectChannel, type ConnectPost, type ConnectStatus } from '../core/connect';
import { resolveCloud } from '../core/cloud';
import type { AppSettings, LocalIdentity } from '../core/types';

const CONNECT_CHANNELS_KEY = 'pasargad_connect_channels_v1';
function publishChannels(channels: ConnectChannel[]) {
  try { localStorage.setItem(CONNECT_CHANNELS_KEY, JSON.stringify(channels)); window.dispatchEvent(new CustomEvent('pasargad-connect-channels', { detail: channels })); } catch { /* storage can be unavailable */ }
}

export function ConnectPanel({ identity, settings, notify }: { identity: LocalIdentity; settings: AppSettings; notify: (message: string) => void }) {
  const cloud = resolveCloud(settings).url || 'https://pasargad-relay.aydin34378.workers.dev';
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [channels, setChannels] = useState<ConnectChannel[]>([]);
  const [posts, setPosts] = useState<Record<string, ConnectPost[]>>({});
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!cloud) return;
    setLoading(true); setError('');
    try {
      const [s, c] = await Promise.all([connectStatus(cloud), connectListChannels(cloud)]);
      setStatus(s.status); setChannels(c.channels); publishChannels(c.channels);
      const entries = await Promise.all(c.channels.map(async (channel) => [channel.id, (await connectListPosts(cloud, channel.id)).posts] as const));
      setPosts(Object.fromEntries(entries));
    } catch (e) { setError((e as Error).message || 'اتصال به Connect ممکن نشد.'); }
    finally { setLoading(false); }
  }, [cloud]);
  useEffect(() => { void refresh(); }, [refresh]);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = username.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{4,64}$/.test(value)) { setError('شناسهٔ عمومی کانال را مانند @example_channel وارد کنید.'); return; }
    setBusy(true); setError('');
    try { await connectAddChannel(cloud, identity, value); setUsername(''); await refresh(); notify('کانال به Pasargad Connect اضافه شد.'); }
    catch (e) { setError((e as Error).message || 'افزودن کانال انجام نشد.'); }
    finally { setBusy(false); }
  };
  const sync = async (channel: ConnectChannel) => {
    setBusy(true); setError('');
    try { const result = await connectSyncChannel(cloud, identity, channel.id); await refresh(); notify(`${result.imported} پست جدید دریافت شد.`); }
    catch (e) { setError((e as Error).message || 'همگام‌سازی انجام نشد.'); }
    finally { setBusy(false); }
  };

  return <main className="connect-page" dir="rtl">
    <header className="connect-hero"><div><span className="connect-eyebrow"><Radio size={15} /> PASARGAD CONNECT</span><h1>کانال‌های عمومی تلگرام</h1><p>پست، ویدئو و فایل‌های کانال‌های عمومی را از cache کنترل‌شدهٔ Cloudflare دریافت کنید.</p></div><button className="pas-btn" type="button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={16} /> تازه‌سازی</button></header>
    <section className={`connect-status ${status?.enabled ? 'is-ready' : 'is-off'}`}><strong>{status?.enabled ? 'منبع دریافت فعال است' : 'منبع دریافت هنوز تنظیم نشده است'}</strong><span>{status?.enabled ? 'دریافت از طریق ingest مجاز سمت سرور انجام می‌شود.' : 'مدیر باید CONNECT_INGEST_URL و secret لازم را در Cloudflare تنظیم کند؛ هیچ توکنی داخل APK نیست.'}</span></section>
    <form className="connect-add" onSubmit={add}><div><label htmlFor="connect-channel">افزودن کانال عمومی</label><input id="connect-channel" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="@channel_username" dir="ltr" /></div><button className="pas-btn pas-btn-primary" type="submit" disabled={busy || !cloud}>{busy ? <LoaderCircle className="spin" size={16} /> : null} افزودن</button></form>
    {error && <p className="connect-error" role="alert">{error}</p>}
    {loading ? <div className="connect-empty"><LoaderCircle className="spin" size={28} /> در حال بارگذاری…</div> : channels.length === 0 ? <div className="connect-empty"><Radio size={28} /><h2>هنوز کانالی اضافه نشده است</h2><p>شناسهٔ عمومی یک کانال را وارد کنید. کانال خصوصی و پیام خصوصی پشتیبانی نمی‌شود.</p></div> : <div className="connect-channels">{channels.map((channel) => <section className="connect-channel" key={channel.id}><div className="connect-channel-head"><div><h2 dir="ltr">@{channel.username}</h2><small>{channel.title} · {channel.postCount} پست cache شده</small></div><button className="pas-btn pas-btn-small" type="button" onClick={() => void sync(channel)} disabled={busy}><RefreshCw size={14} /> sync</button></div><div className="connect-posts">{(posts[channel.id] || []).map((post) => <article className="connect-post" key={post.id}><time>{new Date(post.publishedAt).toLocaleString('fa-IR')}</time><p>{post.text || post.caption || 'بدون متن'}</p>{post.media.map((media, index) => <div className="connect-media" key={`${post.id}-${index}`}>{media.url ? <>{media.kind === 'video' ? <video controls preload="metadata" src={media.url} /> : media.kind === 'photo' ? <img loading="lazy" src={media.url} alt={media.name || ''} /> : <a href={media.url} target="_blank" rel="noreferrer"><File size={18} /> {media.name || 'دریافت فایل'} <Download size={15} /></a>}</> : <span>{media.kind === 'video' ? <Video size={18} /> : media.kind === 'photo' ? <Image size={18} /> : <File size={18} />} رسانه در صف دریافت است.</span>}</div>)}</article>)}</div></section>)}</div>}
  </main>;
}
