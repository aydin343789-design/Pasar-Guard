import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Link2, MessageCircle, Search, Send, SendHorizontal, X } from 'lucide-react';
import { useBackLayer } from '../core/backStack';
import { toFaDigits } from '../core/encoding';
import type { Chat, ChatMessage, Contact } from '../core/types';
import { Avatar } from './Avatar';
import type { CyrusViewPost } from './CyrusPlayback';

function formatShortTime(ts: number) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'همین الان';
  if (diff < 3_600_000) return `${toFaDigits(Math.floor(diff / 60_000))} د`;
  if (diff < 86_400_000) return `${toFaDigits(Math.floor(diff / 3_600_000))} س`;
  return new Date(ts).toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' });
}

function buildSharePayload(post: CyrusViewPost, note: string) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = post.sample ? 'cyrus' : `cyrus/${post.id}`;
  const kindLabel = post.format === 'story' ? 'استوری' : 'ریلز';
  const lines = [
    note.trim(),
    `${kindLabel} از ${post.profile.name}${post.caption ? `: «${post.caption}»` : ''}`,
    post.sample ? '' : url.href,
  ].filter(Boolean);
  return lines.join('\n');
}

export function InstagramDirectSheet({
  mode,
  sharePost,
  chats,
  contacts,
  messages,
  onClose,
  onOpenChat,
  onSendDirectToChat,
  onOpenMessenger,
  onExternalShare,
  notify,
}: {
  mode: 'inbox' | 'share';
  sharePost?: CyrusViewPost | null;
  chats: Chat[];
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  onSendDirectToChat: (chatId: string, text: string) => Promise<boolean | void> | boolean | void;
  onOpenMessenger?: () => void;
  onExternalShare?: (post: CyrusViewPost) => void;
  notify: (message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const [sentIds, setSentIds] = useState<Set<string>>(() => new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const threadEndRef = useRef<HTMLDivElement>(null);

  useBackLayer(true, () => {
    if (activeThreadId) setActiveThreadId(null);
    else onClose();
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeThreadId) setActiveThreadId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeThreadId, onClose]);

  const directChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chats
      .filter((c) => c.kind === 'direct' && !c.aiAssistant && !c.botPlatform)
      .filter((c) => {
        if (!q) return true;
        const contact = contacts.find((p) => p.id === c.contactId);
        return (
          c.title.toLowerCase().includes(q) ||
          (c.subtitle || '').toLowerCase().includes(q) ||
          (contact?.handle || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
  }, [chats, contacts, query]);

  const activeThread = useMemo(
    () => directChats.find((c) => c.id === activeThreadId) || chats.find((c) => c.id === activeThreadId) || null,
    [activeThreadId, chats, directChats],
  );

  const threadMessages = useMemo(
    () => (activeThread ? (messages[activeThread.id] || []).slice(-30) : []),
    [activeThread, messages],
  );

  useEffect(() => {
    if (activeThread) threadEndRef.current?.scrollIntoView({ block: 'end' });
  }, [activeThread, threadMessages.length]);

  const handleSendShare = async (chatId: string) => {
    if (!sharePost || busyId === chatId) return;
    setBusyId(chatId);
    try {
      const payload = buildSharePayload(sharePost, note);
      const ok = await onSendDirectToChat(chatId, payload);
      if (ok === false) {
        notify('ارسال در دایرکت انجام نشد.');
        return;
      }
      setSentIds((prev) => new Set(prev).add(chatId));
      notify('در دایرکت رمزنگاری‌شده ارسال شد.');
    } catch {
      notify('ارسال در دایرکت انجام نشد.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendInline = async (e: FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!activeThread || !clean || busyId) return;
    setBusyId(activeThread.id);
    try {
      const ok = await onSendDirectToChat(activeThread.id, clean);
      if (ok === false) {
        notify('ارسال پیام انجام نشد.');
        return;
      }
      setDraft('');
    } catch {
      notify('ارسال پیام انجام نشد.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyLink = async () => {
    if (!sharePost) return;
    try {
      const url = sharePost.sample
        ? new URL(sharePost.sampleUrl || sharePost.cover, window.location.origin).href
        : (() => {
            const u = new URL(window.location.href);
            u.search = '';
            u.hash = `cyrus/${sharePost.id}`;
            return u.href;
          })();
      await navigator.clipboard.writeText(url);
      setCopied(true);
      notify('لینک کپی شد.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify('کپی لینک انجام نشد.');
    }
  };

  return (
    <div className="ig-sheet-overlay" onClick={onClose}>
      <section
        className="ig-direct-sheet anim-modal"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'share' ? 'ارسال در دایرکت' : 'پیام‌های دایرکت'}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ig-direct-head">
          {activeThread ? (
            <>
              <div className="ig-direct-thread-peer">
                <button
                  type="button"
                  className="ig-icon-btn"
                  onClick={() => setActiveThreadId(null)}
                  aria-label="بازگشت به فهرست دایرکت"
                >
                  <X size={19} />
                </button>
                <Avatar name={activeThread.title} color={activeThread.avatarColor} src={activeThread.avatarUrl} size="sm" />
                <div>
                  <strong>{activeThread.title}</strong>
                  <small>گفتگوی رمزنگاری‌شده</small>
                </div>
              </div>
              <button
                type="button"
                className="ig-text-link"
                onClick={() => {
                  onClose();
                  onOpenChat(activeThread.id);
                }}
              >
                <ExternalLink size={14} /> باز کردن کامل
              </button>
            </>
          ) : (
            <>
              <div>
                <h2>{mode === 'share' ? 'ارسال به…' : 'پیام‌های دایرکت'}</h2>
                <small>{mode === 'share' ? 'انتخاب مخاطب برای ارسال رمزنگاری‌شده' : 'مبتنی بر چت‌های رمزنگاری‌شدهٔ ایران'}</small>
              </div>
              <button type="button" className="ig-icon-btn" onClick={onClose} aria-label="بستن">
                <X size={20} />
              </button>
            </>
          )}
        </header>

        {activeThread ? (
          <div className="ig-direct-thread">
            <div className="ig-direct-messages tg-scroll">
              {threadMessages.length ? threadMessages.map((msg) => (
                <div key={msg.id} className={`ig-dm-bubble ${msg.outgoing ? 'is-mine' : 'is-theirs'}`}>
                  <p dir="auto">{msg.text || (msg.media ? `پیوست: ${msg.media.name}` : 'پیام رمزنگاری‌شده')}</p>
                  <time>{new Date(msg.timestamp).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              )) : (
                <div className="ig-direct-empty">
                  <MessageCircle size={32} strokeWidth={1.4} />
                  <strong>گفتگو را شروع کنید</strong>
                  <p>اولین پیام رمزنگاری‌شده را برای {activeThread.title} بفرستید.</p>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>
            <form className="ig-dm-composer" onSubmit={(e) => { void handleSendInline(e); }}>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="پیام…"
                dir="auto"
                aria-label="نوشتن پیام دایرکت"
              />
              <button type="submit" disabled={!draft.trim() || Boolean(busyId)} aria-label="ارسال پیام">
                <SendHorizontal size={18} />
              </button>
            </form>
          </div>
        ) : (
          <>
            {mode === 'share' && sharePost && (
              <div className="ig-share-preview">
                <img src={sharePost.cover} alt="" />
                <div>
                  <strong>{sharePost.profile.name}</strong>
                  <p dir="auto">{sharePost.caption || (sharePost.format === 'story' ? 'استوری' : 'ریلز')}</p>
                </div>
              </div>
            )}

            <div className="ig-direct-search">
              <Search size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجو در مخاطبان…"
                dir="auto"
                aria-label="جستجو در دایرکت"
              />
            </div>

            {mode === 'share' && (
              <div className="ig-share-note">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="افزودن یادداشت اختیاری…"
                  dir="auto"
                  maxLength={240}
                />
              </div>
            )}

            {mode === 'inbox' && directChats.length > 0 && !query.trim() && (
              <div className="ig-dm-active-row no-scrollbar" aria-label="مخاطبان اخیر">
                {directChats.slice(0, 10).map((chat) => (
                  <button
                    key={chat.id}
                    type="button"
                    className="ig-dm-active-chip"
                    onClick={() => setActiveThreadId(chat.id)}
                  >
                    <Avatar name={chat.title} color={chat.avatarColor} src={chat.avatarUrl} size="md" />
                    <span>{chat.title}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="ig-direct-list tg-scroll">
              {directChats.length ? directChats.map((chat) => {
                const list = messages[chat.id] || [];
                const last = list[list.length - 1];
                const isSent = sentIds.has(chat.id);
                const isBusy = busyId === chat.id;
                const preview = last
                  ? (last.outgoing ? 'شما: ' : '') + (last.text || (last.media ? 'رسانه' : 'پیام رمزنگاری‌شده'))
                  : 'بدون پیام قبلی';

                if (mode === 'share') {
                  return (
                    <div key={chat.id} className="ig-direct-row">
                      <Avatar name={chat.title} color={chat.avatarColor} src={chat.avatarUrl} size="md" />
                      <div className="ig-direct-meta">
                        <strong>{chat.title}</strong>
                        <small>{chat.subtitle || 'مخاطب مستقیم'}</small>
                      </div>
                      <button
                        type="button"
                        className={`ig-share-send-btn ${isSent ? 'is-sent' : ''}`}
                        disabled={isBusy}
                        onClick={() => { void handleSendShare(chat.id); }}
                      >
                        {isSent ? <><Check size={14} /> ارسال شد</> : isBusy ? '…' : 'ارسال'}
                      </button>
                    </div>
                  );
                }

                return (
                  <button
                    key={chat.id}
                    type="button"
                    className={`ig-direct-row is-clickable ${chat.unreadCount > 0 ? 'is-unread' : ''}`}
                    onClick={() => setActiveThreadId(chat.id)}
                  >
                    <Avatar name={chat.title} color={chat.avatarColor} src={chat.avatarUrl} size="md" />
                    <div className="ig-direct-meta">
                      <strong>{chat.title}</strong>
                      <small dir="auto">{preview}</small>
                    </div>
                    <div className="ig-direct-end">
                      <time>{formatShortTime(last?.timestamp || chat.lastMessageAt)}</time>
                      {chat.unreadCount > 0 && <span className="ig-unread-dot" aria-label={`${toFaDigits(chat.unreadCount)} پیام خوانده‌نشده`}>{toFaDigits(chat.unreadCount)}</span>}
                    </div>
                  </button>
                );
              }) : (
                <div className="ig-direct-empty">
                  <Send size={32} strokeWidth={1.4} />
                  <strong>هنوز گفتگوی دایرکتی ندارید</strong>
                  <p>برای ارسال دایرکت رمزنگاری‌شده، ابتدا در پیام‌رسان ایران یک مخاطب اضافه کنید.</p>
                  {onOpenMessenger && (
                    <button
                      type="button"
                      className="ig-primary-btn"
                      onClick={() => {
                        onClose();
                        onOpenMessenger();
                      }}
                    >
                      رفتن به پیام‌رسان
                    </button>
                  )}
                </div>
              )}
            </div>

            {mode === 'share' && sharePost && (
              <footer className="ig-share-footer">
                <button type="button" onClick={() => { void handleCopyLink(); }}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copied ? 'کپی شد' : 'کپی لینک'}</span>
                </button>
                {onExternalShare && (
                  <button type="button" onClick={() => onExternalShare(sharePost)}>
                    <Link2 size={16} />
                    <span>اشتراک‌گذاری…</span>
                  </button>
                )}
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  );
}
