import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bookmark, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Heart, LoaderCircle, MessageCircle,
  Network, Play, SendHorizontal, Share2, Trash2, Volume2, VolumeX, X,
} from 'lucide-react';
import { CYRUS_COMMENT_LIMIT, cyrusPostKey, type CyrusComment, type CyrusProfile } from '../core/cyrus';
import { cyrusMediaError } from '../core/cyrusMedia';
import { formatDurationFa, pickAvatarColor, toFaDigits } from '../core/encoding';
import { openAsset } from '../core/largeMedia';
import type { LanMesh } from '../core/lanMesh';
import type { LargeMediaReference } from '../core/types';
import { Avatar } from './Avatar';

export interface CyrusViewPost {
  id: string;
  author: string;
  profile: CyrusProfile;
  format: 'reel' | 'story';
  cover: string;
  caption: string;
  duration: number;
  mime: string;
  asset?: LargeMediaReference;
  sample?: boolean;
  sampleUrl?: string;
}

export function viewKey(post: CyrusViewPost) {
  return cyrusPostKey({ author: post.author, postId: post.id });
}

export interface CyrusReactionView {
  liked: boolean;
  likeCount: number;
  commentCount: number;
  saved: boolean;
  pendingLike: boolean;
}

interface PlaybackActions {
  onLike: (post: CyrusViewPost) => void;
  onComments: (post: CyrusViewPost) => void;
  onSave: (post: CyrusViewPost) => void;
  onShare: (post: CyrusViewPost) => void;
  onAuthor: (post: CyrusViewPost) => void;
  onDelete: (post: CyrusViewPost) => void;
  onMesh: () => void;
}

type MediaStatus = 'loading' | 'waiting' | 'failed' | 'ready';

function useCyrusSource(post: CyrusViewPost, mesh: LanMesh | null, version: number, active: boolean) {
  const key = post.asset?.id;
  const [entry, setEntry] = useState<{ key?: string; url?: string; status: MediaStatus }>();
  const src = post.sampleUrl || (entry?.key === key ? entry?.url : undefined);
  useEffect(() => {
    if (!active || !mesh || !post.asset || src) return;
    const ref = post.asset;
    let keep = true;
    setEntry({ key, status: 'loading' });
    void (async () => {
      try {
        const item = await mesh.storage.get(ref.id);
        if (!keep) return;
        if (!item) { setEntry({ key, status: 'waiting' }); return; }
        const blob = await openAsset(item, ref, post.mime);
        if (keep) setEntry({ key, url: URL.createObjectURL(blob), status: 'ready' });
      } catch {
        if (keep) setEntry({ key, status: 'failed' });
      }
    })();
    return () => { keep = false; };
  }, [active, key, mesh, post.asset, post.mime, src, version]);
  useEffect(() => () => { if (src?.startsWith('blob:')) URL.revokeObjectURL(src); }, [src]);
  return { src, status: src ? 'ready' as const : entry?.status ?? 'loading' };
}

interface StageProps {
  post: CyrusViewPost;
  reaction: CyrusReactionView;
  actions: PlaybackActions;
  mesh: LanMesh | null;
  assetVersion: number;
  own: boolean;
  muted: boolean;
  paused: boolean;
  onMute: () => void;
  story?: { index: number; total: number; onNext: () => void };
}

