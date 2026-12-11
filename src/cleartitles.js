// Daniel asked (2026-12-11) to remove the titles from every post that hasn't gone out yet.
// The title only shows on calendar cards and is sent to YouTube as the video title. With no
// title, the calendar shows the caption and YouTube uses the caption's first line (see
// youtube.js titleFor), so captions, photos and videos stay exactly as they are.
// Runs once on the Mac (remembered by name), then buzzes the phone with how many were cleared.
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS one_time_fixes (
  name TEXT PRIMARY KEY,
  changed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Posts not sent yet: no account has received them (same rule as Calendar > Delete all).
function run() {
  return db.prepare(`UPDATE posts SET title=NULL WHERE title IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id=posts.id AND t.status IN ('published','publishing'))`).run().changes;
}

async function runOnce(name, { notify = require('./notify') } = {}) {
  if (db.prepare('SELECT 1 FROM one_time_fixes WHERE name=?').get(name)) return null;
  const n = run();
  db.prepare('INSERT INTO one_time_fixes (name, changed) VALUES (?, ?)').run(name, n);
  console.log(`[titles] cleared the title of ${n} posts not sent yet`);
  if (n) await notify.send('Titles removed', `${n} post${n === 1 ? '' : 's'} not sent yet no longer ${n === 1 ? 'has a title' : 'have titles'}. Captions and videos are unchanged.`, { tags: 'calendar' }).catch(() => {});
  return n;
}

module.exports = { run, runOnce };
