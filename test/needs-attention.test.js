// "Needs attention" on the Calendar: every post that did not go out, grouped by the reason, and Try all again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'needs-')), APP_PASSWORD: '' });
const app = require('../src/server');
const db = require('../src/db');

let server, base;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('failed posts are grouped by reason with what to do, and Try again puts them back in line', async () => {
  const yt = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('youtube','Y','Parade','t')").run().lastInsertRowid;
  const fb = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('facebook','P','NC Northpole','t')").run().lastInsertRowid;
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const add = (acct, at, status, error) => {
    const id = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('Parade!', ?)").run(at).lastInsertRowid;
    db.prepare('INSERT INTO post_targets (post_id, account_id, status, error) VALUES (?,?,?,?)').run(id, acct, status, error);
    return id;
  };
  const q1 = add(yt, day(2), 'failed', 'The request cannot be completed because you have exceeded your quota.');
  const q2 = add(yt, day(1), 'failed', 'quotaExceeded (tried 3 times)');
  const login = add(fb, day(1), 'failed', 'Error validating access token: Session has expired');
  add(fb, day(40), 'failed', 'old one'); // older than 30 days: not shown
  add(fb, day(1), 'published', null);
  const r = await (await fetch(`${base}/api/posts/failed`)).json();
  assert.strictEqual(r.count, 3);
  assert.deepStrictEqual(r.groups.map((g) => [g.key, g.platform, g.items.length]), [['limit', 'youtube', 2], ['login', 'facebook', 1]]);
  assert.match(r.groups[0].fix, /YouTube allows about 6 uploads a day/);
  assert.match(r.groups[1].fix, /Reconnect/);

  const tt = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('tiktok','T','NC North Pole','t')").run().lastInsertRowid;
  add(tt, day(1), 'failed', 'Your TikTok inbox has too many videos waiting to be posted. Open TikTok > Inbox and post or delete them. (waited 3 days; clear the TikTok inbox, then click Retry)');
  const only = await (await fetch(`${base}/api/posts/failed?platform=tiktok`)).json();
  assert.deepStrictEqual(only.groups.map((g) => [g.key, g.items.length]), [['inbox', 1]]);
  assert.match(only.groups[0].fix, /open the TikTok app, tap Inbox/);
  // Try these again (one group), then all.
  let out = await (await fetch(`${base}/api/posts/retry-failed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postIds: [login] }) })).json();
  assert.strictEqual(out.retried, 1);
  const st = (id) => db.prepare('SELECT status FROM post_targets WHERE post_id=?').get(id).status;
  assert.notStrictEqual(st(login), 'failed');
  assert.strictEqual(st(q1), 'failed');
  out = await (await fetch(`${base}/api/posts/retry-failed`, { method: 'POST' })).json();
  assert.ok(out.retried >= 2);
  const times = [q1, q2].map((id) => Date.parse(db.prepare('SELECT scheduled_at FROM posts WHERE id=?').get(id).scheduled_at));
  assert.ok(Math.abs(times[1] - times[0]) >= 59000, 'a minute apart');
  assert.ok(fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8').includes('openFailed'));
});
