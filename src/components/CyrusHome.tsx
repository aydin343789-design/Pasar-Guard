import { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Film, Globe2, Grid2X2, Heart, MessageCircle, Network, Play, Plus, Search, ShieldBan, ShieldCheck, UserRound } from 'lucide-react';
import {
  CYRUS_LIFETIME, CYRUS_SAMPLE_AUTHOR, readCyrusEngagement, signCyrusEvent, STORY_LIFETIME,
  type CyrusEvent, type CyrusPost, type CyrusProfile, type CyrusRecord, type CyrusSettings,
} from '../core/cyrus';
import type { ModerationKind } from '../core/cyrusNet';
import type { ModerationState } from '../core/moderation';
import type { PreparedCyrusMedia } from '../core/cyrusMedia';
import { bytesToHex, formatDurationFa, pickAvatarColor, randomBytes, toFaDigits } from '../core/encoding';
import { prepareAsset } from '../core/largeMedia';
import type { LanMesh } from '../core/lanMesh';
import type { MeshItem } from '../core/meshStorage';
import type { Chat, Contact, LocalIdentity } from '../core/types';
import { Avatar } from './Avatar';
import { CyrusPostEditor, CyrusProfileEditor } from './CyrusEditors';
import {
  CyrusComments, CyrusReels, CyrusViewer, viewKey, type CyrusCommentEntry, type CyrusSocial, type CyrusViewPost, type NetRef,
} from './CyrusPlayback';
import '../cyrus.css';
import { useBackLayer } from '../core/backStack';

const base = '/';
const SAMPLES: CyrusViewPost[] = [
  { id: 'sample-takht', caption: 'سایه‌روشن تخت جمشید', file: 'persepolis', duration: 30 },
  { id: 'sample-damavand', caption: 'سپیده‌دم دماوند', file: 'damavand', duration: 36 },
  { id: 'sample-garden', caption: 'در دل یک باغ ایرانی', file: 'garden', duration: 42 },
].map(({ id, caption, file, duration }): CyrusViewPost => ({ id, caption, duration, author: CYRUS_SAMPLE_AUTHOR,
  profile: { name: 'منتخب پاسارگاد', username: 'pasargad.studio', bio: '' }, format: 'reel', mime: 'video/mp4',
  cover: `${base}images/${file}.jpg`, sample: true, sampleUrl: `${base}reels/${file}.mp4`,
}));
const STORY_SAMPLES = SAMPLES.map((post, index): CyrusViewPost => ({ ...post, format: 'story', mime: 'image/jpeg', duration: 6,
  id: `${post.id}-story`, profile: { ...post.profile, name: ['تخت جمشید', 'دماوند', 'باغ ایرانی'][index] }, sampleUrl: post.cover,
}));

type Feed = 'home' | 'search' | 'reels' | 'profile' | 'saved';

const tabs = [
  { id: 'home' as const, label: 'خانه', icon: Grid2X2 },
  { id: 'search' as const, label: 'جستجو', icon: Search },
  { id: 'reels' as const, label: 'ریلز', icon: Film },
  { id: 'profile' as const, label: 'پیج من', icon: UserRound },
  { id: 'saved' as const, label: 'ذخیره‌ها', icon: Bookmark },
];

function toggle(values: string[], key: string) {
  return values.includes(key) ? values.filter((value) => value !== key) : [...values, key];
}

const SEEN_STORIES_KEY = 'pasargad:iranstagram:seen:v1';

function loadSeenStories(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORIES_KEY);
    const values: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string').slice(-200) : []);
  } catch { return new Set(); }
}

function targetOf(post: CyrusViewPost) { return { author: post.author, postId: post.id }; }

