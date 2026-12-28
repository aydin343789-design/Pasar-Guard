import { sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  validateUsernameFormat,
  verifyChannelSubscription,
  verifyUsernameClaim,
  type SignedChannelSubscription,
  type SignedUsernameClaim,
} from '@/core/usernameRegistry';

let schemaReady: Promise<void> | undefined;

async function ensureSchema() {
  schemaReady ||= (async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS pasargad_usernames (
        username TEXT PRIMARY KEY,
        public_key TEXT NOT NULL UNIQUE,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS pasargad_channel_subscriptions (
        channel_id TEXT NOT NULL,
        public_key TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (channel_id, public_key)
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS pasargad_channel_subscriptions_channel_idx
      ON pasargad_channel_subscriptions (channel_id)
    `);
  })();
  return schemaReady;
}

function safePublicKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export async function checkUsername(usernameRaw: string, publicKey?: string) {
  const format = validateUsernameFormat(usernameRaw);
  if (!format.ok) throw new Error(format.error);
  await ensureSchema();
  const rows = await db.execute(sql`
    SELECT public_key FROM pasargad_usernames WHERE username = ${format.username} LIMIT 1
  `);
  const owner = rows.rows[0]?.public_key;
  return {
    username: format.username,
    available: !owner,
    ...(publicKey && safePublicKey(publicKey) ? { ownedByMe: owner === publicKey } : {}),
  };
}

export async function claimUsername(claim: SignedUsernameClaim) {
  if (!verifyUsernameClaim(claim)) throw new Error('امضای شناسه معتبر نیست.');
  const format = validateUsernameFormat(claim.username);
  if (!format.ok || format.username !== claim.username) throw new Error('شناسه نامعتبر است.');
  if (!safePublicKey(claim.ed25519Public)) throw new Error('کلید عمومی نامعتبر است.');
  await ensureSchema();
  const now = Date.now();
  try {
    await db.execute(sql`
      INSERT INTO pasargad_usernames (username, public_key, created_at, updated_at)
      VALUES (${claim.username}, ${claim.ed25519Public}, ${claim.createdAt}, ${now})
      ON CONFLICT (username) DO UPDATE SET
        updated_at = EXCLUDED.updated_at
      WHERE pasargad_usernames.public_key = EXCLUDED.public_key
    `);
  } catch {
    throw Object.assign(new Error('این شناسه کاربری قبلاً ثبت شده است.'), { code: 'USERNAME_TAKEN' });
  }
  const check = await checkUsername(claim.username, claim.ed25519Public);
  if (!check.ownedByMe) throw Object.assign(new Error('این شناسه کاربری قبلاً ثبت شده است.'), { code: 'USERNAME_TAKEN' });
  return { username: claim.username };
}

export async function channelSubscriberCount(channelId: string) {
  await ensureSchema();
  const rows = await db.execute(sql`
    SELECT COUNT(*)::int AS count FROM pasargad_channel_subscriptions WHERE channel_id = ${channelId}
  `);
  return Number(rows.rows[0]?.count || 0);
}

export async function updateChannelSubscription(sub: SignedChannelSubscription) {
  if (!verifyChannelSubscription(sub)) throw new Error('امضای اشتراک معتبر نیست.');
  if (!safePublicKey(sub.ed25519Public)) throw new Error('کلید عمومی نامعتبر است.');
  await ensureSchema();
  const now = Date.now();
  if (sub.active) {
    await db.execute(sql`
      INSERT INTO pasargad_channel_subscriptions (channel_id, public_key, created_at, updated_at)
      VALUES (${sub.channelId}, ${sub.ed25519Public}, ${sub.createdAt}, ${now})
      ON CONFLICT (channel_id, public_key) DO UPDATE SET updated_at = EXCLUDED.updated_at
    `);
  } else {
    await db.execute(sql`
      DELETE FROM pasargad_channel_subscriptions
      WHERE channel_id = ${sub.channelId} AND public_key = ${sub.ed25519Public}
    `);
  }
  return { count: await channelSubscriberCount(sub.channelId) };
}
