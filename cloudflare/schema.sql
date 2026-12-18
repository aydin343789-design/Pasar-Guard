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