export function CyrusHome({ identity, library, records, mesh, netRef, relayLive, blocked, moderation, owner, onBlock, onReport,
  onModerate, assetVersion, target, connected, onLibrary, onRecord, onMesh, notify, chats = [], contacts = [], onOpenChat, onSendDirectToChat }: {
  identity: LocalIdentity;
  library: CyrusSettings;
  records: CyrusRecord[];
  mesh: LanMesh | null;
  netRef: NetRef;
  relayLive: boolean;
  blocked: string[];
  moderation?: ModerationState;
  owner: boolean;
  onBlock: (pub: string, blocked: boolean) => void;
  onReport: (target: { author: string; postId: string }, reason: string) => void;
  onModerate: (kind: ModerationKind, params: { author?: string; target?: { author: string; postId: string }; reason?: string }) => void;
  assetVersion: number;
  target?: string;
  connected: number;
  onLibrary: (patch: Partial<CyrusSettings>) => void;
  onRecord: (item: MeshItem) => Promise<void>;
  onMesh: () => void;
  notify: (message: string) => void;
  chats?: Chat[];
  contacts?: Contact[];
  onOpenChat?: (chatId: string) => void;
  onSendDirectToChat?: (chatId: string, text: string) => Promise<boolean | void> | boolean | void;
}) {
  const [tab, setTab] = useState<Feed>('home');
  const [following, setFollowing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [seenStories, setSeenStories] = useState<Set<string>>(loadSeenStories);
  const [sharePost, setSharePost] = useState<CyrusViewPost | null>(null);
  const [shareSearch, setShareSearch] = useState('');
  const [shareBusy, setShareBusy] = useState<string | null>(null);
  const [editor, setEditor] = useState<'profile' | 'reel' | 'story' | null>(null);
  const [resume, setResume] = useState<'reel' | 'story' | null>(null);
  const [viewer, setViewer] = useState<{ list: CyrusViewPost[]; index: number } | null>(null);
  const [commentsFor, setCommentsFor] = useState<CyrusViewPost | null>(null);
  useBackLayer(Boolean(editor), () => setEditor(null));
  useBackLayer(Boolean(viewer), () => setViewer(null));
  useBackLayer(Boolean(commentsFor), () => setCommentsFor(null));
  useBackLayer(Boolean(sharePost), () => setSharePost(null));
  const [pendingLikes, setPendingLikes] = useState<Set<string>>(() => new Set());
  const [author, setAuthor] = useState<string | null>(null);
  useBackLayer(Boolean(author), () => setAuthor(null));
  const [profileTab, setProfileTab] = useState<'reels' | 'stories'>('reels');
  const [clock, setClock] = useState(Date.now);
  const [missing, setMissing] = useState(false);
  const opened = useRef<string | undefined>(undefined);
  const lastAction = useRef(0);
  const sectionRef = useRef<HTMLElement | null>(null);
  const activeLikes = useRef(new Set<string>());
  const myKey = identity.ed25519Public;
  const myProfile: CyrusProfile = library.profile || {
    name: identity.displayName.trim().slice(0, 54) || 'کاربر پاسارگاد', username: `user.${identity.id.slice(0, 10)}`, bio: '',
  };

  function timestamp() { return lastAction.current = Math.max(Date.now(), lastAction.current + 1); }

  useEffect(() => {
    try { localStorage.setItem(SEEN_STORIES_KEY, JSON.stringify([...seenStories].slice(-200))); }
    catch { /* local-only story history is optional */ }
  }, [seenStories]);

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const blockedSet = useMemo(() => new Set(blocked), [blocked]);
  const bannedSet = useMemo(() => new Set(Object.keys(moderation?.bans || {})), [moderation?.bans]);
  const takedownSet = useMemo(() => new Set(Object.keys(moderation?.takedowns || {})), [moderation?.takedowns]);
  const hidden = (pub: string) => pub !== myKey && (blockedSet.has(pub) || bannedSet.has(pub));
  const social: CyrusSocial = {
    netRef, owner,
    blocked: (pub) => blockedSet.has(pub),
    banned: (pub) => bannedSet.has(pub),
    onBlock, onReport, onModerate, notify,
  };

  const { posts, profiles } = useMemo(() => {
    const latest = new Map<string, { profile: CyrusProfile; at: number }>();
    const merged = new Map<string, CyrusViewPost>();
    const removed = new Set(records.flatMap(({ issuer, event }) => event.type === 'remove' ? [`${issuer}:${event.id}`] : []));
    for (const { issuer, event } of [...records].sort((a, b) => b.event.createdAt - a.event.createdAt || b.meshId.localeCompare(a.meshId))) {
      if (event.type !== 'profile' && event.type !== 'post') continue;
      if (issuer !== myKey && (blockedSet.has(issuer) || bannedSet.has(issuer))) continue;
      if (!latest.has(issuer)) latest.set(issuer, { profile: event.profile, at: event.createdAt });
      if (event.type === 'post' && (event.expiresAt > clock || (issuer === myKey && event.format === 'reel'))) {
        const key = `${issuer}:${event.id}`;
        if (!merged.has(key) && !removed.has(key) && !takedownSet.has(key)) merged.set(key, { ...event, author: issuer });
      }
    }
    if (library.profile) latest.set(myKey, { profile: library.profile, at: clock });
    return { posts: [...merged.values()].map((post) => ({ ...post, profile: latest.get(post.author)?.profile || post.profile })), profiles: latest };
  }, [bannedSet, blockedSet, clock, library.profile, myKey, records, takedownSet]);

  const engagement = useMemo(() => {
    const result = readCyrusEngagement(records);
    for (const [key, reactions] of result.likes) {
      for (const issuer of [...reactions.keys()]) if (hidden(issuer)) reactions.delete(issuer);
      if (!reactions.size) result.likes.delete(key);
    }
    for (const [key, list] of result.comments) {
      const visible = list.filter((comment) => !hidden(comment.issuer));
      if (visible.length) result.comments.set(key, visible);
      else result.comments.delete(key);
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, blockedSet, bannedSet, myKey]);
  const realReels = posts.filter(({ format }) => format === 'reel');
  const allReels = [...realReels, ...SAMPLES];
  const stories = posts.filter(({ format }) => format === 'story');
  const storiesByPage = new Map<string, CyrusViewPost[]>();
  for (const post of stories) {
    const pageStories = storiesByPage.get(post.author) || [];
    pageStories.unshift(post);
    storiesByPage.set(post.author, pageStories);
  }
  const latestStories = [...storiesByPage.entries()].map(([key, list]) => ({ key, list }));
  const activeAuthor = author || myKey;
  const profile = profiles.get(activeAuthor)?.profile;
  const pageReels = realReels.filter((post) => post.author === activeAuthor);
  const pageStories = storiesByPage.get(activeAuthor) || [];
  const isSaved = (post: CyrusViewPost) => library.saved.includes(viewKey(post)) || library.saved.includes(post.id);

  const isFollowingAuthor = (authorKey: string) => {
    const signedState = engagement.followState.get(`${myKey}:${authorKey}`);
    return signedState === undefined ? library.following.includes(authorKey) : signedState;
  };
  const followerCountOf = (authorKey: string) => engagement.followers.get(authorKey)?.size || 0;
  const followingCountOf = (authorKey: string) => {
    const hasSignedHistory = [...engagement.followState.keys()].some((key) => key.startsWith(`${authorKey}:`));
    return hasSignedHistory ? (engagement.following.get(authorKey)?.size || 0)
      : authorKey === myKey ? library.following.length : 0;
  };

  const reactions = (post: CyrusViewPost) => {
    const activity = engagement.likes.get(viewKey(post));
    const counts = [...(activity?.values() || [])].filter(Boolean).length;
    const legacy = activity?.get(myKey) === undefined && library.liked.includes(post.id);
    return { liked: activity?.get(myKey) ?? legacy, likeCount: counts + (legacy ? 1 : 0), saved: isSaved(post),
      commentCount: engagement.comments.get(viewKey(post))?.length || 0, pendingLike: pendingLikes.has(viewKey(post)),
      isFollowing: !post.sample && post.author !== myKey && isFollowingAuthor(post.author) };
  };

  useEffect(() => {
    if (!target) { opened.current = undefined; setMissing(false); return; }
    if (opened.current === target) return;
    const post = posts.find((p) => p.id === target);
    if (!post) { setMissing(true); return; }
    opened.current = target;
    setMissing(false);
    setViewer({ list: [post], index: 0 });
  }, [posts, target]);

  const scrollTop = () => sectionRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  const browse = (next: Feed) => { setTab(next); setAuthor(null); setFollowing(false); setProfileTab('reels'); scrollTop(); };
  const markStorySeen = (post: CyrusViewPost) => {
    if (post.format !== 'story') return;
    const key = viewKey(post);
    setSeenStories((current) => current.has(key) ? current : new Set([...current, key].slice(-200)));
  };
  const openStory = (list: CyrusViewPost[], index: number) => {
    const post = list[index];
    if (post) markStorySeen(post);
    setViewer({ list, index });
  };

  const showAuthor = (issuer: string) => {
    if (!profiles.has(issuer)) return;
    setViewer(null);
    setCommentsFor(null);
    setTab('profile');
    setAuthor(issuer);
    setProfileTab('reels');
    scrollTop();
  };

  const start = (mode: 'reel' | 'story') => {
    if (library.profile) setEditor(mode);
    else { setResume(mode); setEditor('profile'); }
  };

  const record = async (event: CyrusEvent) => onRecord(await signCyrusEvent(identity, event));

  const toggleFollow = async (targetAuthor: string) => {
    if (targetAuthor === myKey || !/^[A-Za-z0-9_-]{43}$/.test(targetAuthor)) return;
    const active = !isFollowingAuthor(targetAuthor);
    try {
      await record({ type: 'follow', targetAuthor, active, createdAt: timestamp() });
      onLibrary({ following: active
        ? [...new Set([...library.following, targetAuthor])]
        : library.following.filter((key) => key !== targetAuthor) });
      notify(active ? 'این پیج دنبال شد.' : 'دنبال‌کردن لغو شد.');
    } catch { notify('تغییر دنبال‌کردن به شبکه نرسید. دوباره تلاش کنید.'); }
  };

  const persistProfile = async (value: CyrusProfile) => {
    await record({ type: 'profile', profile: value, createdAt: timestamp() });
    onLibrary({ profile: value });
    browse('profile');
    setEditor(resume);
    setResume(null);
    notify('پیج شما ذخیره شد.');
  };

  const publish = async (prepared: PreparedCyrusMedia, format: CyrusPost['format'], caption: string, progress: (n: number) => void) => {
    if (!mesh || !library.profile) throw new Error('ابتدا پیج خود را بسازید.');
    const createdAt = timestamp();
    const expiresAt = createdAt + (format === 'story' ? STORY_LIFETIME : CYRUS_LIFETIME);
    const { item, ref } = await prepareAsset(prepared.media, (n) => progress(n * .9), expiresAt);
    const event: CyrusPost = { type: 'post', id: bytesToHex(randomBytes(12)), format, createdAt, expiresAt,
      profile: library.profile, caption, mime: prepared.media.type, duration: prepared.duration, cover: prepared.cover, asset: ref };
    const signed = await signCyrusEvent(identity, event);
    await mesh.publish({ ...item, keep: format === 'reel' });
    try { await onRecord(signed); }
    catch (error) { await mesh.storage.delete(item.id).catch(() => {}); throw error; }
    progress(1);
    setEditor(null);
    browse(format === 'story' ? 'home' : 'profile');
    notify(format === 'story' ? 'استوری برای ۲۴ ساعت منتشر شد.' : 'ریلز به پیج شما اضافه شد.');
  };

  const react = async (post: CyrusViewPost) => {
    const key = viewKey(post);
    if (activeLikes.current.has(key)) return;
    activeLikes.current.add(key);
    setPendingLikes(new Set(activeLikes.current));
    try { await record({ type: 'like', target: targetOf(post), active: !reactions(post).liked, createdAt: timestamp() }); }
    catch { notify('لایک ذخیره نشد. دوباره تلاش کنید.'); }
    finally { activeLikes.current.delete(key); setPendingLikes(new Set(activeLikes.current)); }
  };

  const writeComment = async (post: CyrusViewPost, text: string) => {
    await record({ type: 'comment', target: targetOf(post), id: bytesToHex(randomBytes(12)), profile: myProfile, text, createdAt: timestamp() });
  };

  const deleteComment = async (comment: CyrusCommentEntry) => {
    if (comment.issuer !== myKey) return;
    await record({ type: 'remove-comment', id: comment.id, target: comment.target, createdAt: timestamp() });
  };

  const save = (post: CyrusViewPost) => {
    const normalized = library.saved.filter((key) => key !== post.id);
    onLibrary({ saved: isSaved(post) ? normalized.filter((key) => key !== viewKey(post)) : [...normalized, viewKey(post)] });
  };

  const share = async (post: CyrusViewPost) => {
    try {
      if (post.sample) {
        await navigator.clipboard.writeText(new URL(post.sampleUrl || post.cover, window.location.origin).href);
        notify('نشانی نمونه کپی شد.');
        return;
      }
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = `cyrus/${post.id}`;
      if (navigator.share) await navigator.share({ title: post.profile.name, text: post.caption, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        notify('لینک کپی شد. پست پس از همگام‌سازی در شبکهٔ محلی باز می‌شود.');
      }
    } catch (error) { if ((error as { name?: string })?.name !== 'AbortError') notify('اشتراک‌گذاری در این مرورگر انجام نشد.'); }
  };

  const remove = async (post: CyrusViewPost) => {
    if (!mesh || post.author !== myKey) return;
    try {
      await record({ type: 'remove', id: post.id, createdAt: timestamp() });
      if (post.asset) await mesh.storage.delete(post.asset.id).catch(() => {});
      setViewer(null);
      notify('انتشار از پیج شما حذف شد.');
    } catch { notify('حذف انتشار انجام نشد.'); }
  };

  const actions = {
    onLike: (post: CyrusViewPost) => { void react(post); }, onComments: setCommentsFor, onSave: save,
    onShare: (post: CyrusViewPost) => { void share(post); }, onDirectShare: setSharePost, onAuthor: (post: CyrusViewPost) => showAuthor(post.author),
    onDelete: (post: CyrusViewPost) => { void remove(post); }, onMesh: () => { setViewer(null); onMesh(); },
  };

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    const people = [...profiles.entries()]
      .filter(([key, info]) => key !== myKey && !blockedSet.has(key) && !bannedSet.has(key)
        && (!query || info.profile.name.toLocaleLowerCase().includes(query)
          || info.profile.username.toLocaleLowerCase().includes(query)))
      .sort((a, b) => a[1].profile.name.localeCompare(b[1].profile.name, 'fa'));
    const matchingPosts = query ? allReels.filter((post) =>
      post.caption.toLocaleLowerCase().includes(query)
      || post.profile.name.toLocaleLowerCase().includes(query)
      || post.profile.username.toLocaleLowerCase().includes(query)) : allReels;
    return { people, posts: matchingPosts };
  }, [searchQuery, profiles, myKey, blockedSet, bannedSet, allReels]);

  const shareableChats = useMemo(() => {
    const query = shareSearch.trim().toLocaleLowerCase();
    return chats.filter((chat) => chat.kind === 'direct' && !chat.aiAssistant && !chat.botPlatform)
      .filter((chat) => {
        if (!query) return true;
        const contact = contacts.find((item) => item.id === chat.contactId);
        return chat.title.toLocaleLowerCase().includes(query)
          || (chat.subtitle || '').toLocaleLowerCase().includes(query)
          || (contact?.handle || '').toLocaleLowerCase().includes(query);
      }).sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
  }, [chats, contacts, shareSearch]);

  const sendPostToChat = async (chatId: string) => {
    if (!sharePost || !onSendDirectToChat || shareBusy) return;
    setShareBusy(chatId);
    try {
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = sharePost.sample ? 'cyrus' : `cyrus/${sharePost.id}`;
      const kind = sharePost.format === 'story' ? 'استوری' : 'ریلز';
      const sampleUrl = new URL(sharePost.sampleUrl || sharePost.cover, window.location.origin).href;
      const payload = `${kind} از ${sharePost.profile.name}${sharePost.caption ? `: «${sharePost.caption}»` : ''}\n${sharePost.sample ? sampleUrl : url.href}`;
      const result = await onSendDirectToChat(chatId, payload);
      if (result === false) { notify('ارسال در چت رمزنگاری‌شده انجام نشد.'); return; }
      notify('انتشار در چت رمزنگاری‌شدهٔ پاسارگاد ارسال شد.');
      setSharePost(null);
      setShareSearch('');
    } catch { notify('ارسال در چت انجام نشد.'); }
    finally { setShareBusy(null); }
  };

  const currentReels = tab === 'search' ? searchResults.posts
    : tab === 'profile' ? pageReels : tab === 'saved' ? allReels.filter(isSaved)
      : following ? realReels.filter((p) => isFollowingAuthor(p.author)) : allReels;
  const viewing = viewer?.list[viewer.index];

  // Live like/comment counts for the reels on screen (Instagram-style counters).
  const visibleKey = currentReels.slice(0, 60).map(viewKey).join('|');
  useEffect(() => {
    const net = netRef.current;
    if (!net) return;
    const releases = currentReels.slice(0, 60).filter((post) => !post.sample)
      .map((post) => net.watchPost(targetOf(post)));
    return () => releases.forEach((release) => release());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [netRef, visibleKey]);

  const gallery = (list: CyrusViewPost[]) => <div className="cyrus-grid">{list.map((post, index) => {
    const info = reactions(post);
    return <article className="reel-tile" key={viewKey(post)}>
      <div className="reel-visual"><button type="button" className="reel-cover" onClick={() => setViewer({ list, index })} aria-label={`پخش ${post.caption || post.profile.name}`}>
        <img src={post.cover} alt="" loading={index < 3 ? 'eager' : 'lazy'} /><span className="reel-gradient" />
        <span className="reel-duration"><Film size={13} /> {formatDurationFa(post.duration)}</span>
        <span className="reel-play"><Play size={23} fill="currentColor" /></span>
        <span className="reel-caption"><strong dir="auto">{post.caption || 'ریلز تازه'}</strong><small>{post.sample ? 'منتخب پاسارگاد · نمونه' : post.profile.name}</small></span>
      </button><button type="button" className={`reel-save ${info.saved ? 'is-selected' : ''}`} aria-pressed={info.saved} aria-label="ذخیره ریلز" onClick={() => save(post)}><Bookmark size={17} fill={info.saved ? 'currentColor' : 'none'} /></button></div>
      <div className="cyrus-grid-actions">
        <button type="button" aria-label={`پسندیدن ${post.caption || 'ریلز'}`} aria-pressed={info.liked} disabled={info.pendingLike} onClick={() => { void react(post); }}><Heart size={17} fill={info.liked ? 'currentColor' : 'none'} /> {toFaDigits(info.likeCount)}</button>
        <button type="button" aria-label={`کامنت‌های ${post.caption || 'ریلز'}`} onClick={() => setCommentsFor(post)}><MessageCircle size={16} /> {toFaDigits(info.commentCount)}</button>
      </div>
    </article>;
  })}</div>;

  return (
    <main className={`cyrus-page tg-scroll ${tab === 'reels' ? 'has-reels' : ''}`} ref={sectionRef} aria-labelledby="cyrus-title">
      <div className="cyrus-wrap" inert={Boolean(editor || viewer || commentsFor)}>
        <header className="cyrus-intro">
          <div><div className="cyrus-eyebrow"><span /> رسانهٔ پاسارگاد</div><h1 id="cyrus-title">ایران‌ستاگرام</h1><p>ریلزها، استوری‌ها و روایت‌های همهٔ کاربران، در یک فید.</p>
            <span className={`cyrus-live ${relayLive ? 'is-live' : ''}`} role="status"><Globe2 size={13} /> {relayLive ? 'فید جهانی فعال — متصل به رله‌ها' : 'در حال اتصال به رله‌های عمومی…'}</span></div>
          <button type="button" className="pas-btn pas-btn-primary cyrus-publish" onClick={() => start('reel')}><Plus size={18} /> انتشار جدید</button>
        </header>
        <nav className="cyrus-tabs" aria-label="بخش‌های ایران‌ستاگرام">
          {tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={tab === id ? 'is-active' : ''} aria-pressed={tab === id} onClick={() => browse(id)}><Icon size={17} />{label}</button>)}
          <button type="button" className="cyrus-connect" onClick={onMesh}><Network size={15} />{connected ? `${toFaDigits(connected)} اتصال محلی` : 'اتصال به مش'}</button>
        </nav>
        {missing && <div className="cyrus-missing">این انتشار هنوز روی این دستگاه دریافت نشده است. <button type="button" className="pas-text-button" onClick={onMesh}>اتصال به شبکهٔ محلی</button></div>}

        <div className={`cyrus-content ${tab === 'home' ? 'with-aside' : ''}`}>
          <div className="cyrus-content-main">
            {tab === 'search' && <section className="cyrus-search" aria-label="جستجو در ایران‌ستاگرام">
              <label className="cyrus-search-field">
                <Search size={19} aria-hidden="true" />
                <input type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="جستجوی نام، شناسه یا موضوع ریلز…" dir="auto" autoComplete="off" />
                {searchQuery && <button type="button" onClick={() => setSearchQuery('')} aria-label="پاک کردن جستجو">×</button>}
              </label>
              <div className="cyrus-section-label"><h2>{searchQuery.trim() ? 'پیج‌های پیدا شده' : 'پیج‌های موجود در شبکه'}</h2><span>{toFaDigits(searchResults.people.length)} حساب</span></div>
              {searchResults.people.length ? <div className="cyrus-search-people">
                {searchResults.people.map(([key, info]) => <button type="button" key={key} className="cyrus-search-person" onClick={() => showAuthor(key)}>
                  <Avatar name={info.profile.name} color={pickAvatarColor(key)} src={info.profile.avatar} size="md" />
                  <span><strong>{info.profile.name}</strong><small dir="ltr">@{info.profile.username}</small></span>
                  <span className="cyrus-search-follow">{isFollowingAuthor(key) ? 'دنبال می‌کنید' : 'مشاهدهٔ پیج'}</span>
                </button>)}
              </div> : <div className="cyrus-search-empty">پیجی با این مشخصات پیدا نشد.</div>}
              {searchQuery.trim() && <><div className="cyrus-section-label"><h2>{searchQuery.trim() ? 'ریلزهای مرتبط' : 'ریلزهای تازه در شبکه'}</h2><span>{toFaDigits(searchResults.posts.length)} نتیجه</span></div>
                {searchResults.posts.length ? gallery(searchResults.posts) : <div className="cyrus-search-empty">ریلزی با این عبارت پیدا نشد.</div>}
              </>}
            </section>}

            {tab === 'home' && <section className="cyrus-stories" aria-label="استوری‌ها">
              <div className="cyrus-section-label"><h2>استوری‌ها</h2><span>لحظه‌های ۲۴ ساعته</span></div>
              <div className="story-line no-scrollbar">
                <button type="button" className="story-control is-own" onClick={() => start('story')}><span className="story-ring">{myProfile.avatar ? <img src={myProfile.avatar} alt="" /> : <UserRound size={27} strokeWidth={1.5} />}<b><Plus size={14} /></b></span><strong>استوری شما</strong></button>
                {latestStories.map(({ key, list }) => {
                  const post = list[0];
                  return <button key={key} type="button" className={`story-control ${list.every((story) => seenStories.has(viewKey(story))) ? 'is-seen' : ''}`} onClick={() => openStory(list, 0)}><span className="story-ring"><img src={post.profile.avatar || post.cover} alt="" /></span><strong>{post.profile.name}</strong></button>;
                })}
                {STORY_SAMPLES.map((post, index) => <button key={post.id} type="button" className={`story-control ${seenStories.has(viewKey(post)) ? 'is-seen' : ''}`} onClick={() => openStory(STORY_SAMPLES, index)}><span className="story-ring"><img src={post.cover} alt="" /></span><strong>{post.profile.name}</strong></button>)}
              </div>
            </section>}

            {tab === 'profile' && (profile ? <section className="cyrus-profile" aria-label="پروفایل پیج">
              <div className="cyrus-profile-avatar"><Avatar name={profile.name} color={pickAvatarColor(activeAuthor)} src={profile.avatar} size="xl" /></div>
              <div className="cyrus-profile-text"><span dir="ltr">@{profile.username}</span><h2>{profile.name}</h2>{profile.bio && <p dir="auto">{profile.bio}</p>}
                <div className="cyrus-profile-counts"><span><b>{toFaDigits(pageReels.length)}</b> ریلز</span><span><b>{toFaDigits(followerCountOf(activeAuthor))}</b> دنبال‌کننده</span><span><b>{toFaDigits(followingCountOf(activeAuthor))}</b> دنبال‌شونده</span></div>
              </div>
              <div className="cyrus-profile-actions">
                {activeAuthor === myKey ? <><button type="button" className="pas-btn" onClick={() => { setResume(null); setEditor('profile'); }}>ویرایش پیج</button><button type="button" className="pas-btn" onClick={() => start('story')}><Plus size={15} /> استوری</button></>
                  : <>
                    <button type="button" className="pas-btn" aria-pressed={isFollowingAuthor(activeAuthor)} onClick={() => { void toggleFollow(activeAuthor); }}>{isFollowingAuthor(activeAuthor) ? 'دنبال می‌کنید' : 'دنبال کردن'}</button>
                    {blockedSet.has(activeAuthor)
                      ? <button type="button" className="pas-btn cyrus-block-btn" onClick={() => { onBlock(activeAuthor, false); notify('رفع مسدودی انجام شد.'); }}><ShieldCheck size={15} /> رفع مسدودی</button>
                      : <button type="button" className="pas-btn cyrus-block-btn" onClick={() => { onBlock(activeAuthor, true); notify('این پیج روی دستگاه شما مسدود شد.'); }}><ShieldBan size={15} /> مسدود کردن</button>}
                    {bannedSet.has(activeAuthor) && <span className="cyrus-banned-note">این کاربر توسط مالک برنامه مسدود شده است.</span>}
                  </>}
              </div>
            </section> : <section className="cyrus-empty"><UserRound size={28} /><h2>پیج خودت را بساز</h2><p>عکس، نام و معرفی کوتاه پیجت را اضافه کن.</p><button type="button" className="pas-btn pas-btn-primary" onClick={() => { setResume(null); setEditor('profile'); }}>ساخت پیج</button></section>)}

            {tab === 'profile' && profile && <nav className="cyrus-profile-nav" aria-label="انتشارهای پیج">
              <button type="button" aria-pressed={profileTab === 'reels'} onClick={() => setProfileTab('reels')}><Film size={17} /> ریلزهای پیج</button>
              <button type="button" aria-pressed={profileTab === 'stories'} onClick={() => setProfileTab('stories')}><Grid2X2 size={16} /> استوری‌های پیج</button>
            </nav>}

            {tab === 'profile' && profile && profileTab === 'stories' ? <section className="cyrus-feed" aria-label="استوری‌های پیج">
              {pageStories.length ? <div className="story-line no-scrollbar">{pageStories.map((post, index) => <button key={viewKey(post)} className="story-control" type="button" onClick={() => openStory(pageStories, index)}><span className="story-ring"><img src={post.cover} alt="" /></span><strong>استوری {toFaDigits(index + 1)}</strong></button>)}</div>
                : <div className="cyrus-empty"><Grid2X2 size={26} /><h3>استوری فعالی وجود ندارد</h3><p>استوری‌ها پس از ۲۴ ساعت از اینجا ناپدید می‌شوند.</p>{activeAuthor === myKey && <button type="button" className="pas-btn" onClick={() => start('story')}>افزودن استوری</button>}</div>}
            </section> : tab !== 'search' && (tab !== 'profile' || profile) && <section className="cyrus-feed" aria-label="ویدیوها">
              <div className="cyrus-section-label"><div><h2>{tab === 'saved' ? 'ریلزهای ذخیره‌شده' : tab === 'profile' ? 'ریلزهای پیج' : 'ریلزها'}</h2>{tab === 'home' && <button type="button" className="cyrus-view-feed" onClick={() => browse('reels')}>پخش پیوسته</button>}</div>
                {(tab === 'home' || tab === 'reels') && <div className="cyrus-filter"><button type="button" aria-pressed={!following} className={!following ? 'is-active' : ''} onClick={() => setFollowing(false)}>همه</button><button type="button" aria-pressed={following} className={following ? 'is-active' : ''} onClick={() => setFollowing(true)}>دنبال‌شده‌ها</button></div>}
              </div>
              {currentReels.length ? tab === 'reels' ? <CyrusReels posts={currentReels} actions={actions} reactions={reactions} social={social} mesh={mesh} assetVersion={assetVersion} myKey={myKey} paused={Boolean(commentsFor || editor || viewer)} /> : gallery(currentReels)
                : <div className="cyrus-empty"><Film size={27} /><h3>{tab === 'saved' ? 'هنوز ریلزی ذخیره نکرده‌اید' : 'هنوز ریلزی اینجا نیست'}</h3><p>{following ? 'با دنبال کردن یک پیج، ریلزهایش اینجا نمایش داده می‌شود.' : 'ریلزهای کاربران پاسارگاد از رله‌های عمومی دریافت می‌شوند. اولین ریلز را شما منتشر کنید.'}</p>{tab === 'profile' && activeAuthor === myKey && <button type="button" className="pas-btn" onClick={() => start('reel')}>انتشار ریلز</button>}</div>}
            </section>}
          </div>

          {tab === 'home' && <aside className="cyrus-account-aside" aria-label="حساب ایران‌ستاگرام">
            <div className="cyrus-account-heading"><Avatar name={myProfile.name} color={pickAvatarColor(myKey)} src={myProfile.avatar} size="md" /><div><strong>{myProfile.name}</strong><small dir={library.profile ? 'ltr' : 'rtl'}>{library.profile ? `@${myProfile.username}` : 'هنوز پیج نساخته‌اید'}</small></div></div>
            <button type="button" className="pas-btn" onClick={() => library.profile ? browse('profile') : setEditor('profile')}>{library.profile ? 'مشاهدهٔ پیج' : 'ساخت پیج'}</button>
            <div className="cyrus-account-divider" />
            <p>ریلزها برای همهٔ کاربران پاسارگاد از طریق رله‌های عمومی منتشر می‌شوند و هم‌زمان در شبکهٔ محلی هم پخش می‌شوند.</p>
            {owner && <p className="cyrus-aside-owner"><ShieldCheck size={14} /> مدیریت ایران‌ستاگرام: شما مالک برنامه هستید.</p>}
            <button type="button" className="cyrus-aside-connect" onClick={onMesh}><Network size={16} /> {connected ? `${toFaDigits(connected)} دستگاه متصل` : 'اتصال به شبکهٔ محلی'}</button>
          </aside>}
        </div>
        <footer className="cyrus-footer"><span>ایران‌ستاگرام</span><span>فید جهانی پاسارگاد</span></footer>
      </div>

      {editor === 'profile' && <CyrusProfileEditor initial={library.profile} name={identity.displayName} onSave={persistProfile} onClose={() => { setEditor(null); setResume(null); }} />}
      {(editor === 'reel' || editor === 'story') && <CyrusPostEditor initial={editor} onPublish={publish} onClose={() => setEditor(null)} />}
      {viewer && viewing && <CyrusViewer post={viewing} index={viewer.index} total={viewer.list.length} reaction={reactions(viewing)} actions={actions}
        own={viewing.author === myKey} social={social} mesh={mesh} assetVersion={assetVersion} paused={Boolean(commentsFor)}
        onMove={(delta) => { const index = viewer.index + delta; if (index >= viewer.list.length && viewing.format === 'story') setViewer(null); else if (index >= 0 && index < viewer.list.length) { markStorySeen(viewer.list[index]); setViewer({ ...viewer, index }); } }} onClose={() => setViewer(null)} />}
      {sharePost && <div className="cyrus-share-overlay" role="presentation" onClick={() => setSharePost(null)}>
        <section className="cyrus-share-sheet" role="dialog" aria-modal="true" aria-label="ارسال انتشار در چت" onClick={(event) => event.stopPropagation()}>
          <header><div><h2>ارسال به چت پاسارگاد</h2><p>لینک انتشار از طریق گفتگوی رمزنگاری‌شده فرستاده می‌شود.</p></div>
            <button type="button" onClick={() => setSharePost(null)} aria-label="بستن">×</button></header>
          <label className="cyrus-share-search"><Search size={17} /><input value={shareSearch} onChange={(event) => setShareSearch(event.target.value)} placeholder="جستجوی مخاطب…" dir="auto" /></label>
          <div className="cyrus-share-list">
            {shareableChats.map((chat) => <div className="cyrus-share-row" key={chat.id}>
              <Avatar name={chat.title} color={chat.avatarColor} src={chat.avatarUrl} size="md" />
              <span><strong>{chat.title}</strong><small>{chat.subtitle || 'گفتگوی رمزنگاری‌شده'}</small></span>
              <button type="button" disabled={!onSendDirectToChat || Boolean(shareBusy)} onClick={() => { void sendPostToChat(chat.id); }}>
                {shareBusy === chat.id ? 'در حال ارسال…' : 'ارسال'}
              </button>
              {onOpenChat && <button type="button" className="cyrus-share-open" onClick={() => { setSharePost(null); onOpenChat(chat.id); }}>بازکردن</button>}
            </div>)}
            {!shareableChats.length && <p className="cyrus-share-empty">مخاطب مستقیمی پیدا نشد. ابتدا مخاطب را به پاسارگاد اضافه کنید.</p>}
          </div>
        </section>
      </div>}
      {commentsFor && <CyrusComments key={viewKey(commentsFor)} comments={engagement.comments.get(viewKey(commentsFor)) || []}
        profiles={profiles} myProfile={myProfile} myKey={myKey} social={social} post={commentsFor} onPost={(text) => writeComment(commentsFor, text)} onRemove={deleteComment} onAuthor={showAuthor} onClose={() => setCommentsFor(null)} />}
    </main>
  );
}
