-- Pasargad Cloud Relay schema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS inbox (
  box TEXT NOT NULL,
  env_id TEXT NOT NULL,
  wire TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY (box, env_id)
);
CREATE INDEX IF NOT EXISTS inbox_box_created ON inbox (box, created);

CREATE TABLE IF NOT EXISTS blob_meta (
  id TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  total INTEGER NOT NULL,
  mime TEXT,
  by TEXT,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blob_chunk (
  id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (id, idx)
);


-- Public Cyrus reel index. The signed wire is retained so clients can verify it;
-- the worker stores metadata only and never interprets the encrypted media.
CREATE TABLE IF NOT EXISTS reels (
  id TEXT PRIMARY KEY,
  author_pub TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  caption TEXT NOT NULL,
  wire TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reels_created ON reels (created DESC);
CREATE INDEX IF NOT EXISTS reels_expires ON reels (expires);

-- Public signed channel backlog. Clients cryptographically verify each wire;
-- the worker only provides best-effort offline delivery for subscribed channels.
CREATE TABLE IF NOT EXISTS channel_messages (
  channel_id TEXT NOT NULL,
  env_id TEXT NOT NULL,
  author_pub TEXT NOT NULL,
  wire TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY (channel_id, env_id)
);
CREATE INDEX IF NOT EXISTS channel_messages_created ON channel_messages (channel_id, created DESC);
CREATE INDEX IF NOT EXISTS channel_messages_expires ON channel_messages (expires);


-- Pasargad Connect: metadata/cache for public Telegram channels only.
-- Plaintext is stored only for explicitly configured public Connect sources,
-- never mixed with encrypted Pasargad messages.
CREATE TABLE IF NOT EXISTS connect_channels (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  last_sync INTEGER,
  last_error TEXT,
  post_count INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS connect_channels_updated ON connect_channels (updated DESC);

CREATE TABLE IF NOT EXISTS connect_posts (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL,
  media_json TEXT NOT NULL DEFAULT '[]',
  created INTEGER NOT NULL,
  UNIQUE(channel_id, external_id),
  FOREIGN KEY(channel_id) REFERENCES connect_channels(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS connect_posts_channel_published ON connect_posts (channel_id, published DESC);

CREATE TABLE IF NOT EXISTS connect_sync_locks (
  channel_id TEXT PRIMARY KEY,
  locked_until INTEGER NOT NULL
);


-- Encrypted owner identity recovery. The recovery code is never stored here;
-- only its one-way lookup hash and client-side ciphertext are persisted.
CREATE TABLE IF NOT EXISTS owner_recovery (
  lookup TEXT PRIMARY KEY,
  owner_pub TEXT NOT NULL,
  bundle_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

 
-- Native Android FCM tokens are bound to opaque mailbox IDs, never message contents.
CREATE TABLE IF NOT EXISTS fcm_tokens (
  box TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (box, token)
);
CREATE INDEX IF NOT EXISTS fcm_tokens_box ON fcm_tokens (box);

-- Channel / group membership counter (subscribe button).
-- Content-blind: `target` is a client-side hash of the channel/group id and
-- `member` is a per-target hash of the member's Ed25519 key, so the worker never
-- stores names, raw chat ids or raw keys and rows cannot be joined across chats.
-- `ts` is the signed time of the latest op; older/replayed ops are ignored.
CREATE TABLE IF NOT EXISTS chat_members (
  target TEXT NOT NULL,
  member TEXT NOT NULL,
  active INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (target, member)
);
CREATE INDEX IF NOT EXISTS chat_members_target_active ON chat_members (target, active);
