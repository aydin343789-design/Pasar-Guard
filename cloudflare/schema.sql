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
