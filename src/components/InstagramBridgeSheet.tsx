import { useState } from 'react';
import {
  Camera, ExternalLink, Film, LogOut, MessageCircle, RefreshCw, Send, ShieldCheck, X,
} from 'lucide-react';
import {
  igLoadConversations, igLoadFeed, igLoadProfile, igLoadStories, igSendMessage, proxyIgMediaUrl,
  type IgConversation, type IgMediaItem, type IgProfile, type IgStoryItem,
} from '../core/instagramBridge';
import { toFaDigits } from '../core/encoding';
import { useBackLayer } from '../core/backStack';

type BridgeTab = 'feed' | 'stories' | 'dm';

export function InstagramBridgeSheet({
  onClose,
  notify,
  baseUrl,
}: {
  onClose: () => void;
  notify: (msg: string) => void;
  baseUrl: string;
}) {
  useBackLayer(true, onClose);
  // Token stays strictly in React memory — never saved to localStorage or server disk.
  const [tokenInput, setTokenInput] = useState('');
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<IgProfile | null>(null);
  const [feed, setFeed] = useState<IgMediaItem[]>([]);
  const [stories, setStories] = useState<IgStoryItem[]>([]);
  const [conversations, setConversations] = useState<IgConversation[]>([]);
  const [tab, setTab] = useState<BridgeTab>('feed');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dmError, setDmError] = useState('');
  const [storiesError, setStoriesError] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  const loadAll = async (activeToken: string) => {
    setLoading(true);
    setError('');
    setDmError('');
    setStoriesError('');
    const profRes = await igLoadProfile(baseUrl, activeToken);
    if (!profRes.ok) {
      setError(profRes.error);
      setLoading(false);
      return;
    }
    const me = profRes.data.profile;
    setProfile(me);
    setToken(activeToken);

    const [feedRes, storyRes, dmRes] = await Promise.all([
      igLoadFeed(baseUrl, activeToken, 20),
      igLoadStories(baseUrl, activeToken, me.id),
      igLoadConversations(baseUrl, activeToken),
    ]);

    if (feedRes.ok) setFeed(feedRes.data.items);
    else setError(feedRes.error);

    if (storyRes.ok) setStories(storyRes.data.items);
    else setStoriesError(storyRes.error);

    if (dmRes.ok) setConversations(dmRes.data.conversations);
    else setDmError(dmRes.error);

    setLoading(false);
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (cleaned.length < 24) {
      setError('لطفاً توکن رسمی معتبر Instagram Graph API را وارد کنید.');
      return;
    }
    await loadAll(cleaned);
    setTokenInput('');
  };

  const handleDisconnect = () => {
    setToken('');
    setTokenInput('');
    setProfile(null);
    setFeed([]);
    setStories([]);
    setConversations([]);
    setError('');
    setDmError('');
    setStoriesError('');
    notify('اتصال پل اینستاگرام قطع و توکن از حافظه پاک شد.');
  };

  const handleSendReply = async (convId: string, recipientId: string) => {
    const text = (replyText[convId] || '').trim();
    if (!text || !token) return;
    setSendingTo(convId);
    const res = await igSendMessage(baseUrl, token, recipientId, text);
    setSendingTo(null);
    if (!res.ok) {
      notify(res.error);
      return;
    }
    setReplyText((prev) => ({ ...prev, [convId]: '' }));
    notify('پیام دایرکت از طریق API رسمی ارسال شد.');
    const refreshed = await igLoadConversations(baseUrl, token);
    if (refreshed.ok) setConversations(refreshed.data.conversations);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style={{ backgroundColor: 'rgba(0,0,0,0.65)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] rounded-2xl border overflow-hidden flex flex-col"
        style={{ backgroundColor: 'var(--tg-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' }}
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--tg-border)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #f58529, #dd2a7b, #8134af)' }}>
              <Camera size={18} color="#fff" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm truncate">پل واقعی اینستاگرام (بدون فیلترشکن)</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--tg-text-secondary)' }}>
                {profile ? `متصل به @${profile.username} از طریق graph.instagram.com` : 'اتصال رسمی Meta Graph API بدون ذخیره رمز'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {token && (
              <>
                <button
                  type="button"
                  onClick={() => void loadAll(token)}
                  disabled={loading}
                  className="p-2 rounded-lg hover:bg-[var(--tg-bg-hover)] cursor-pointer"
                  title="به‌روزرسانی"
                >
                  <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="p-2 rounded-lg hover:bg-[var(--tg-bg-hover)] cursor-pointer text-rose-500"
                  title="قطع اتصال و پاک‌کردن توکن"
                >
                  <LogOut size={16} />
                </button>
              </>
            )}
            <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-[var(--tg-bg-hover)] cursor-pointer">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!profile ? (
            <div className="space-y-4">
              <div className="rounded-xl p-3.5 text-xs leading-relaxed border space-y-2" style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}>
                <div className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--tg-green)' }}>
                  <ShieldCheck size={15} />
                  اتصال واقعی و امن (بدون اسکرپینگ و بدون پسورد)
                </div>
                <p style={{ color: 'var(--tg-text-secondary)' }}>
                  تمام درخواست‌ها و پخش ویدئوی ریلز/استوری از سرور پل (رله) عبور می‌کند تا در ایران بدون فیلترشکن بارگذاری شود.
                  این بخش دقیقاً مانند ربات تلگرام فقط با <b>توکن رسمی Meta Instagram Graph API</b> کار می‌کند و هیچ دادهٔ ساختگی نمایش نمی‌دهد.
                </p>
                <ul className="list-disc pr-4 space-y-1 text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                  <li>توکن فقط در حافظه موقت همین نشست نگهداری می‌شود و روی سرور یا دیسک ذخیره نمی‌شود.</li>
                  <li>برای نمایش استوری‌ها و ارسال/دریافت دایرکت، حساب باید Creator یا Business باشد و مجوز <code>instagram_manage_messages</code> روی توکن فعال باشد.</li>
                  <li>برای ساخت توکن رسمی: پنل Meta for Developers → انتخاب/ساخت اپ → Instagram → API setup with Instagram business login → Generate token.</li>
                </ul>
                <div className="pt-1 flex flex-wrap gap-2">
                  <a
                    href="https://developers.facebook.com/apps/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-white transition-opacity hover:opacity-90"
                    style={{ background: 'linear-gradient(90deg, #dd2a7b, #8134af)' }}
                  >
                    ورود به Meta و دریافت توکن
                    <ExternalLink size={12} />
                  </a>
                  <a
                    href="https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border hover:opacity-85"
                    style={{ borderColor: 'var(--tg-border)', backgroundColor: 'var(--tg-bg)', color: 'var(--tg-text)' }}
                  >
                    راهنمای رسمی دریافت توکن
                    <ExternalLink size={12} />
                  </a>
                  <a
                    href="https://developers.facebook.com/tools/explorer/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border hover:opacity-85"
                    style={{ borderColor: 'var(--tg-border)', backgroundColor: 'var(--tg-bg)', color: 'var(--tg-text)' }}
                  >
                    Graph API Explorer
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>

              <form onSubmit={(e) => void handleConnect(e)} className="space-y-3">
                <label className="block text-xs font-bold">توکن دسترسی اینستاگرام (User Access Token)</label>
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="IGAA..."
                  dir="ltr"
                  className="w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono"
                  style={{ backgroundColor: 'var(--tg-search-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' }}
                />
                {error && <div className="text-xs text-rose-500 font-medium">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl text-sm font-bold text-white cursor-pointer disabled:opacity-60"
                  style={{ background: 'linear-gradient(90deg, #dd2a7b, #8134af)' }}
                >
                  {loading ? 'در حال اتصال به graph.instagram.com...' : 'اتصال واقعی به اینستاگرام'}
                </button>
              </form>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl border" style={{ backgroundColor: 'var(--tg-code-bg)', borderColor: 'var(--tg-border)' }}>
                <div className="flex items-center gap-3 min-w-0">
                  {profile.profile_picture_url ? (
                    <img src={proxyIgMediaUrl(profile.profile_picture_url, baseUrl)} alt="" className="w-11 h-11 rounded-full object-cover" />
                  ) : (
                    <div className="w-11 h-11 rounded-full flex items-center justify-center bg-pink-600/20 text-pink-500 font-bold">
                      {profile.username.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate" dir="ltr">@{profile.username}</div>
                    <div className="text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                      {profile.account_type || 'PERSONAL'} · {toFaDigits(profile.media_count || feed.length)} پست
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg" style={{ backgroundColor: 'var(--tg-search-bg)' }}>
                  <button
                    type="button"
                    onClick={() => setTab('feed')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-bold cursor-pointer ${tab === 'feed' ? 'bg-[var(--tg-bg)] shadow-sm' : ''}`}
                  >
                    ریلز و پست
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('stories')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-bold cursor-pointer ${tab === 'stories' ? 'bg-[var(--tg-bg)] shadow-sm' : ''}`}
                  >
                    استوری ({toFaDigits(stories.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('dm')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-bold cursor-pointer ${tab === 'dm' ? 'bg-[var(--tg-bg)] shadow-sm' : ''}`}
                  >
                    دایرکت
                  </button>
                </div>
              </div>

              {error && <div className="text-xs text-rose-500">{error}</div>}

              {tab === 'feed' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {feed.length === 0 && (
                    <div className="col-span-full text-center text-xs py-8" style={{ color: 'var(--tg-text-secondary)' }}>
                      پستی از این حساب برگردانده نشد.
                    </div>
                  )}
                  {feed.map((item) => {
                    const isVideo = item.media_type === 'VIDEO';
                    const src = proxyIgMediaUrl(item.media_url, baseUrl);
                    const poster = proxyIgMediaUrl(item.thumbnail_url, baseUrl);
                    return (
                      <article key={item.id} className="rounded-xl border overflow-hidden flex flex-col" style={{ borderColor: 'var(--tg-border)', backgroundColor: 'var(--tg-code-bg)' }}>
                        <div className="relative bg-black aspect-[4/5] flex items-center justify-center overflow-hidden">
                          {isVideo && src ? (
                            <video src={src} poster={poster || undefined} controls playsInline className="w-full h-full object-cover" />
                          ) : src ? (
                            <img src={src} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Film size={28} className="text-zinc-500" />
                          )}
                          {item.media_product_type === 'REELS' && (
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold">
                              REEL
                            </span>
                          )}
                        </div>
                        <div className="p-2.5 space-y-1.5 text-xs">
                          <p className="line-clamp-2 leading-relaxed">{item.caption || 'بدون کپشن'}</p>
                          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--tg-text-secondary)' }}>
                            <span>
                              {item.like_count !== undefined ? `♥ ${toFaDigits(item.like_count)}` : ''}
                              {item.comments_count !== undefined ? ` · 💬 ${toFaDigits(item.comments_count)}` : ''}
                            </span>
                            {item.permalink && /^https:\/\/(?:www\.)?instagram\.com\//i.test(item.permalink) && (
                              <a href={item.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                                لینک اصلی <ExternalLink size={11} />
                              </a>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {tab === 'stories' && (
                <div className="space-y-3">
                  {storiesError && (
                    <div className="text-xs px-3 py-2 rounded-xl border text-amber-600" style={{ borderColor: 'var(--tg-border)' }}>
                      {storiesError}
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {stories.length === 0 && !storiesError && (
                      <div className="col-span-full text-center text-xs py-8" style={{ color: 'var(--tg-text-secondary)' }}>
                        در ۲۴ ساعت گذشته استوری فعالی روی این حساب وجود ندارد.
                      </div>
                    )}
                    {stories.map((st) => (
                      <div key={st.id} className="rounded-xl overflow-hidden border bg-black aspect-[9/16]" style={{ borderColor: 'var(--tg-border)' }}>
                        {st.media_type === 'VIDEO' && st.media_url ? (
                          <video src={proxyIgMediaUrl(st.media_url, baseUrl)} controls playsInline className="w-full h-full object-cover" />
                        ) : st.media_url ? (
                          <img src={proxyIgMediaUrl(st.media_url, baseUrl)} alt="" className="w-full h-full object-cover" />
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'dm' && (
                <div className="space-y-3">
                  {dmError && (
                    <div className="text-xs px-3 py-2 rounded-xl border text-amber-600" style={{ borderColor: 'var(--tg-border)' }}>
                      {dmError}
                      <div className="mt-1 opacity-80">نکته: دسترسی به دایرکت نیازمند حساب Creator/Business و مجوز رسمی <code>instagram_manage_messages</code> است.</div>
                    </div>
                  )}
                  {conversations.length === 0 && !dmError && (
                    <div className="text-center text-xs py-8" style={{ color: 'var(--tg-text-secondary)' }}>
                      گفت‌وگوی دایرکتی یافت نشد.
                    </div>
                  )}
                  {conversations.map((conv) => {
                    const peer = conv.participants?.data?.find((p) => p.id !== profile.id);
                    const msgs = [...(conv.messages?.data || [])].reverse();
                    return (
                      <div key={conv.id} className="rounded-xl border p-3 space-y-2.5" style={{ borderColor: 'var(--tg-border)', backgroundColor: 'var(--tg-code-bg)' }}>
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span className="inline-flex items-center gap-1.5" dir="ltr">
                            <MessageCircle size={14} /> @{peer?.username || peer?.id || 'user'}
                          </span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {msgs.map((m) => {
                            const mine = m.from?.id === profile.id;
                            return (
                              <div key={m.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                                <div
                                  className="max-w-[82%] px-3 py-1.5 rounded-xl text-xs"
                                  style={{
                                    backgroundColor: mine ? 'var(--tg-accent)' : 'var(--tg-search-bg)',
                                    color: mine ? '#fff' : 'var(--tg-text)',
                                  }}
                                >
                                  {m.message || 'پیام رسانه‌ای'}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {peer?.id && (
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={replyText[conv.id] || ''}
                              onChange={(e) => setReplyText((prev) => ({ ...prev, [conv.id]: e.target.value }))}
                              placeholder="پاسخ مستقیم در دایرکت..."
                              className="flex-1 px-3 py-1.5 rounded-lg border text-xs"
                              style={{ backgroundColor: 'var(--tg-bg)', borderColor: 'var(--tg-border)', color: 'var(--tg-text)' }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSendReply(conv.id, peer.id);
                              }}
                            />
                            <button
                              type="button"
                              disabled={sendingTo === conv.id}
                              onClick={() => void handleSendReply(conv.id, peer.id)}
                              className="p-2 rounded-lg text-white cursor-pointer disabled:opacity-50"
                              style={{ backgroundColor: 'var(--tg-accent)' }}
                            >
                              <Send size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
