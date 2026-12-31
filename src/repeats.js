// "No duplicates": warns when the same video (or photo) is already scheduled or posted on the
// same account within 21 days. Videos are compared by a fingerprint of the file itself, so a
// copy with another file name still counts as the same video.
//
// The fingerprint reads only the size, the start, the middle and the end of the file, so it is
// quick even for videos of many GB. It's saved on the post (posts.media_hash).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const WINDOW_DAYS = 21;
const PIECE = 1024 * 1024;

async function fingerprint(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const h = crypto.createHash('sha256').update(`size:${size};`);
    const starts = size <= 3 * PIECE ? [0] : [0, Math.floor(size / 2) - PIECE / 2, size - PIECE];
    for (const at of starts) {
      const len = Math.min(size <= 3 * PIECE ? size : PIECE, size - at);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, at);
      h.update(buf);
    }
    return h.digest('hex').slice(0, 40);
  } finally {
    await fh.close();
  }
}

const byFile = new Map(); // media file name -> fingerprint (files never change once saved)
async function hashOfMediaFile(name) {
  if (!name) return null;
  if (byFile.has(name)) return byFile.get(name);
  let h = null;
  try { h = await fingerprint(path.join(config.mediaDir, name)); } catch { /* missing file */ }
  if (h) byFile.set(name, h);
  return h;
}

// Fills in the fingerprint of posts that don't have one yet (older posts), only where needed.
async function fillHashes(postRows) {
  const set = db.prepare('UPDATE posts SET media_hash=? WHERE id=?');
  for (const p of postRows) {
    if (p.media_hash || !p.media_file) continue;
    const h = await hashOfMediaFile(p.media_file);
    if (h) { set.run(h, p.id); p.media_hash = h; }
  }
}

// Every post on these accounts within 21 days of `at` that uses the same video.
// Returns [{ accountId, postId, when, status, permalink }].
async function findRepeats({ hash, accountIds, at, excludePostIds = [] }) {
  if (!hash || !accountIds.length) return [];
  const t = Date.parse(at);
  const from = new Date(t - WINDOW_DAYS * 864e5).toISOString();
  const to = new Date(t + WINDOW_DAYS * 864e5).toISOString();
  const marks = accountIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT p.id, p.media_file, p.media_hash, p.scheduled_at, t.account_id, t.status, t.permalink, t.published_at
    FROM posts p JOIN post_targets t ON t.post_id=p.id
    WHERE t.account_id IN (${marks}) AND t.status IN ('scheduled','publishing','published')
      AND COALESCE(t.published_at, p.scheduled_at) BETWEEN ? AND ? AND p.media_file IS NOT NULL`).all(...accountIds, from, to);
  const skip = new Set(excludePostIds.map(Number));
  const todo = rows.filter((r) => !skip.has(r.id));
  await fillHashes(todo);
  return todo.filter((r) => r.media_hash === hash).map((r) => ({
    accountId: r.account_id, postId: r.id, when: r.published_at || r.scheduled_at, status: r.status, permalink: r.permalink || null,
  }));
}

module.exports = { fingerprint, hashOfMediaFile, findRepeats, WINDOW_DAYS };
