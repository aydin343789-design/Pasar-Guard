import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck, Bookmark, Camera, Film, Heart, Home, Link2, MessageCircle, Network, Play, Plus, PlusSquare,
  Search, Send, ShieldBan, ShieldCheck, UserRound,
} from 'lucide-react';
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
import type { Chat, ChatMessage, Contact, LocalIdentity, MediaAttachment } from '../core/types';
import { Avatar } from './Avatar';
import { CyrusPostEditor, CyrusProfileEditor } from './CyrusEditors';
import {
  CyrusComments, CyrusReels, CyrusViewer, InstagramFeedCard, viewKey,
  type CyrusCommentEntry, type CyrusSocial, type CyrusViewPost, type NetRef, type PlaybackActions,
} from './CyrusPlayback';
import { InstagramDirectSheet, type DirectMessagePayload } from './InstagramDirectSheet';
import { InstagramBridgeSheet } from './InstagramBridgeSheet';
import '../cyrus.css';
import { useBackLayer } from '../core/backStack';
import { recordRouteLog } from '../core/routeLog';

const base = '/';
const SAMPLES: CyrusViewPost[] = [
  { id: 'sample-takht', caption: 'سایه‌روشن تخت جمشید', file: 'persepolis', duration: 30 },
  { id: 'sample-damavand', caption: 'سپیده‌دم دماوند', file: 'damavand', duration: 36 },
  { id: 'sample-garden', caption: 'در دل یک باغ ایرانی', file: 'garden', duration: 42 },
].map(({ id, caption, file, duration }): CyrusViewPost => ({
  id, caption, duration, author: CYRUS_SAMPLE_AUTHOR,
  profile: { name: 'منتخب ایران', username: 'pasargad.studio', bio: '' },
  format: 'reel', mime: 'video/mp4',
  cover: `${base}images/${file}.jpg`, sample: true, sampleUrl: `${base}reels/${file}.mp4`,
}));

const STORY_SAMPLES = SAMPLES.map((post, index): CyrusViewPost => ({
  ...post, format: 'story', mime: 'image/jpeg', duration: 6,
  id: `${post.id}-story`,
  profile: { ...post.profile, name: ['تخت جمشید', 'دماوند', 'باغ ایرانی'][index] },
  sampleUrl: post.cover,
}));

// Story-view indicators are session-only. Do not persist viewing history or author/post identifiers.
function loadSeenStories(): Set<string> {
  return new Set();
}

type Feed = 'home' | 'search' | 'reels' | 'profile' | 'saved';

function targetOf(post: CyrusViewPost) { return { author: post.author, postId: post.id }; }

