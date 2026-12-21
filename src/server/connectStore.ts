import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { db, pool } from '@/db';
import { connectChannels, connectPosts } from '@/db/schema';
import {
  cleanStoredTelegramText,
  fetchTelegramPublicChannel,
  TELEGRAM_CHANNEL_ID_RE,
  type PublicMirrorResult,
  type PublicTelegramPost,
} from './telegramPublic';

let ensurePromise: Promise<void> | null = null;

/** Idempotent schema guard so the non-VPN Connect API works even on a fresh DB. */
export function ensureConnectTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS pasargad_connect_channels (
          id text PRIMARY KEY,
          username text NOT NULL UNIQUE,
          title text NOT NULL,
          description text,
          status text NOT NULL DEFAULT 'active',
          avatar_url text,
          subscribers bigint,
          route text,
          post_count integer NOT NULL DEFAULT 0,
          last_sync_at bigint,
          last_error text,
          created_at bigint NOT NULL,
          updated_at bigint NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pasargad_connect_posts (
          id text PRIMARY KEY,
          channel_id text NOT NULL,
          external_id text NOT NULL,
          text text NOT NULL DEFAULT '',
          caption text NOT NULL DEFAULT '',
          published_at bigint NOT NULL,
          media jsonb NOT NULL DEFAULT '[]'::jsonb,
          views text,
          forwarded_from text,
          reply_to jsonb,
          link text,
          created_at bigint NOT NULL
        );
        CREATE INDEX IF NOT EXISTS pasargad_connect_posts_channel_idx
          ON pasargad_connect_posts (channel_id, published_at);
      `);
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

export const connectChannelIdFor = (username: string) => `tg_${username.toLowerCase()}`;

export function sanitizeUsername(raw: string): string | null {
  const clean = raw.trim().replace(/^@/, '').toLowerCase();
  return TELEGRAM_CHANNEL_ID_RE.test(clean) ? clean : null;
}

type ChannelRow = typeof connectChannels.$inferSelect;

function toPublicChannel(row: ChannelRow, origin: string) {
  return {
    id: row.id,
    username: row.username,
    title: row.title,
    description: row.description || undefined,
    status: (row.status as 'active' | 'paused' | 'error') || 'active',
    lastSyncAt: row.lastSyncAt || undefined,
    lastError: row.lastError || undefined,
    postCount: row.postCount || 0,
    subscribers: row.subscribers || undefined,
    route: row.route || undefined,
    avatarUrl: row.avatarUrl || `${origin}/api/v1/connect/avatar/${encodeURIComponent(row.username)}`,
  };
}

export async function listLocalChannels(origin: string, limit = 50) {
  await ensureConnectTables();
  const safeLimit = Math.min(50, Math.max(1, limit));
  const rows = await db.select().from(connectChannels).orderBy(desc(connectChannels.updatedAt)).limit(safeLimit);
  return rows.map((row) => toPublicChannel(row, origin));
}

async function upsertPosts(channelId: string, items: PublicTelegramPost[]): Promise<number> {
  let count = 0;
  const now = Date.now();
  for (const item of items) {
    const externalId = String(item.externalId || item.id || '').slice(0, 160);
    if (!externalId) continue;
    const id = `${channelId}_${externalId}`;
    const media = (Array.isArray(item.media) ? item.media : []).slice(0, 12);
    await db
      .insert(connectPosts)
      .values({
        id,
        channelId,
        externalId,
        text: cleanStoredTelegramText(item.text || '').slice(0, 12000),
        caption: cleanStoredTelegramText(item.caption || '').slice(0, 4000),
        publishedAt: Number.isFinite(item.publishedAt) ? item.publishedAt : now,
        media,
        views: item.views || null,
        forwardedFrom: item.forwardedFrom || null,
        replyTo: item.replyTo || null,
        link: item.link || null,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: connectPosts.id,
        set: {
          text: cleanStoredTelegramText(item.text || '').slice(0, 12000),
          media,
          views: item.views || null,
          forwardedFrom: item.forwardedFrom || null,
          replyTo: item.replyTo || null,
          link: item.link || null,
        },
      });
    count += 1;
  }
  return count;
}

export async function syncLocalChannel(usernameInput: string) {
  await ensureConnectTables();
  const username = sanitizeUsername(usernameInput);
  if (!username) throw new Error('شناسهٔ کانال عمومی نامعتبر است.');
  const id = connectChannelIdFor(username);
  const data = await fetchTelegramPublicChannel(username);
  const now = Date.now();
  const existingRows = await db.select().from(connectChannels).where(eq(connectChannels.id, id)).limit(1);
  const existing = existingRows[0];

  await upsertPosts(id, data.posts);

  const nextTitle = data.title && data.title !== '‎' ? data.title : existing?.title || `@${username}`;
  const rowValues = {
    id,
    username,
    title: nextTitle,
    status: 'active',
    avatarUrl: data.avatarUrl || existing?.avatarUrl || null,
    subscribers: data.subscribers ?? existing?.subscribers ?? null,
    route: data.route,
    lastSyncAt: now,
    lastError: null,
    updatedAt: now,
    createdAt: existing?.createdAt || now,
  };

  await db
    .insert(connectChannels)
    .values({ ...rowValues, postCount: data.posts.length })
    .onConflictDoUpdate({
      target: connectChannels.id,
      set: {
        title: rowValues.title,
        status: 'active',
        avatarUrl: rowValues.avatarUrl,
        subscribers: rowValues.subscribers,
        route: rowValues.route,
        lastSyncAt: rowValues.lastSyncAt,
        lastError: null,
        updatedAt: now,
        postCount: data.posts.length,
      },
    });

  const freshRows = await db.select().from(connectChannels).where(eq(connectChannels.id, id)).limit(1);
  const channelRow = freshRows[0];
  return { data, channelRow, imported: data.posts.length };
}

export async function addLocalChannel(usernameInput: string, origin: string) {
  await ensureConnectTables();
  const username = sanitizeUsername(usernameInput);
  if (!username) throw new Error('شناسهٔ کانال عمومی نامعتبر است.');
  const id = connectChannelIdFor(username);
  const now = Date.now();

  await db
    .insert(connectChannels)
    .values({ id, username, title: `@${username}`, status: 'active', postCount: 0, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: connectChannels.id });

  let rows = await db.select().from(connectChannels).where(eq(connectChannels.id, id)).limit(1);
  let row = rows[0];

  // Populate initial posts straight from Telegram public web (no VPN) right away.
  if (!row?.lastSyncAt) {
    try {
      const synced = await syncLocalChannel(username);
      row = synced.channelRow || row;
      rows = [row];
    } catch (err) {
      await db
        .update(connectChannels)
        .set({ status: 'error', lastError: String((err as Error)?.message || err).slice(0, 200) })
        .where(eq(connectChannels.id, id));
      row = { ...row, status: 'error' } as ChannelRow;
    }
  }

  return toPublicChannel(row || ({ id, username, title: `@${username}`, status: 'active', postCount: 0 } as ChannelRow), origin);
}

export async function listLocalPosts(channelId: string, before?: number, limit = 30, origin = '') {
  await ensureConnectTables();
  const safeLimit = Math.min(100, Math.max(1, limit));
  const cond = before && before > 0
    ? and(eq(connectPosts.channelId, channelId), lt(connectPosts.publishedAt, before))
    : eq(connectPosts.channelId, channelId);
  const rows = await db.select().from(connectPosts).where(cond).orderBy(desc(connectPosts.publishedAt)).limit(safeLimit);

  const chRows = await db.select().from(connectChannels).where(eq(connectChannels.id, channelId)).limit(1);
  const ch = chRows[0];

  if (rows.length === 0 && ch && !before) {
    // Nothing cached yet — fetch directly from Telegram public routes (without VPN) and store.
    try {
      await syncLocalChannel(ch.username);
      const fresh = await db.select().from(connectPosts).where(eq(connectPosts.channelId, channelId)).orderBy(desc(connectPosts.publishedAt)).limit(safeLimit);
      const updatedRows = await db.select().from(connectChannels).where(eq(connectChannels.id, channelId)).limit(1);
      const updatedCh = updatedRows[0] || ch;
      return buildPostsResponse(fresh, updatedCh, origin);
    } catch {
      return buildPostsResponse([], ch, origin);
    }
  }

  return buildPostsResponse(rows, ch, origin);
}

type PostRow = typeof connectPosts.$inferSelect;

function buildPostsResponse(rows: PostRow[], ch: ChannelRow | undefined, origin: string) {
  return {
    subscribers: ch?.subscribers || undefined,
    route: ch?.route || undefined,
    avatarUrl: ch?.avatarUrl || (ch && origin ? `${origin}/api/v1/connect/avatar/${encodeURIComponent(ch.username)}` : undefined),
    title: ch?.title || undefined,
    posts: rows.map((r) => ({
      id: String(r.externalId || r.id),
      channelId: r.channelId,
      externalId: r.externalId,
      text: cleanStoredTelegramText(r.text || ''),
      caption: cleanStoredTelegramText(r.caption || ''),
      publishedAt: Number(r.publishedAt),
      media: Array.isArray(r.media) ? r.media : [],
      ...(r.views ? { views: String(r.views) } : {}),
      ...(r.forwardedFrom ? { forwardedFrom: String(r.forwardedFrom) } : {}),
      ...(r.replyTo ? { replyTo: r.replyTo } : {}),
      ...(r.link ? { link: String(r.link) } : {}),
    })),
    nextBefore: rows.length >= 30 ? Number(rows[rows.length - 1].publishedAt) : undefined,
  };
}

export async function fetchMirrorPosts(usernameInput: string): Promise<PublicMirrorResult & { ok: true }> {
  const username = sanitizeUsername(usernameInput);
  if (!username) throw new Error('شناسهٔ کانال عمومی نامعتبر است.');
  const data = await fetchTelegramPublicChannel(username);
  // Mirror posts carry the channelId so mergeConnectPosts always maps cleanly.
  const posts: PublicTelegramPost[] = data.posts.map((p) => ({
    ...p,
    channelId: `tg_${username}`,
    externalId: String(p.externalId || p.id),
    id: String(p.id || p.externalId),
  }));
  return { ok: true, ...data, posts };
}

export async function discoverChannelConfigs(usernameInput: string) {
  const username = sanitizeUsername(usernameInput);
  if (!username) throw new Error('شناسهٔ کانال عمومی نامعتبر است.');
  const data = await fetchTelegramPublicChannel(username);
  const links: Array<{ raw: string; source: string; publishedAt: number }> = [];
  const seen = new Set<string>();
  for (const post of data.posts) {
    const matches = `${post.text || ''}\n${post.caption || ''}`.match(/(?:vless|vmess|trojan|ss):\/\/[^\s<>"'`\\]+/gi) || [];
    for (let raw of matches) {
      raw = raw.replace(/[),;]+$/g, '');
      if (!seen.has(raw)) {
        seen.add(raw);
        links.push({ raw: raw.slice(0, 4096), source: `@${username}`, publishedAt: post.publishedAt });
      }
      if (links.length >= 60) break;
    }
    if (links.length >= 60) break;
  }
  return { channel: username, route: data.route, links };
}

export async function findChannelRowByUsername(username: string) {
  await ensureConnectTables();
  const clean = sanitizeUsername(username) || '';
  const rows = await db.select().from(connectChannels).where(eq(connectChannels.username, clean)).limit(1);
  return rows[0];
}

export { sql };