function CyrusStage({ post, reaction, actions, mesh, assetVersion, own, muted, paused, onMute, story }: StageProps) {
  const { src, status } = useCyrusSource(post, mesh, assetVersion, true);
  const isVideo = post.mime.startsWith('video/');
  const [playing, setPlaying] = useState(true);
  const [failed, setFailed] = useState(false);
  const [deletePrompt, setDeletePrompt] = useState(false);
  const [progress, setProgress] = useState(0);
  const elapsed = useRef(0);
  const video = useRef<HTMLVideoElement>(null);
  const nextStory = useRef(story?.onNext);
  nextStory.current = story?.onNext;
  const isStory = Boolean(story);

  // Unmute inside the actual tap gesture so Android WebView browsers allow audio playback.
  const toggleSound = () => {
    const nextMuted = !muted;
    onMute();
    const player = video.current;
    if (player) {
      player.muted = nextMuted;
      if (!nextMuted) {
        void player.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      }
    }
  };

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    if (paused || !playing) player.pause();
    else void player.play().catch(() => setPlaying(false));
  }, [paused, playing, src]);

  useEffect(() => {
    if (!isStory || isVideo || !src || !playing || paused) return;
    const start = performance.now() - elapsed.current;
    const timer = window.setInterval(() => {
      elapsed.current = performance.now() - start;
      const part = elapsed.current / (post.duration * 1000);
      if (part >= 1) { window.clearInterval(timer); nextStory.current?.(); }
      else setProgress(part);
    }, 60);
    return () => window.clearInterval(timer);
  }, [isStory, isVideo, src, playing, paused, post.duration]);

  return (
    <div className={`cyrus-stage ${isStory ? 'is-story' : 'is-reel'}`}>
      {isVideo && src && !failed ? (
        <video ref={video} playsInline muted={muted} src={src} poster={post.cover} loop={!isStory} preload="auto"
          onError={() => setFailed(true)} onEnded={() => nextStory.current?.()} onTimeUpdate={(e) => {
            const { currentTime, duration } = e.currentTarget;
            if (isStory && duration > 0 && Number.isFinite(duration)) setProgress(currentTime / duration);
          }} />
      ) : <img src={src && !isVideo && !failed ? src : post.cover} alt="" onError={() => { if (!isVideo && src) setFailed(true); }} />}
      {!src && !failed && <div className="cyrus-stage-status" role="status">
        {status === 'loading' ? <><LoaderCircle size={19} className="animate-spin" /> در حال آماده‌سازی پخش…</>
          : status === 'failed' ? 'باز کردن فایل دریافتی ممکن نیست.'
            : <><span>این رسانه هنوز کامل دریافت نشده است.</span><button type="button" onClick={actions.onMesh}><Network size={15} /> اتصال محلی</button></>}
      </div>}
      {failed && <div className="cyrus-stage-status" role="status">پخش این رسانه در مرورگر فعلی ممکن نیست.</div>}

      <div className="cyrus-stage-top">
        {story ? <div className="theater-bars" aria-hidden="true">{Array.from({ length: story.total }, (_, i) => <span key={i}><b style={{ width: `${i < story.index ? 100 : i === story.index ? progress * 100 : 0}%` }} /></span>)}</div>
          : <span className="cyrus-stage-duration">{formatDurationFa(post.duration)}</span>}
        <button type="button" aria-label={muted ? 'فعال کردن صدا' : 'قطع صدا'} className="cyrus-sound" onClick={toggleSound} hidden={!isVideo}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
      </div>
      {src && !failed && <button type="button" className="cyrus-play-surface" aria-label={playing ? 'توقف پخش' : 'ادامه پخش'} onClick={() => setPlaying(!playing)}>{!playing && <Play size={44} fill="currentColor" />}</button>}

      <div className="cyrus-stage-info">
        <button type="button" className="cyrus-stage-author" onClick={() => actions.onAuthor(post)} disabled={post.sample}>
          <Avatar name={post.profile.name} color={pickAvatarColor(post.author)} src={post.profile.avatar} size="sm" />
          <span><strong>{post.profile.name}</strong><small dir={post.sample ? 'rtl' : 'ltr'}>{post.sample ? 'ریلز نمونه' : `@${post.profile.username}`}</small></span>
        </button>
        {post.caption && <p dir="auto">{post.caption}</p>}
        {deletePrompt && <div className="theater-confirm"><span>این انتشار حذف شود؟</span><button type="button" onClick={() => { setDeletePrompt(false); actions.onDelete(post); }}>حذف</button><button type="button" onClick={() => setDeletePrompt(false)}>انصراف</button></div>}
      </div>
      <div className="cyrus-stage-actions" aria-label="تعامل با انتشار">
        {!isStory && <>
          <button type="button" aria-label="پسندیدن" disabled={reaction.pendingLike} aria-pressed={reaction.liked} onClick={() => actions.onLike(post)}><Heart size={25} fill={reaction.liked ? 'currentColor' : 'none'} /><span>{toFaDigits(reaction.likeCount)}</span></button>
          <button type="button" aria-label="کامنت‌ها" onClick={() => actions.onComments(post)}><MessageCircle size={24} /><span>{toFaDigits(reaction.commentCount)}</span></button>
        </>}
        <button type="button" aria-label="اشتراک انتشار" onClick={() => actions.onShare(post)}><Share2 size={22} /></button>
        {!isStory && <button type="button" aria-label="ذخیره" aria-pressed={reaction.saved} onClick={() => actions.onSave(post)}><Bookmark size={23} fill={reaction.saved ? 'white' : 'none'} /></button>}
        {own && <button type="button" aria-label="حذف انتشار" onClick={() => setDeletePrompt(true)}><Trash2 size={20} /></button>}
      </div>
    </div>
  );
}

