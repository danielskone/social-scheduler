const fs = require('fs');
const Database = require('better-sqlite3');
const config = require('./config');

fs.mkdirSync(config.mediaDir, { recursive: true });
const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Viral Post, Viral Touch CRM and Viral Clips run as separate programs that share
// this database: wait a moment for another one to finish writing instead of failing.
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('facebook','instagram','youtube','tiktok')),
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT,
  picture_url TEXT,
  access_token TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (platform, external_id)
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY,
  caption TEXT NOT NULL DEFAULT '',
  media_file TEXT,
  media_type TEXT CHECK (media_type IN ('image','video') OR media_type IS NULL),
  scheduled_at TEXT NOT NULL,          -- ISO 8601 UTC
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS post_targets (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','publishing','published','failed')),
  external_post_id TEXT,
  permalink TEXT,
  error TEXT,
  published_at TEXT,
  likes INTEGER, comments INTEGER, shares INTEGER, views INTEGER,
  stats_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS follower_snapshots (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  followers INTEGER NOT NULL,
  taken_on TEXT NOT NULL,              -- YYYY-MM-DD
  UNIQUE (account_id, taken_on)
);
`);

// Added later: media that is downloaded from a link after import.
if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'media_source_url')) {
  db.exec('ALTER TABLE posts ADD COLUMN media_source_url TEXT');
}

// Added later: YouTube and TikTok accounts. Older databases only allowed fewer platforms, and
// SQLite can't change that rule in place, so the accounts table is rebuilt (rows kept).
const acctSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='accounts'").get().sql;
if (!acctSql.includes("'tiktok'")) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(acctSql.replace('CREATE TABLE accounts', 'CREATE TABLE accounts_new').replace(/IN \('facebook'[^)]*\)/, "IN ('facebook','instagram','youtube','tiktok')"));
    db.exec('INSERT INTO accounts_new SELECT * FROM accounts; DROP TABLE accounts; ALTER TABLE accounts_new RENAME TO accounts;');
  })();
  db.pragma('foreign_keys = ON');
// Viral Post, Viral Touch CRM and Viral Clips run as separate programs that share
// this database: wait a moment for another one to finish writing instead of failing.
db.pragma('busy_timeout = 5000');
}

// Added later: optional video title (used for YouTube).
if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'title')) {
  db.exec('ALTER TABLE posts ADD COLUMN title TEXT');
}

// Added later: automatic retries for posts that fail for a temporary reason.
const targetCols = db.prepare('PRAGMA table_info(post_targets)').all().map((c) => c.name);
if (!targetCols.includes('attempts')) db.exec('ALTER TABLE post_targets ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0');
if (!targetCols.includes('retry_at')) db.exec('ALTER TABLE post_targets ADD COLUMN retry_at TEXT');

// Added later: accounts whose videos are all made with AI (for example an AI presenter).
// TikTok posts to them are always labeled "AI-generated" (TikTok's rules for realistic AI video).
if (!db.prepare('PRAGMA table_info(accounts)').all().some((c) => c.name === 'ai')) {
  db.exec('ALTER TABLE accounts ADD COLUMN ai INTEGER NOT NULL DEFAULT 0');
}

// Added later (bulk import and posting safeguards, 2026-12-31):
// posts.ai: this post is made with AI, so each app gets its own "AI info" label when it posts.
// posts.media_hash: a fingerprint of the video/photo, to warn about the same video twice in 21 days.
// post_targets.held_at: the Mac was asleep or the app was closed at posting time; this one waits
//   for your OK before it goes out late (see src/missed.js).
// accounts.connected_at: when this account was last connected (to warn before a sign-in runs out).
{
  const pc = db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name);
  if (!pc.includes('ai')) db.exec('ALTER TABLE posts ADD COLUMN ai INTEGER');
  if (!pc.includes('media_hash')) db.exec('ALTER TABLE posts ADD COLUMN media_hash TEXT');
  const tc = db.prepare('PRAGMA table_info(post_targets)').all().map((c) => c.name);
  if (!tc.includes('held_at')) db.exec('ALTER TABLE post_targets ADD COLUMN held_at TEXT');
  // verify_since: Facebook/Instagram dropped the connection at this time; check it didn't post before trying again.
  if (!tc.includes('verify_since')) db.exec('ALTER TABLE post_targets ADD COLUMN verify_since TEXT');
  const ac = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
  if (!ac.includes('connected_at')) db.exec('ALTER TABLE accounts ADD COLUMN connected_at TEXT');
}
db.exec(`
CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS account_health (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  state TEXT NOT NULL,          -- ok | soon | bad | unknown
  message TEXT,
  expires_at TEXT,
  checked_at TEXT NOT NULL,
  warned_on TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_hash ON posts(media_hash);
-- TikTok videos posted on the account some other way (by hand in the TikTok app, or an inbox
-- draft we could not link), so Analytics shows every video's numbers, not only ours.
CREATE TABLE IF NOT EXISTS tiktok_videos (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  caption TEXT, share_url TEXT, cover_url TEXT,
  likes INTEGER, comments INTEGER, shares INTEGER, views INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, video_id)
);
`);

// Look-up shortcuts so the calendar and analytics stay quick as posts pile up.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_posts_scheduled ON posts(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_targets_post ON post_targets(post_id);
CREATE INDEX IF NOT EXISTS idx_targets_status ON post_targets(status);
CREATE INDEX IF NOT EXISTS idx_targets_account ON post_targets(account_id);
`);

// Fix Facebook Reel links saved as "/reel/123/" (they opened on localhost).
db.prepare(`UPDATE post_targets SET permalink = 'https://www.facebook.com' || permalink WHERE permalink LIKE '/%'`).run();

module.exports = db;