export function CyrusHome({
  identity,
  library,
  records,
  mesh,
  netRef,
  relayLive,
  blocked,
  moderation,
  owner,
  onBlock,
  onReport,
  onModerate,
  assetVersion,
  target,
  connected,
  onLibrary,
  onRecord,
  onMesh,
  notify,
  cloudUrl,
  chats = [],
  contacts = [],
  messages = {},
  unreadDmCount = 0,
  onOpenChat,
  onSendDirectToChat,
  onMessageAuthor,
  onOpenMessenger,
}: {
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
  cloudUrl: string;
  chats?: Chat[];
  contacts?: Contact[];
  messages?: Record<string, ChatMessage[]>;
  unreadDmCount?: number;
  onOpenChat?: (chatId: string) => void;
  onSendDirectToChat?: (chatId: string, payload: { text: string; media?: MediaAttachment; asset?: MeshItem }) => Promise<boolean | void> | boolean | void;
  onMessageAuthor?: (authorPubKey: string, initialText?: string) => Promise<boolean | void> | boolean | void;
  onOpenMessenger?: () => void;
}) {
  const [tab, setTab] = useState<Feed>('home');
  const [following, setFollowing] = useState(false);
  const [editor, setEditor] = useState<'profile' | 'reel' | 'story' | null>(null);
  const [createMenu, setCreateMenu] = useState(false);
  const [resume, setResume] = useState<'reel' | 'story' | null>(null);
  const [viewer, setViewer] = useState<{ list: CyrusViewPost[]; index: number } | null>(null);
  const [commentsFor, setCommentsFor] = useState<CyrusViewPost | null>(null);
  const [dmOpen, setDmOpen] = useState(false);
  const [igBridgeOpen, setIgBridgeOpen] = useState(false);
  const [sharePost, setSharePost] = useState<CyrusViewPost | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [seenStories, setSeenStories] = useState<Set<string>>(loadSeenStories);
  const [pendingLikes, setPendingLikes] = useState<Set<string>>(() => new Set());
  const [author, setAuthor] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'posts' | 'reels' | 'saved'>('posts');
  const [clock, setClock] = useState(Date.now);
  const [missing, setMissing] = useState(false);

  useBackLayer(Boolean(editor), () => setEditor(null));
  useBackLayer(Boolean(viewer), () => setViewer(null));
  useBackLayer(Boolean(commentsFor), () => setCommentsFor(null));
  useBackLayer(dmOpen, () => setDmOpen(false));
  useBackLayer(igBridgeOpen, () => setIgBridgeOpen(false));
  useBackLayer(Boolean(sharePost), () => setSharePost(null));
  useBackLayer(createMenu, () => setCreateMenu(false));
  useBackLayer(Boolean(author), () => setAuthor(null));

  const opened = useRef<string | undefined>(undefined);
  const lastAction = useRef(0);
  const sectionRef = useRef<HTMLElement | null>(null);
  const activeLikes = useRef(new Set<string>());
  const myKey = identity.ed25519Public;
  const myProfile: CyrusProfile = library.profile || {
    name: identity.displayName.trim().slice(0, 54) || 'کاربر ایران',
    username: `user.${identity.id.slice(0, 10)}`,
    bio: '',
  };

  function timestamp() { return lastAction.current = Math.max(Date.now(), lastAction.current + 1); }

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const markStorySeen = (post: CyrusViewPost) => {
    const key = viewKey(post);
    setSeenStories((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const openViewer = (list: CyrusViewPost[], index: number) => {
    const post = list[index];
    if (post?.format === 'story') markStorySeen(post);
    setViewer({ list, index });
  };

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
  const allReels = useMemo(() => [...realReels, ...SAMPLES], [realReels]);
  const stories = posts.filter(({ format }) => format === 'story');
  const storiesByPage = useMemo(() => {
    const map = new Map<string, CyrusViewPost[]>();
    for (const post of stories) {
      const pageStories = map.get(post.author) || [];
      pageStories.unshift(post);
      map.set(post.author, pageStories);
    }
    return map;
  }, [stories]);

  const myStories = storiesByPage.get(myKey) || [];
  const latestStories = [...storiesByPage.entries()]
    .filter(([key]) => key !== myKey)
    .map(([key, list]) => ({ key, list }));
  const activeAuthor = author || myKey;
  const profile = profiles.get(activeAuthor)?.profile;
  const pageReels = realReels.filter((post) => post.author === activeAuthor);
  const pageStories = storiesByPage.get(activeAuthor) || [];
  const isSaved = (post: CyrusViewPost) => library.saved.includes(viewKey(post)) || library.saved.includes(post.id);

  const isFollowingAuthor = (authorKey: string) => {
    const signedSet = engagement.following.get(myKey);
    if (signedSet) {
      if (signedSet.has(authorKey)) return true;
      const hasFollowEvent = records.some((r) => r.issuer === myKey && r.event.type === 'follow' && r.event.targetAuthor === authorKey);
      if (hasFollowEvent) return false;
    }
    return library.following.includes(authorKey);
  };

  const followerCountOf = (authorKey: string) => {
    const set = new Set(engagement.followers.get(authorKey) || []);
    if (authorKey !== myKey) {
      const hasSignedMine = records.some((r) => r.issuer === myKey && r.event.type === 'follow' && r.event.targetAuthor === authorKey);
      if (!hasSignedMine && library.following.includes(authorKey)) set.add(myKey);
    }
    return set.size;
  };

  const followingCountOf = (authorKey: string) => {
    const set = new Set(engagement.following.get(authorKey) || []);
    if (authorKey === myKey) {
      for (const f of library.following) {
        const hasSigned = records.some((r) => r.issuer === myKey && r.event.type === 'follow' && r.event.targetAuthor === f);
        if (!hasSigned) set.add(f);
      }
    }
    return set.size;
  };

  const suggestedCreators = useMemo(() => {
    return [...profiles.entries()]
      .filter(([key]) => key !== myKey && !blockedSet.has(key) && !bannedSet.has(key))
      .slice(0, 5)
      .map(([key, info]) => ({ key, profile: info.profile }));
  }, [profiles, myKey, blockedSet, bannedSet]);

  const reactions = (post: CyrusViewPost) => {
    const activity = engagement.likes.get(viewKey(post));
    const counts = [...(activity?.values() || [])].filter(Boolean).length;
    const legacy = activity?.get(myKey) === undefined && library.liked.includes(post.id);
    return {
      liked: activity?.get(myKey) ?? legacy,
      likeCount: counts + (legacy ? 1 : 0),
      saved: isSaved(post),
      commentCount: engagement.comments.get(viewKey(post))?.length || 0,
      pendingLike: pendingLikes.has(viewKey(post)),
      isFollowing: !post.sample && post.author !== myKey ? isFollowingAuthor(post.author) : false,
    };
  };

  useEffect(() => {
    if (!target) { opened.current = undefined; setMissing(false); return; }
    if (opened.current === target) return;
    const post = posts.find((p) => p.id === target);
    if (!post) { setMissing(true); return; }
    opened.current = target;
    setMissing(false);
    openViewer([post], 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, target]);

  const scrollTop = () => sectionRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  const browse = (next: Feed) => {
    setCreateMenu(false);
    setTab(next);
    setAuthor(null);
    setFollowing(false);
    if (next === 'profile') setProfileTab('posts');
    scrollTop();
  };

  const showAuthor = (issuer: string) => {
    if (!profiles.has(issuer)) return;
    setViewer(null);
    setCommentsFor(null);
    setTab('profile');
    setAuthor(issuer);
    setProfileTab('posts');
    scrollTop();
  };

  const start = (mode: 'reel' | 'story') => {
    setCreateMenu(false);
    if (library.profile) setEditor(mode);
    else { setResume(mode); setEditor('profile'); }
  };

  const record = async (event: CyrusEvent) => onRecord(await signCyrusEvent(identity, event));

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
    const event: CyrusPost = {
      type: 'post', id: bytesToHex(randomBytes(12)), format, createdAt, expiresAt,
      profile: library.profile, caption, mime: prepared.media.type, duration: prepared.duration, cover: prepared.cover, asset: ref,
    };
    const signed = await signCyrusEvent(identity, event);
    try {
      await mesh.publish({ ...item, keep: format === 'reel' });
      recordRouteLog({ direction: 'send', route: 'wifi-lan', outcome: 'queued', payloadKind: 'social', sizeBytes: item.bytes });
      await onRecord(signed);
      recordRouteLog({ direction: 'send', route: 'mqtt', outcome: 'relayed', payloadKind: 'social', sizeBytes: item.bytes });
    } catch (error) {
      recordRouteLog({ direction: 'send', route: 'wifi-lan', outcome: 'failed', payloadKind: 'social', sizeBytes: item.bytes, errorCode: String(error).toLowerCase().includes('network') ? 'network' : 'unknown' });
      await mesh.storage.delete(item.id).catch(() => {}); throw error;
    }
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

  const externalShare = async (post: CyrusViewPost) => {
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

  const toggleFollow = async (targetAuthor: string) => {
    if (!targetAuthor || targetAuthor === myKey) return;
    const nextActive = !isFollowingAuthor(targetAuthor);
    onLibrary({ following: nextActive ? [...new Set([...library.following, targetAuthor])] : library.following.filter((id) => id !== targetAuthor) });
    try {
      await record({ type: 'follow', targetAuthor, active: nextActive, createdAt: timestamp() });
      notify(nextActive ? 'این پیج دنبال شد.' : 'دنبال‌کردن لغو شد.');
    } catch {
      notify('به‌روزرسانی دنبال‌کردن انجام نشد.');
    }
  };

  const replyToStory = async (post: CyrusViewPost, text: string) => {
    if (post.sample) {
      notify('پاسخ مستقیم فقط برای استوری کاربران واقعی فعال است.');
      return false;
    }
    const label = `پاسخ به استوری ${post.profile.name}${post.caption ? ` («${post.caption}»)` : ''}:\n${text}`;
    if (onMessageAuthor) {
      const ok = await onMessageAuthor(post.author, label);
      if (ok !== false) {
        notify('پاسخ استوری در دایرکت ارسال شد.');
        return true;
      }
    }
    setViewer(null);
    setSharePost(post);
    notify('برای ارسال پاسخ استوری، مخاطب را از دایرکت انتخاب کنید.');
    return false;
  };

  const sendDirectPayload = async (chatId: string, payload: DirectMessagePayload) => {
    if (!onSendDirectToChat) return false;
    const post = payload.post;
    if (!post?.asset || post.sample) return onSendDirectToChat(chatId, { text: payload.text });
    if (!mesh) {
      notify('رسانهٔ این ریلز هنوز در فضای محلی آماده نیست.');
      return false;
    }
    const item = await mesh.storage.get(post.asset.id);
    if (!item) {
      notify('فایل ریلز روی این دستگاه پیدا نشد. ابتدا آن را در فید باز کنید.');
      return false;
    }
    const isVideo = post.mime.startsWith('video/');
    const media: MediaAttachment = {
      kind: 'file',
      name: `${post.format === 'story' ? 'story' : 'reel'}-${post.id}.${isVideo ? 'mp4' : 'jpg'}`,
      mimeType: post.mime,
      sizeBytes: post.asset.plainSize,
      chunkCount: Math.ceil(post.asset.plainSize / (1024 * 1024)),
      chunkSize: 1024 * 1024,
      sha256Hex: post.asset.id,
      dataUrl: '',
      posterUrl: post.cover,
      mediaSubtype: isVideo ? 'video' : 'file',
      transfer: post.asset,
    };
    return onSendDirectToChat(chatId, { text: payload.text, media, asset: item });
  };

  const actions: PlaybackActions = {
    onLike: (post) => { void react(post); },
    onComments: setCommentsFor,
    onSave: save,
    onShare: (post) => { void externalShare(post); },
    onDirectShare: (post) => setSharePost(post),
    onAuthor: (post) => showAuthor(post.author),
    onFollow: (post) => { void toggleFollow(post.author); },
    onReplyStory: replyToStory,
    onQuickComment: writeComment,
    onDelete: (post) => { void remove(post); },
    onMesh: () => { setViewer(null); onMesh(); },
  };

  const feedPosts = useMemo(() => {
    const baseList = following ? realReels.filter((p) => isFollowingAuthor(p.author)) : allReels;
    return baseList;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, realReels, allReels, library.following, engagement, records]);

  const savedReels = useMemo(() => allReels.filter(isSaved), [allReels, library.saved]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { posts: allReels, people: suggestedCreators };
    return {
      posts: allReels.filter((p) =>
        p.caption.toLowerCase().includes(q) ||
        p.profile.name.toLowerCase().includes(q) ||
        p.profile.username.toLowerCase().includes(q),
      ),
      people: [...profiles.entries()]
        .filter(([key, info]) =>
          key !== myKey &&
          !blockedSet.has(key) &&
          !bannedSet.has(key) &&
          (info.profile.name.toLowerCase().includes(q) || info.profile.username.toLowerCase().includes(q)),
        )
        .map(([key, info]) => ({ key, profile: info.profile })),
    };
  }, [searchQuery, allReels, suggestedCreators, profiles, myKey, blockedSet, bannedSet]);

  const viewing = viewer?.list[viewer.index];

  // Live like/comment counts for visible posts.
  const visibleList = tab === 'profile' ? pageReels : tab === 'saved' ? savedReels : tab === 'search' ? searchResults.posts : feedPosts;
  const visibleKey = visibleList.slice(0, 60).map(viewKey).join('|');
  useEffect(() => {
    const net = netRef.current;
    if (!net) return;
    const releases = visibleList.slice(0, 60).filter((post) => !post.sample)
      .map((post) => net.watchPost(targetOf(post)));
    return () => releases.forEach((release) => release());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [netRef, visibleKey]);

  const renderSquareGrid = (list: CyrusViewPost[]) => (
    <div className="ig-square-grid">
      {list.map((post, index) => {
        const info = reactions(post);
        return (
          <button
            type="button"
            className="ig-square-tile"
            key={viewKey(post)}
            onClick={() => openViewer(list, index)}
            aria-label={`پخش ${post.caption || post.profile.name}`}
          >
            <img src={post.cover} alt="" loading={index < 6 ? 'eager' : 'lazy'} />
            <span className="ig-tile-reel-icon" aria-hidden="true">
              <Film size={15} />
            </span>
            <span className="ig-tile-overlay" aria-hidden="true">
              <span><Heart size={18} fill="currentColor" /> <b className="tabular-nums">{toFaDigits(info.likeCount)}</b></span>
              <span><MessageCircle size={18} fill="currentColor" /> <b className="tabular-nums">{toFaDigits(info.commentCount)}</b></span>
            </span>
            <span className="ig-tile-duration tabular-nums">{formatDurationFa(post.duration)}</span>
          </button>
        );
      })}
    </div>
  );

  const anyModalOpen = Boolean(editor || viewer || commentsFor || dmOpen || sharePost);

  const handleOpenChat = (chatId: string) => {
    if (onOpenChat) onOpenChat(chatId);
    else if (onOpenMessenger) onOpenMessenger();
  };

  const hasAuthorContact = activeAuthor !== myKey && contacts.some((c) => c.ed25519Public === activeAuthor);

  return (
    <main className={`cyrus-page ig-app ${tab === 'reels' ? 'has-reels' : ''}`} ref={sectionRef} aria-labelledby="cyrus-title">
      <div className="ig-shell" inert={anyModalOpen}>
        {/* Desktop left/start Instagram navigation rail */}
        <aside className="ig-rail" aria-label="منوی ایرانیستاگرام">
          <button type="button" className="ig-rail-brand" onClick={() => browse('home')}>
            <Camera size={22} strokeWidth={2.2} />
          <span id="cyrus-title">ایرانیستاگرام</span>
          </button>

          <nav className="ig-rail-nav">
            <button type="button" className={tab === 'home' ? 'is-active' : ''} onClick={() => browse('home')}>
              <Home size={22} strokeWidth={tab === 'home' ? 2.5 : 1.9} /> <span>خانه</span>
            </button>
            <button type="button" className={tab === 'search' ? 'is-active' : ''} onClick={() => browse('search')}>
              <Search size={22} strokeWidth={tab === 'search' ? 2.5 : 1.9} /> <span>جستجو</span>
            </button>
            <button type="button" className={tab === 'reels' ? 'is-active' : ''} onClick={() => browse('reels')}>
              <Film size={22} strokeWidth={tab === 'reels' ? 2.5 : 1.9} /> <span>ریلز</span>
            </button>
            <button type="button" onClick={() => setDmOpen(true)}>
              <span className="ig-icon-with-badge">
                <Send size={21} strokeWidth={1.9} />
                {unreadDmCount > 0 && <b className="ig-badge-dot">{toFaDigits(Math.min(99, unreadDmCount))}</b>}
              </span>
              <span>پیام‌ها</span>
            </button>
            <button type="button" className={tab === 'saved' ? 'is-active' : ''} onClick={() => browse('saved')}>
              <Bookmark size={22} strokeWidth={tab === 'saved' ? 2.5 : 1.9} /> <span>ذخیره‌شده</span>
            </button>
            <button type="button" onClick={() => setCreateMenu((v) => !v)}>
              <PlusSquare size={22} strokeWidth={1.9} /> <span>ایجاد</span>
            </button>
            <button type="button" className={tab === 'profile' && activeAuthor === myKey ? 'is-active' : ''} onClick={() => browse('profile')}>
              <span className="ig-rail-avatar">
                <Avatar name={myProfile.name} color={pickAvatarColor(myKey)} src={myProfile.avatar} size="xs" />
              </span>
              <span>پروفایل</span>
            </button>
          </nav>

          <button type="button" className="ig-rail-status" onClick={() => setIgBridgeOpen(true)}>
            <Link2 size={17} />
            <span>پل اینستاگرام</span>
          </button>
          <button type="button" className={`ig-rail-status ${relayLive ? 'is-live' : ''}`} onClick={onMesh}>
            <Network size={17} />
            <span>{connected ? `${toFaDigits(connected)} همتا محلی` : relayLive ? 'رلهٔ زنده' : 'اتصال محلی'}</span>
          </button>
        </aside>

        {/* Mobile sticky Instagram top header */}
        <header className="ig-mobile-top">
          <button type="button" className="ig-mobile-logo" onClick={() => browse('home')}>
            <Camera size={20} strokeWidth={2.2} />
            <span>ایرانیستاگرام</span>
          </button>
          <div className="ig-mobile-top-actions">
            <button type="button" className="ig-icon-btn" aria-label="پل واقعی اینستاگرام" title="پل واقعی اینستاگرام" onClick={() => setIgBridgeOpen(true)}>
              <Link2 size={21} />
            </button>
            <button type="button" className="ig-icon-btn" aria-label="ایجاد ریلز یا استوری" onClick={() => setCreateMenu((v) => !v)}>
              <PlusSquare size={23} />
            </button>
            <button type="button" className="ig-icon-btn" aria-label="پیام‌های دایرکت" onClick={() => setDmOpen(true)}>
              <span className="ig-icon-with-badge">
                <Send size={21} />
                {unreadDmCount > 0 && <b className="ig-badge-dot">{toFaDigits(Math.min(99, unreadDmCount))}</b>}
              </span>
            </button>
          </div>
        </header>

        {/* Main content column */}
        <div className={`ig-main ${tab === 'reels' ? 'is-reels-mode' : ''}`}>
          {missing && (
            <div className="cyrus-missing">
              این انتشار هنوز روی این دستگاه دریافت نشده است.
              <button type="button" className="pas-text-button" onClick={onMesh}>اتصال به شبکهٔ محلی</button>
            </div>
          )}

          {tab === 'home' && (
            <div className="ig-home-layout">
              <div className="ig-feed-col">
                {/* Authentic Instagram Stories Tray */}
                <section className="ig-stories-tray" aria-label="استوری‌ها">
                  <div className="story-line no-scrollbar">
                    <button type="button" className={`story-control is-own ${myStories.length ? 'has-story' : ''}`} onClick={() => myStories.length ? openViewer(myStories, 0) : start('story')}>
                      <span className={`story-ring ig-story-ring is-own ${myStories.length ? 'has-story' : ''}`}>
                        {myStories[0]?.cover ? <img src={myStories[0].cover} alt="" /> : myProfile.avatar ? <img src={myProfile.avatar} alt="" /> : <UserRound size={26} strokeWidth={1.6} />}
                        <b><Plus size={13} strokeWidth={2.8} /></b>
                      </span>
                      <strong>استوری شما</strong>
                    </button>
                    {latestStories.map(({ key, list }) => {
                      const post = list[0];
                      const allSeen = list.every((s) => seenStories.has(viewKey(s)));
                      return (
                        <button
                          key={key}
                          type="button"
                          className="story-control"
                          onClick={() => openViewer(list, 0)}
                        >
                          <span className={`story-ring ig-story-ring ${allSeen ? 'is-seen' : ''}`}>
                            <img src={post.profile.avatar || post.cover} alt="" />
                          </span>
                          <strong>{post.profile.name}</strong>
                        </button>
                      );
                    })}
                    {STORY_SAMPLES.map((post, index) => {
                      const isSeen = seenStories.has(viewKey(post));
                      return (
                        <button
                          key={post.id}
                          type="button"
                          className="story-control"
                          onClick={() => openViewer(STORY_SAMPLES, index)}
                        >
                          <span className={`story-ring ig-story-ring ${isSeen ? 'is-seen' : ''}`}>
                            <img src={post.cover} alt="" />
                          </span>
                          <strong>{post.profile.name}</strong>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Subtle Feed Switcher */}
                <div className="ig-feed-switch" role="tablist" aria-label="فیلتر فید">
                  <button type="button" role="tab" aria-selected={!following} className={!following ? 'is-active' : ''} onClick={() => setFollowing(false)}>
                    همه
                  </button>
                  <button type="button" role="tab" aria-selected={following} className={following ? 'is-active' : ''} onClick={() => setFollowing(true)}>
                    دنبال‌شده‌ها
                  </button>
                </div>

                {/* Instagram Feed Posts */}
                <section className="ig-feed-stream" aria-label="فید ایرانیستاگرام">
                  {feedPosts.length ? feedPosts.map((post, index) => (
                    <InstagramFeedCard
                      key={viewKey(post)}
                      post={post}
                      reaction={reactions(post)}
                      actions={actions}
                      social={social}
                      mesh={mesh}
                      assetVersion={assetVersion}
                      own={post.author === myKey}
                      onOpenViewer={() => openViewer(feedPosts, index)}
                    />
                  )) : (
                    <div className="cyrus-empty">
                      <Film size={28} strokeWidth={1.6} />
                      <h3>{following ? 'هنوز پستی از دنبال‌شده‌ها نیست' : 'هنوز پستی منتشر نشده'}</h3>
                      <p>{following ? 'چند پیج را دنبال کنید تا ریلزهایشان در اینجا نمایش داده شود.' : 'اولین ریلز یا استوری خود را منتشر کنید.'}</p>
                      <button type="button" className="ig-primary-btn" onClick={() => start('reel')}>انتشار جدید</button>
                    </div>
                  )}
                </section>
              </div>

              {/* Desktop Right/End Account & Suggestions Sidebar */}
              <aside className="ig-side-col" aria-label="حساب کاربری و پیشنهادها">
                <div className="ig-side-me">
                  <button type="button" className="ig-side-me-btn" onClick={() => library.profile ? browse('profile') : setEditor('profile')}>
                    <Avatar name={myProfile.name} color={pickAvatarColor(myKey)} src={myProfile.avatar} size="md" />
                    <div>
                      <strong>{myProfile.name} {owner && <BadgeCheck size={14} className="ig-verified-badge" />}</strong>
                      <small dir={library.profile ? 'ltr' : 'rtl'}>{library.profile ? `@${myProfile.username}` : 'ساخت پیج ایرانیستاگرام'}</small>
                    </div>
                  </button>
                  <button type="button" className="ig-text-link" onClick={() => library.profile ? browse('profile') : setEditor('profile')}>
                    {library.profile ? 'پروفایل' : 'ساخت پیج'}
                  </button>
                </div>

                <div className="ig-side-section">
                  <div className="ig-side-title">
                    <span>پیشنهادها برای شما</span>
                    <button type="button" onClick={() => browse('search')}>همه</button>
                  </div>
                  {suggestedCreators.length ? suggestedCreators.map((item) => {
                    const isF = isFollowingAuthor(item.key);
                    return (
                      <div key={item.key} className="ig-suggest-row">
                        <button type="button" className="ig-suggest-user" onClick={() => showAuthor(item.key)}>
                          <Avatar name={item.profile.name} color={pickAvatarColor(item.key)} src={item.profile.avatar} size="sm" />
                          <div>
                            <strong>{item.profile.name}</strong>
                            <small dir="ltr">@{item.profile.username}</small>
                          </div>
                        </button>
                        <button
                          type="button"
                          className={`ig-follow-link ${isF ? 'is-following' : ''}`}
                          onClick={() => { void toggleFollow(item.key); }}
                        >
                          {isF ? 'دنبال می‌کنید' : 'دنبال کردن'}
                        </button>
                      </div>
                    );
                  }) : (
                    <p className="ig-side-note">با دریافت ریلز از رله‌های عمومی یا شبکهٔ محلی، پیج‌های فعال اینجا نمایش داده می‌شوند.</p>
                  )}
                </div>

                <div className="ig-side-footer">
                  <button type="button" className="ig-side-dm-btn" onClick={() => setDmOpen(true)}>
                    <Send size={15} /> پیام‌های دایرکت {unreadDmCount > 0 ? `(${toFaDigits(unreadDmCount)})` : ''}
                  </button>
                  {owner && <p className="cyrus-aside-owner"><ShieldCheck size={13} /> دسترسی مدیریت مالک فعال است</p>}
                  <small>{relayLive ? 'متصل به رله‌های عمومی ایران' : 'در حال اتصال به رله‌ها…'} · {connected ? `${toFaDigits(connected)} همتا محلی` : 'آمادهٔ شبکهٔ مش'}</small>
                </div>
              </aside>
            </div>
          )}

          {tab === 'search' && (
            <section className="ig-explore-page" aria-label="جستجو و اکسپلور">
              <div className="ig-explore-search">
                <Search size={18} />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="جستجوی ریلز، کپشن یا پیج…"
                  dir="auto"
                  aria-label="جستجو در ایرانیستاگرام"
                />
              </div>

              {searchQuery.trim() && searchResults.people.length > 0 && (
                <div className="ig-explore-people">
                  {searchResults.people.map((person) => (
                    <button key={person.key} type="button" className="ig-explore-person" onClick={() => showAuthor(person.key)}>
                      <Avatar name={person.profile.name} color={pickAvatarColor(person.key)} src={person.profile.avatar} size="md" />
                      <div>
                        <strong>{person.profile.name}</strong>
                        <small dir="ltr">@{person.profile.username}</small>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {searchResults.posts.length ? renderSquareGrid(searchResults.posts) : (
                <div className="cyrus-empty">
                  <Search size={28} strokeWidth={1.6} />
                  <h3>موردی پیدا نشد</h3>
                  <p>عبارت جستجو را تغییر دهید.</p>
                </div>
              )}
            </section>
          )}

          {tab === 'reels' && (
            <section className="ig-reels-page" aria-label="پخش ریلز">
              <div className="ig-reels-top-switch">
                <button type="button" className={!following ? 'is-active' : ''} onClick={() => setFollowing(false)}>همه</button>
                <button type="button" className={following ? 'is-active' : ''} onClick={() => setFollowing(true)}>دنبال‌شده‌ها</button>
              </div>
              {feedPosts.length ? (
                <CyrusReels
                  posts={feedPosts}
                  actions={actions}
                  reactions={reactions}
                  social={social}
                  mesh={mesh}
                  assetVersion={assetVersion}
                  myKey={myKey}
                  paused={Boolean(commentsFor || editor || viewer || dmOpen || sharePost)}
                />
              ) : (
                <div className="cyrus-empty">
                  <Film size={28} strokeWidth={1.6} />
                  <h3>ریلزی پیدا نشد</h3>
                  <p>با دنبال کردن کاربران یا انتشار ریلز تازه، اینجا نمایش داده می‌شود.</p>
                </div>
              )}
            </section>
          )}

          {tab === 'saved' && (
            <section className="ig-saved-page" aria-label="ذخیره‌شده‌ها">
              <header className="ig-page-head">
                <h2>ذخیره‌شده‌ها</h2>
                <span className="tabular-nums">{toFaDigits(savedReels.length)} مورد</span>
              </header>
              {savedReels.length ? renderSquareGrid(savedReels) : (
                <div className="cyrus-empty">
                  <Bookmark size={30} strokeWidth={1.5} />
                  <h3>هنوز ریلزی ذخیره نکرده‌اید</h3>
                  <p>با زدن آیکون بوکمارک روی هر پست یا ریلز، اینجا ذخیره می‌شود.</p>
                </div>
              )}
            </section>
          )}

          {tab === 'profile' && (profile ? (
            <section className="ig-profile-page" aria-label="پروفایل پیج">
              <header className="ig-profile-header">
                <button
                  type="button"
                  className={`ig-profile-ring ${pageStories.length > 0 ? '' : 'is-empty'}`}
                  onClick={() => pageStories.length ? openViewer(pageStories, 0) : activeAuthor === myKey && start('story')}
                  aria-label={pageStories.length ? 'مشاهده استوری فعال' : 'افزودن استوری'}
                >
                  <Avatar name={profile.name} color={pickAvatarColor(activeAuthor)} src={profile.avatar} size="xl" />
                </button>

                <div className="ig-profile-info">
                  <div className="ig-profile-title-row">
                    <h2 dir="ltr">@{profile.username}</h2>
                    {owner && activeAuthor === myKey && <BadgeCheck size={18} className="ig-verified-badge" />}
                  </div>

                  <div className="ig-profile-stats">
                    <span><b className="tabular-nums">{toFaDigits(pageReels.length)}</b> پست</span>
                    <span><b className="tabular-nums">{toFaDigits(followerCountOf(activeAuthor))}</b> دنبال‌کننده</span>
                    <span><b className="tabular-nums">{toFaDigits(followingCountOf(activeAuthor))}</b> دنبال‌شونده</span>
                  </div>

                  <div className="ig-profile-bio">
                    <strong>{profile.name}</strong>
                    {profile.bio && <p dir="auto">{profile.bio}</p>}
                  </div>

                  <div className="ig-profile-actions">
                    {activeAuthor === myKey ? (
                      <>
                        <button type="button" className="ig-secondary-btn" onClick={() => { setResume(null); setEditor('profile'); }}>ویرایش پروفایل</button>
                        <button type="button" className="ig-secondary-btn" onClick={() => start('story')}><Plus size={15} /> استوری</button>
                        <button type="button" className="ig-primary-btn" onClick={() => start('reel')}><Plus size={15} /> ریلز</button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={isFollowingAuthor(activeAuthor) ? 'ig-secondary-btn' : 'ig-primary-btn'}
                          onClick={() => { void toggleFollow(activeAuthor); }}
                        >
                          {isFollowingAuthor(activeAuthor) ? 'دنبال می‌کنید' : 'دنبال کردن'}
                        </button>
                        <button
                          type="button"
                          className="ig-secondary-btn"
                          onClick={() => {
                            if (onMessageAuthor && hasAuthorContact) {
                              void onMessageAuthor(activeAuthor);
                            } else {
                              setDmOpen(true);
                            }
                          }}
                        >
                          <Send size={14} /> پیام
                        </button>
                        {blockedSet.has(activeAuthor) ? (
                          <button type="button" className="ig-secondary-btn cyrus-block-btn" onClick={() => { onBlock(activeAuthor, false); notify('رفع مسدودی انجام شد.'); }}>
                            <ShieldCheck size={15} /> رفع مسدودی
                          </button>
                        ) : (
                          <button type="button" className="ig-secondary-btn cyrus-block-btn" onClick={() => { onBlock(activeAuthor, true); notify('این پیج روی دستگاه شما مسدود شد.'); }}>
                            <ShieldBan size={15} /> مسدود
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {bannedSet.has(activeAuthor) && <span className="cyrus-banned-note">این کاربر توسط مالک برنامه مسدود شده است.</span>}
                </div>
              </header>

              {pageStories.length > 0 && (
                <div className="ig-profile-highlights no-scrollbar">
                  {pageStories.map((post, index) => (
                    <button key={viewKey(post)} className="story-control" type="button" onClick={() => openViewer(pageStories, index)}>
                      <span className="story-ring ig-story-ring"><img src={post.cover} alt="" /></span>
                      <strong>استوری {toFaDigits(index + 1)}</strong>
                    </button>
                  ))}
                </div>
              )}

              <nav className="ig-profile-tabs" aria-label="انتشارهای پیج">
                <button type="button" aria-pressed={profileTab === 'posts'} onClick={() => setProfileTab('posts')}>
                  <Play size={14} /> پست‌ها
                </button>
                <button type="button" aria-pressed={profileTab === 'reels'} onClick={() => setProfileTab('reels')}>
                  <Film size={15} /> ریلز
                </button>
                {activeAuthor === myKey && (
                  <button type="button" aria-pressed={profileTab === 'saved'} onClick={() => setProfileTab('saved')}>
                    <Bookmark size={15} /> ذخیره‌شده
                  </button>
                )}
              </nav>

              {profileTab === 'saved' && activeAuthor === myKey ? (
                savedReels.length ? renderSquareGrid(savedReels) : (
                  <div className="cyrus-empty">
                    <Bookmark size={28} strokeWidth={1.5} />
                    <h3>موردی ذخیره نشده</h3>
                  </div>
                )
              ) : pageReels.length ? renderSquareGrid(pageReels) : (
                <div className="cyrus-empty">
                  <Film size={28} strokeWidth={1.5} />
                  <h3>هنوز پستی منتشر نشده</h3>
                  <p>{activeAuthor === myKey ? 'اولین ریلز پیج خود را منتشر کنید.' : 'این پیج هنوز ریلزی منتشر نکرده است.'}</p>
                  {activeAuthor === myKey && (
                    <button type="button" className="ig-primary-btn" onClick={() => start('reel')}>انتشار ریلز</button>
                  )}
                </div>
              )}
            </section>
          ) : (
            <section className="cyrus-empty">
              <UserRound size={32} strokeWidth={1.5} />
              <h2>پیج خودت را بساز</h2>
              <p>عکس، نام و معرفی کوتاه پیج ایرانیستاگرام خود را تنظیم کنید.</p>
              <button type="button" className="ig-primary-btn" onClick={() => { setResume(null); setEditor('profile'); }}>ساخت پیج</button>
            </section>
          ))}
        </div>

        {/* Mobile bottom Instagram icon bar */}
        <nav className="ig-mobile-bottom" aria-label="ناوبری پایین ایرانیستاگرام">
          <button type="button" className={tab === 'home' ? 'is-active' : ''} aria-label="خانه" onClick={() => browse('home')}>
            <Home size={24} strokeWidth={tab === 'home' ? 2.5 : 1.9} />
          </button>
          <button type="button" className={tab === 'search' ? 'is-active' : ''} aria-label="جستجو" onClick={() => browse('search')}>
            <Search size={24} strokeWidth={tab === 'search' ? 2.5 : 1.9} />
          </button>
          <button type="button" aria-label="ایجاد پست یا استوری" onClick={() => setCreateMenu((v) => !v)}>
            <PlusSquare size={24} strokeWidth={1.9} />
          </button>
          <button type="button" className={tab === 'reels' ? 'is-active' : ''} aria-label="ریلز" onClick={() => browse('reels')}>
            <Film size={24} strokeWidth={tab === 'reels' ? 2.5 : 1.9} />
          </button>
          <button type="button" className={tab === 'profile' ? 'is-active' : ''} aria-label="پروفایل" onClick={() => browse('profile')}>
            <span className={`ig-bottom-avatar ${tab === 'profile' ? 'is-active' : ''}`}>
              <Avatar name={myProfile.name} color={pickAvatarColor(myKey)} src={myProfile.avatar} size="xs" />
            </span>
          </button>
        </nav>
      </div>

      {/* Create Action Sheet (Reel / Story) */}
      {createMenu && (
        <div className="ig-sheet-overlay" onClick={() => setCreateMenu(false)}>
          <div className="ig-create-menu anim-modal" role="menu" onClick={(e) => e.stopPropagation()}>
            <h3>ایجاد محتوای جدید</h3>
            <button type="button" role="menuitem" onClick={() => start('reel')}>
              <Film size={20} />
              <div><strong>ریلز جدید</strong><small>ویدیوی عمودی در فید و پروفایل</small></div>
            </button>
            <button type="button" role="menuitem" onClick={() => start('story')}>
              <Plus size={20} />
              <div><strong>استوری ۲۴ ساعته</strong><small>تصویر یا ویدیو در نوار استوری‌ها</small></div>
            </button>
            <button type="button" className="ig-create-cancel" onClick={() => setCreateMenu(false)}>انصراف</button>
          </div>
        </div>
      )}

      {/* Profile / Reel / Story Editors */}
      {editor === 'profile' && <CyrusProfileEditor initial={library.profile} name={identity.displayName} onSave={persistProfile} onClose={() => { setEditor(null); setResume(null); }} />}
      {(editor === 'reel' || editor === 'story') && <CyrusPostEditor initial={editor} onPublish={publish} onClose={() => setEditor(null)} />}

      {/* Full-screen Story / Reel Viewer */}
      {viewer && viewing && (
        <CyrusViewer
          post={viewing}
          index={viewer.index}
          total={viewer.list.length}
          reaction={reactions(viewing)}
          actions={actions}
          own={viewing.author === myKey}
          social={social}
          mesh={mesh}
          assetVersion={assetVersion}
          paused={Boolean(commentsFor || sharePost || dmOpen)}
          onMove={(delta) => {
            const index = viewer.index + delta;
            if (index >= viewer.list.length && viewing.format === 'story') setViewer(null);
            else if (index >= 0 && index < viewer.list.length) {
              const nextPost = viewer.list[index];
              if (nextPost?.format === 'story') markStorySeen(nextPost);
              setViewer({ ...viewer, index });
            }
          }}
          onClose={() => setViewer(null)}
        />
      )}

      {/* Comments Sheet */}
      {commentsFor && (
        <CyrusComments
          key={viewKey(commentsFor)}
          comments={engagement.comments.get(viewKey(commentsFor)) || []}
          profiles={profiles}
          myProfile={myProfile}
          myKey={myKey}
          social={social}
          post={commentsFor}
          onPost={(text) => writeComment(commentsFor, text)}
          onRemove={deleteComment}
          onAuthor={showAuthor}
          onClose={() => setCommentsFor(null)}
        />
      )}

      {/* Real Encrypted Instagram Direct Messages Sheet */}
      {dmOpen && (
        <InstagramDirectSheet
          mode="inbox"
          chats={chats}
          contacts={contacts}
          messages={messages}
          onClose={() => setDmOpen(false)}
          onOpenChat={handleOpenChat}
          onSendDirectToChat={(chatId, payload) => sendDirectPayload(chatId, payload)}
          onOpenMessenger={onOpenMessenger}
          notify={notify}
        />
      )}

      {/* Real Encrypted Share-to-DM Sheet */}
      {sharePost && (
        <InstagramDirectSheet
          mode="share"
          sharePost={sharePost}
          chats={chats}
          contacts={contacts}
          messages={messages}
          onClose={() => setSharePost(null)}
          onOpenChat={handleOpenChat}
          onSendDirectToChat={(chatId, payload) => sendDirectPayload(chatId, payload)}
          onOpenMessenger={onOpenMessenger}
          onExternalShare={(p) => { void externalShare(p); }}
          notify={notify}
        />
      )}

      {igBridgeOpen && <InstagramBridgeSheet baseUrl={cloudUrl} onClose={() => setIgBridgeOpen(false)} notify={notify} />}
    </main>
  );
}
