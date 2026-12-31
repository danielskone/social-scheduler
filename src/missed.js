// "Missed posts": when the iMac was asleep or Viral Post was closed at a post's time, that post
// is NOT sent late by itself. It waits (post_targets.held_at), your phone buzzes once, and the
// app shows the list with "Send them now" or "Don't send". Nothing goes out late without your OK.
//
// How it knows: the scheduler ticks every minute and writes down the time of each tick
// (app_state 'heartbeat'). A gap of more than 5 minutes between ticks means the Mac was asleep
// or the app was off; every post that was due during the gap is held.
const db = require('./db');

const GAP_MS = 5 * 60e3;   // a pause longer than this = the app was not running
const LATE_MS = 3 * 60e3;  // posts less late than this just go (a normal restart takes ~1 minute)

const getBeat = db.prepare("SELECT value FROM app_state WHERE key='heartbeat'");
const setBeat = db.prepare("INSERT INTO app_state (key, value) VALUES ('heartbeat', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");

// Called on every scheduler tick, before anything is sent. Returns the targets it held.
function tick(now = new Date(), { notify = require('./notify') } = {}) {
  const last = Date.parse(getBeat.get()?.value || '');
  setBeat.run(now.toISOString());
  if (isNaN(last) || now - last <= GAP_MS) return [];
  const from = new Date(last - 60e3).toISOString();
  const until = new Date(now.getTime() - LATE_MS).toISOString();
  const rows = db.prepare(`
    SELECT t.id FROM post_targets t JOIN posts p ON p.id=t.post_id
    WHERE t.status='scheduled' AND t.held_at IS NULL
      AND COALESCE(t.retry_at, p.scheduled_at) > ? AND COALESCE(t.retry_at, p.scheduled_at) <= ?`).all(from, until);
  if (!rows.length) return [];
  const stamp = now.toISOString();
  const hold = db.prepare('UPDATE post_targets SET held_at=? WHERE id=?');
  db.transaction(() => rows.forEach((r) => hold.run(stamp, r.id)))();
  const off = Math.round((now - last) / 60e3);
  console.log(`[missed] the app was not running for ${off} min; ${rows.length} post(s) held until you say send or skip`);
  notify.send('Posts were missed', `${rows.length} post${rows.length === 1 ? ' was' : 's were'} due while the iMac was asleep or Viral Post was closed. Nothing was sent late. Open Viral Post to send or skip ${rows.length === 1 ? 'it' : 'them'}.`,
    { priority: 'high', tags: 'alarm_clock' }).catch(() => {});
  return rows.map((r) => r.id);
}

function list() {
  return db.prepare(`
    SELECT t.id AS target_id, t.post_id, t.held_at, COALESCE(t.retry_at, p.scheduled_at) AS due_at, p.scheduled_at, p.caption, p.title,
           p.media_file, p.media_type, a.platform, a.name AS account_name
    FROM post_targets t JOIN posts p ON p.id=t.post_id JOIN accounts a ON a.id=t.account_id
    WHERE t.held_at IS NOT NULL AND t.status='scheduled' ORDER BY p.scheduled_at, t.id`).all()
    .map((r) => ({ ...r, thumb_url: r.media_file ? `/thumb/${r.media_file}` : null }));
}

const pick = (ids) => {
  const held = list();
  if (!Array.isArray(ids)) return held;
  const want = new Set(ids.map(Number));
  return held.filter((h) => want.has(h.target_id));
};

// "Send them now": one minute apart, so the apps don't see a burst. (Posts to the same account
// are also kept apart by the scheduler's spacing.)
function send(ids, now = Date.now()) {
  const rows = pick(ids);
  const posts = [...new Set(rows.map((r) => r.post_id))];
  const up = db.prepare('UPDATE post_targets SET held_at=NULL, retry_at=? WHERE id=?');
  db.transaction(() => rows.forEach((r) => up.run(new Date(now + posts.indexOf(r.post_id) * 60e3).toISOString(), r.target_id)))();
  return { sent: rows.length };
}

// "Don't send": it stays on the calendar as not sent, with the reason.
function skip(ids) {
  const rows = pick(ids);
  const up = db.prepare(`UPDATE post_targets SET held_at=NULL, retry_at=NULL, status='failed',
    error='Missed: the iMac was asleep or Viral Post was closed at its time, and you chose not to send it late.' WHERE id=?`);
  db.transaction(() => rows.forEach((r) => up.run(r.target_id)))();
  return { skipped: rows.length };
}

module.exports = { tick, list, send, skip, GAP_MS };
