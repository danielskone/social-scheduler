// Daniel asked (2027-01-02): a Trinity reel went out on Facebook before the Made with AI switch
// existed, and Facebook stopped recommending it ("Unlabeled realistic AI content"). Runs once on
// the Mac (remembered by name): every post already live on a Facebook Page whose Made with AI
// switch is on gets the label added to the live post (meta.labelFacebookPost). Nothing is
// deleted or reposted; captions and times stay the same. The phone buzzes with the result.
const db = require('./db');
const meta = require('./meta');

db.exec(`CREATE TABLE IF NOT EXISTS one_time_fixes (
  name TEXT PRIMARY KEY,
  changed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function livePosts() {
  return db.prepare(`
    SELECT t.id, t.external_post_id, t.published_at, p.caption, a.id AS account_id, a.name, a.external_id, a.access_token
    FROM post_targets t JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id
    WHERE a.platform = 'facebook' AND a.ai = 1 AND t.status = 'published' AND t.external_post_id IS NOT NULL
    ORDER BY t.published_at`).all();
}

// Returns { labeled: [..], failed: [{ caption, reason }], retryLater }.
async function run({ gapMs = 2000 } = {}) {
  const labeled = [], failed = [];
  let retryLater = false;
  const list = livePosts();
  for (const [i, r] of list.entries()) {
    if (i) await sleep(gapMs);
    const caption = String(r.caption || '').split('\n')[0].slice(0, 40);
    try {
      await meta.labelFacebookPost(r, r.external_post_id);
      labeled.push(caption);
      console.log(`[ai-label] added Made with AI to live post ${r.external_post_id} on ${r.name}`);
    } catch (e) {
      // No internet or a dropped line: try the whole thing again at the next start.
      if (e.cause || /Could not reach|Couldn't connect/.test(e.message)) retryLater = true;
      failed.push({ caption, reason: e.message });
      console.error(`[ai-label] could not label live post ${r.external_post_id} on ${r.name}: ${e.message}`);
    }
  }
  return { labeled, failed, retryLater };
}

async function runOnce(name, { notify = require('./notify'), gapMs } = {}) {
  if (db.prepare('SELECT 1 FROM one_time_fixes WHERE name=?').get(name)) return null;
  const r = await run({ gapMs });
  if (r.retryLater) return r; // not remembered: it runs again after the next restart
  db.prepare('INSERT INTO one_time_fixes (name, changed) VALUES (?, ?)').run(name, r.labeled.length);
  if (!r.labeled.length && !r.failed.length) return r;
  const lines = [];
  if (r.labeled.length) lines.push(`Added the Made with AI label to ${r.labeled.length} Trinity Facebook post${r.labeled.length === 1 ? '' : 's'} that were already up.`);
  if (r.failed.length) lines.push(`Facebook refused ${r.failed.length}: "${r.failed[0].caption}". Facebook said: ${r.failed[0].reason}`);
  await notify.send('AI label added', lines.join('\n'), { tags: 'robot' }).catch(() => {});
  return r;
}

module.exports = { run, runOnce, livePosts };
