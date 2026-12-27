CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  keyword TEXT NOT NULL,
  media_id TEXT,                       -- NULL = any post
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  starts_at INTEGER NOT NULL           -- unix seconds; older comments are ignored
);
CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  result TEXT
);
CREATE INDEX IF NOT EXISTS inbox_pending ON inbox (done, next_at);
CREATE TABLE IF NOT EXISTS contacts (
  igsid TEXT PRIMARY KEY,
  username TEXT,
  campaign_id INTEGER,
  state TEXT NOT NULL,                 -- await_reply | await_follow | done
  nags INTEGER NOT NULL DEFAULT 0,
  last_in INTEGER NOT NULL DEFAULT 0,
  recheck_at INTEGER,
  rechecks INTEGER NOT NULL DEFAULT 0,
  opted_out INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_recheck ON contacts (recheck_at);
CREATE TABLE IF NOT EXISTS sends (
  key TEXT PRIMARY KEY,
  igsid TEXT,
  username TEXT,
  campaign_id INTEGER,
  text TEXT,
  status TEXT NOT NULL,                -- sending | sent | failed | unknown
  error TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sends_user ON sends (username, campaign_id);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS links (
  code TEXT PRIMARY KEY,               -- one per link sent; no person in here on purpose
  campaign_id INTEGER NOT NULL,
  day INTEGER NOT NULL,                -- unix seconds, midnight UTC of the day it was sent
  opens INTEGER NOT NULL DEFAULT 0,
  opened_at INTEGER,                   -- first open
  test INTEGER NOT NULL DEFAULT 0      -- 1 = sent to one of your test accounts (TEST_USERS)
);
