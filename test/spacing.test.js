// 5 minutes between video uploads, and a dropped Facebook connection: check first, then retry
// only the account that failed. Uses a pretend Facebook; nothing is posted anywhere.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

let mode = {};          // how the pretend Facebook behaves
const calls = [];
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  calls.push(`${req.method} ${u.pathname}`);
  res.setHeader('Content-Type', 'application/json');
  req.resume();
  req.on('end', () => {
    if (req.method === 'POST' && /\/(photos|videos)$/.test(u.pathname) && mode.drop > 0) { mode.drop--; return req.socket.destroy(); }
    if (u.pathname.endsWith('/published_posts') || u.pathname.endsWith('/videos') && req.method === 'GET' || u.pathname.endsWith('/media') && req.method === 'GET') {
      if (mode.cantLook) { res.statusCode = 400; return res.end(JSON.stringify({ error: { message: '(#10) needs pages_read_engagement', code: 10 } })); }
      return res.end(JSON.stringify({ data: mode.listed || [] }));
    }
    res.end(JSON.stringify({ id: `post${calls.length}`, post_id: `page_post${calls.length}`, permalink_url: 'https://www.facebook.com/p/1' }));
  });
});

let db, scheduler;
test.before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'spacing-')), APP_PASSWORD: '', GRAPH_BASE: base, GRAPH_VIDEO_BASE: base, POST_SPACING_MINUTES: '0' });
  db = require('../src/db');
  scheduler = require('../src/scheduler');
  fs.mkdirSync(path.join(process.env.DATA_DIR, 'media'), { recursive: true });
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'pic.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'));
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'vid.mp4'), Buffer.from('000000186674797069736f6d', 'hex'));
});
test.after(() => fake.close());

const acct = (ext, name) => db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('facebook',?,?,'tok')").run(ext, name).lastInsertRowid;
function post(caption, file, type, at, ...accts) {
  const id = db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at, fit) VALUES (?,?,?,?,0)').run(caption, file, type, at.toISOString()).lastInsertRowid;
  return accts.map((a) => db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)').run(id, a).lastInsertRowid);
}
const target = (id) => db.prepare('SELECT * FROM post_targets WHERE id=?').get(id);
const sends = () => calls.filter((c) => /^POST .*\/(photos|videos)$/.test(c)).length;

test('video uploads go at least 5 minutes apart, on any account', async () => {
  const a = acct('A1', 'Page A'), b = acct('B1', 'Page B');
  const now = new Date();
  const [t1] = post('video one', 'vid.mp4', 'video', new Date(now - 1000), a);
  const [t2] = post('video two', 'vid.mp4', 'video', new Date(now - 1000), b);
  await scheduler.publishDue(now);
  const done = [target(t1), target(t2)].filter((t) => t.status === 'published');
  const waiting = [target(t1), target(t2)].find((t) => t.status === 'scheduled');
  assert.strictEqual(done.length, 1);
  assert.ok(Date.parse(waiting.retry_at) - now.getTime() >= 5 * 60e3 - 1000, 'the second waits about 5 minutes');
  await scheduler.publishDue(new Date(now.getTime() + 2 * 60e3));
  assert.strictEqual(target(waiting.id).status, 'scheduled', 'still waiting after 2 minutes');
  await scheduler.publishDue(new Date(Date.now() + 6 * 60e3));
  assert.strictEqual(target(waiting.id).status, 'published');
});

test('dropped connection: it checks the Page first and does not post twice', async () => {
  const p = acct('P1', 'Page P'), q = acct('Q1', 'Page Q');
  const now = new Date(Date.now() + 60 * 60e3);
  const [tp, tq] = post('Navy set for date night', 'pic.jpg', 'image', new Date(now - 1000), p, q);
  mode = { drop: 1 };
  const before = sends();
  await scheduler.publishDue(now);
  const dropped = [target(tp), target(tq)].find((t) => t.status === 'scheduled');
  const ok = [target(tp), target(tq)].find((t) => t.status === 'published');
  assert.ok(dropped && ok, 'only the account that failed waits; the other one posted');
  assert.ok(dropped.verify_since);
  assert.match(dropped.error, /dropped the connection.*checks that it did not post/);
  // 15 minutes later Facebook shows the post: it went out after all, so it is not sent again.
  mode = { listed: [{ id: 'found1', message: 'Navy set for date night', created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/found1' }] };
  const sent = sends();
  await scheduler.publishDue(new Date(now.getTime() + 16 * 60e3));
  const after = target(dropped.id);
  assert.strictEqual(after.status, 'published');
  assert.strictEqual(after.external_post_id, 'found1');
  assert.strictEqual(sends(), sent, 'no second upload');
  assert.strictEqual(sent - before, 2);
});

test('dropped connection and the post is not there: sent again to that account only', async () => {
  const r = acct('R1', 'Page R');
  const now = new Date(Date.now() + 2 * 3600e3);
  const [t] = post('Rooftop gala look', 'pic.jpg', 'image', new Date(now - 1000), r);
  mode = { drop: 1 };
  await scheduler.publishDue(now);
  assert.strictEqual(target(t).status, 'scheduled');
  mode = { listed: [{ id: 'other', message: 'some older post', created_time: new Date().toISOString() }] };
  const sent = sends();
  await scheduler.publishDue(new Date(now.getTime() + 16 * 60e3));
  assert.strictEqual(target(t).status, 'published');
  assert.strictEqual(sends(), sent + 1);
});

test("dropped connection and Facebook won't let us look: not retried, you are told to check", async () => {
  const s = acct('S1', 'Page S');
  const now = new Date(Date.now() + 3 * 3600e3);
  const [t] = post('Light denim + navy', 'pic.jpg', 'image', new Date(now - 1000), s);
  mode = { drop: 1 };
  await scheduler.publishDue(now);
  mode = { cantLook: true };
  const sent = sends();
  await scheduler.publishDue(new Date(now.getTime() + 16 * 60e3));
  const after = target(t);
  assert.strictEqual(after.status, 'failed');
  assert.match(after.error, /could not check if it went out.*Try again/);
  assert.strictEqual(sends(), sent, 'nothing sent without knowing');
});

test('TikTok "who can see it" is only required when TikTok is picked', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<select id="tt-privacy">/, 'not required in the page itself');
  const js = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(js, /\$\('#tt-privacy'\)\.required = show;/);
});