export function CyrusReels({ posts, reactions, actions, mesh, assetVersion, myKey, paused }: {
  posts: CyrusViewPost[];
  reactions: (post: CyrusViewPost) => CyrusReactionView;
  actions: PlaybackActions;
  mesh: LanMesh | null;
  assetVersion: number;
  myKey: string;
  paused: boolean;
}) {
  const entries = posts.map(viewKey).join('|');
  const viewport = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLElement>());
  const [current, setCurrent] = useState(() => viewKey(posts[0]));
  const currentKey = posts.some((post) => viewKey(post) === current) ? current : viewKey(posts[0]);
  const index = posts.findIndex((post) => viewKey(post) === currentKey);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    if (!viewport.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((items) => {
      const best = items.filter((item) => item.isIntersecting && item.intersectionRatio >= .55)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      const key = best?.target.getAttribute('data-reel');
      if (key) setCurrent(key);
    }, { root: viewport.current, threshold: [.55, .85] });
    for (const node of nodes.current.values()) observer.observe(node);
    return () => observer.disconnect();
  }, [entries]);

  const move = (delta: number) => {
    const next = posts[index + delta];
    if (next) nodes.current.get(viewKey(next))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return <div className="cyrus-reels-layout">
    <div className="cyrus-reels-scroll no-scrollbar" aria-label="پخش پیوستهٔ ریلزها" ref={viewport} tabIndex={0} onKeyDown={(e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    }}>
      {posts.map((post) => {
        const key = viewKey(post);
        return <article key={key} data-reel={key} className="cyrus-snap-reel" ref={(node) => { if (node) nodes.current.set(key, node); else nodes.current.delete(key); }}>
          {key === currentKey ? <CyrusStage post={post} reaction={reactions(post)} actions={actions} mesh={mesh}
            assetVersion={assetVersion} own={post.author === myKey} muted={muted} paused={paused} onMute={() => setMuted(!muted)} />
            : <button type="button" className="cyrus-reel-poster" aria-label={`پخش ${post.caption || post.profile.name}`} onClick={() => { setCurrent(key); nodes.current.get(key)?.scrollIntoView({ block: 'start' }); }}><img src={post.cover} alt="" /><Play size={26} fill="currentColor" /></button>}
        </article>;
      })}
    </div>
    <nav className="cyrus-reel-steps" aria-label="جابه‌جایی بین ریلزها">
      <button type="button" aria-label="ریلز قبلی" disabled={index <= 0} onClick={() => move(-1)}><ChevronUp size={21} /></button>
      <span>{toFaDigits(index + 1)} / {toFaDigits(posts.length)}</span>
      <button type="button" aria-label="ریلز بعدی" disabled={index >= posts.length - 1} onClick={() => move(1)}><ChevronDown size={21} /></button>
    </nav>
  </div>;
}

export function CyrusViewer({ post, index, total, actions, reaction, own, mesh, assetVersion, paused, onMove, onClose }: {
  post: CyrusViewPost;
  index: number;
  total: number;
  actions: PlaybackActions;
  reaction: CyrusReactionView;
  own: boolean;
  mesh: LanMesh | null;
  assetVersion: number;
  paused: boolean;
  onMove: (delta: number) => void;
  onClose: () => void;
}) {
  const story = post.format === 'story';
  const [muted, setMuted] = useState(true);
  const [startTouch, setStartTouch] = useState(0);
  const control = useRef({ onMove, onClose, paused });
  control.current = { onMove, onClose, paused };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (control.current.paused) return;
      if (e.key === 'Escape') control.current.onClose();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') control.current.onMove(1);
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') control.current.onMove(-1);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  return <div className="cyrus-theater" role="dialog" aria-modal="true" aria-label={story ? 'نمایش استوری' : 'پخش ریلز'} inert={paused} onClick={onClose}>
    <button type="button" className="cyrus-theater-dismiss" onClick={onClose} aria-label="بستن نمایش"><X size={22} /></button>
    <div className="cyrus-theater-shell anim-modal" onClick={(e) => e.stopPropagation()} onTouchStart={(e) => setStartTouch(e.touches[0]?.clientY ?? 0)} onTouchEnd={(e) => {
      const difference = (e.changedTouches[0]?.clientY ?? startTouch) - startTouch;
      if (!story && Math.abs(difference) > 55) onMove(difference < 0 ? 1 : -1);
    }}>
      <button type="button" className="theater-step prev" aria-label="قبلی" disabled={index === 0} onClick={() => onMove(-1)}><ChevronRight size={22} /></button>
      <CyrusStage key={viewKey(post)} post={post} reaction={reaction} actions={actions} assetVersion={assetVersion} mesh={mesh}
        own={own} muted={muted} paused={paused} onMute={() => setMuted(!muted)} story={story ? { index, total, onNext: () => onMove(1) } : undefined} />
      <button type="button" className="theater-step next" aria-label="بعدی" disabled={index === total - 1 && !story} onClick={() => onMove(1)}><ChevronLeft size={22} /></button>
    </div>
  </div>;
}

export type CyrusCommentEntry = CyrusComment & { issuer: string };

export function CyrusComments({ comments, profiles, myKey, myProfile, onPost, onRemove, onClose, onAuthor }: {
  comments: CyrusCommentEntry[];
  profiles: Map<string, { profile: CyrusProfile }>;
  myKey: string;
  myProfile: CyrusProfile;
  onPost: (text: string) => Promise<void>;
  onRemove: (comment: CyrusCommentEntry) => Promise<void>;
  onClose: () => void;
  onAuthor: (issuer: string) => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true); setError('');
    try { await onPost(clean); setText(''); list.current?.scrollTo({ top: 0, behavior: 'smooth' }); }
    catch (error) { setError(cyrusMediaError(error, 'کامنت ثبت نشد. دوباره تلاش کنید.')); }
    finally { setBusy(false); }
  };

  return <div className="cyrus-comments-overlay" onClick={onClose}>
    <section className="cyrus-comments-panel anim-modal" role="dialog" aria-modal="true" aria-labelledby="cyrus-comments-title" onClick={(e) => e.stopPropagation()}>
      <header><div><h2 id="cyrus-comments-title">کامنت‌ها</h2><span>{toFaDigits(comments.length)} دیدگاه</span></div><button type="button" className="pas-icon" onClick={onClose} aria-label="بستن کامنت‌ها"><X size={20} /></button></header>
      <div className="cyrus-comment-list tg-scroll" aria-live="polite" ref={list}>
        {comments.length ? comments.map((comment) => {
          const author = profiles.get(comment.issuer)?.profile || comment.profile;
          return <article key={`${comment.issuer}:${comment.id}`} className="cyrus-comment">
            <button type="button" aria-label={`پیج ${author.name}`} disabled={!profiles.has(comment.issuer)} onClick={() => onAuthor(comment.issuer)}><Avatar name={author.name} color={pickAvatarColor(comment.issuer)} src={author.avatar} size="sm" /></button>
            <div><div className="cyrus-comment-meta"><strong>{author.name}</strong><time>{new Date(comment.createdAt).toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' })}</time></div><p dir="auto">{comment.text}</p></div>
            {comment.issuer === myKey && <button type="button" className="pas-icon" aria-label="حذف کامنت خودم" onClick={() => { void onRemove(comment).catch(() => setError('حذف کامنت انجام نشد.')); }}><Trash2 size={15} /></button>}
          </article>;
        }) : <div className="cyrus-comment-empty"><MessageCircle size={30} strokeWidth={1.5} /><strong>هنوز کامنتی ثبت نشده</strong><p>اولین دیدگاه را بنویسید.</p></div>}
      </div>
      <form className="cyrus-comment-form" onSubmit={submit}>
        {error && <p className="pas-error" role="alert">{error}</p>}
        <div><Avatar name={myProfile.name} color={pickAvatarColor(myKey)} src={myProfile.avatar} size="sm" />
          <textarea value={text} onChange={(e) => setText(e.currentTarget.value)} aria-label="نوشتن کامنت" placeholder="دیدگاه خود را بنویسید…" dir="auto" rows={1} maxLength={CYRUS_COMMENT_LIMIT} />
          <button type="submit" disabled={!text.trim() || busy} aria-label="ارسال کامنت">{busy ? <LoaderCircle size={18} className="animate-spin" /> : <SendHorizontal size={18} />}</button>
        </div>
      </form>
    </section>
  </div>;
}