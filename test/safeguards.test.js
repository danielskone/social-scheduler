// Bulk import from the Trinity folder, missed posts, no duplicates, account lights and Results.
// Everything here runs on a throwaway test database and folder: nothing is posted anywhere.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safeguards-'));
const folder = path.join(dir, 'Trinity VDOS');
fs.mkdirSync(folder);
const SECRET_PAGE_TOKEN = 'EAAG-page-token-that-must-never-show-1234567890';

// A pretend Facebook that answers the sign-in check.
let debugAnswer = {};
const seen = [];
const fakeGraph = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('Content-Type', 'application/json');
  if (u.pathname.endsWith('/debug_token')) return res.end(JSON.stringify({ data: debugAnswer[u.searchParams.get('input_token')] || { is_valid: true, expires_at: 0 } }));
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ method: req.method, path: u.pathname, body: req.headers['content-type']?.includes('urlencoded') ? body : '' });
    res.end(JSON.stringify({ id: '1', images: [{ source: 'https://cdn.example/p.jpg', width: 1 }], status_code: 'FINISHED', permalink: 'https://instagram.com/p/1' }));
  });
});

let server, base;
let app, db, folderImport, missed;
test.before(async () => {
  await new Promise((r) => fakeGraph.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    DATA_DIR: path.join(dir, 'data'), APP_PASSWORD: '', IMPORT_FOLDER: folder,
    META_APP_ID: '123', META_APP_SECRET: 'app-secret-xyz', GRAPH_BASE: `http://127.0.0.1:${fakeGraph.address().port}`,
  });
  app = require('../src/server');
  db = require('../src/db');
  folderImport = require('../src/folderimport');
  missed = require('../src/missed');
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
test.after(() => { server.close(); fakeGraph.close(); });

const fakeVideo = (name, fill) => {
  const buf = Buffer.alloc(4096, fill);
  Buffer.from('0000001866747970', 'hex').copy(buf, 0); // "ftyp" header like a real MP4
  fs.writeFileSync(path.join(folder, name), buf);
};
const addAccount = (platform, ext, name, username = null) => db.prepare('INSERT INTO accounts (platform, external_id, name, username, access_token) VALUES (?,?,?,?,?)')
  .run(platform, ext, name, username, SECRET_PAGE_TOKEN).lastInsertRowid;
const json = (p, body, headers = {}) => fetch(`${base}/api${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });

let fb, ig, tt;
test('posts.csv: preview checks every row, Approve all schedules them with the right captions', async () => {
  fb = addAccount('facebook', 'P1', 'NC Northpole');
  ig = addAccount('instagram', 'I1', 'NC Northpole', 'ncnorthpole');
  tt = addAccount('tiktok', 'T1', 'Trinity', 'trinitee192');
  fakeVideo('look1.mp4', 1);
  fakeVideo('look2.mov', 2);
  const y = new Date().getFullYear() + 1;
  fs.writeFileSync(path.join(folder, 'posts.csv'), [
    'Video file name,Accounts,Date,Time (New York),Facebook caption,Instagram caption,AI label',
    `look1.mp4,NC Northpole,${y}-01-15,5:30 PM,"FB words, with a comma","IG line one\nIG line two #ootd",yes`,
    `look2.mov,"fb: NC Northpole; tiktok: @trinitee192",7/4/${y},17:00,Summer FB,,no`,
  ].join('\r\n'));

  const p = await (await json('/folder-import/preview')).json();
  assert.ifError(p.error);
  assert.strictEqual(p.counts.rows, 2);
  assert.strictEqual(p.counts.problems, 0, JSON.stringify(p.rows.map((r) => r.problems)));
  assert.strictEqual(p.counts.posts, 4);
  const [r1, r2] = p.rows;
  assert.deepStrictEqual(r1.accounts.map((a) => a.platform).sort(), ['facebook', 'instagram']);
  assert.strictEqual(r1.when, `${y}-01-15T22:30:00.000Z`, 'winter: New York is 5 hours behind');
  assert.strictEqual(r2.when, `${y}-07-04T21:00:00.000Z`, 'summer: New York is 4 hours behind');
  assert.strictEqual(r1.igCaption, 'IG line one\nIG line two #ootd');
  assert.strictEqual(r1.ai, true);
  assert.deepStrictEqual(r2.accounts.map((a) => a.platform).sort(), ['facebook', 'tiktok']);
  assert.ok(r2.notes.some((n) => /TikTok uses the Facebook caption/.test(n)));
  assert.ok(!JSON.stringify(p).includes(SECRET_PAGE_TOKEN), 'no sign-in keys in the preview');

  const bad = await json('/folder-import/approve', { token: 'old' });
  assert.strictEqual(bad.status, 409, 'a changed file must be previewed again');
  const ok = await (await json('/folder-import/approve', { token: p.token })).json();
  assert.strictEqual(ok.created, 4);
  const rows = db.prepare(`SELECT p.caption, p.ai, p.media_file, p.media_type, p.media_hash, a.platform FROM posts p JOIN post_targets t ON t.post_id=p.id JOIN accounts a ON a.id=t.account_id ORDER BY p.scheduled_at, a.platform`).all();
  assert.deepStrictEqual(rows.map((r) => [r.platform, r.caption, r.ai]), [
    ['facebook', 'FB words, with a comma', 1], ['instagram', 'IG line one\nIG line two #ootd', 1],
    ['facebook', 'Summer FB', 0], ['tiktok', 'Summer FB', 0],
  ]);
  assert.strictEqual(rows[0].media_file, rows[1].media_file, 'FB and IG share one copy of the video');
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'media', rows[0].media_file)));
  assert.ok(rows.every((r) => r.media_hash));
  assert.ok(fs.existsSync(path.join(folder, 'look1.mp4')), 'the original video stays in the folder');

  // Approving the same file again adds nothing.
  const again = await (await json('/folder-import/preview')).json();
  assert.strictEqual(again.counts.already, 2);
  const twice = await (await json('/folder-import/approve', { token: again.token })).json();
  assert.strictEqual(twice.created, 0);
});

test('rows with problems block Approve all, and only files in the folder can be used', async () => {
  fs.writeFileSync(path.join(dir, 'secret.mp4'), 'x');
  fs.writeFileSync(path.join(folder, 'posts.csv'), [
    'video,accounts,date,time,facebook caption,instagram caption,ai',
    'nothere.mp4,NC Northpole,2099-01-01,9:00 AM,a,b,no',
    '../secret.mp4,NC Northpole,2099-01-01,9:00 AM,a,b,no',
    'look1.mp4,Nobody,2099-01-01,9:00 AM,a,b,no',
    'look1.mp4,NC Northpole,2020-01-01,9:00 AM,a,b,no',
    'look1.mp4,NC Northpole,2099-02-30,9:00 AM,a,b,maybe',
  ].join('\n'));
  const p = await (await json('/folder-import/preview')).json();
  assert.strictEqual(p.counts.problems, 5);
  const msgs = p.rows.map((r) => r.problems.join(' | '));
  assert.match(msgs[0], /not in the folder/);
  assert.match(msgs[1], /only the file name/);
  assert.match(msgs[2], /no connected account called "Nobody"/);
  assert.match(msgs[3], /in the past/);
  assert.match(msgs[4], /not a real date/);
  assert.match(msgs[4], /yes or no/);
  const r = await json('/folder-import/approve', { token: p.token });
  assert.strictEqual(r.status, 400);
});

test('no duplicates: the same video on the same account within 21 days is flagged', async () => {
  const y = new Date().getFullYear() + 1;
  // look1.mp4 is already on NC Northpole on Jan 15 (first test). Same video 10 days later, and 30 days later.
  fakeVideo('copy-of-look1.mp4', 1); // same content, other name: still the same video
  fs.writeFileSync(path.join(folder, 'posts.csv'), [
    'video,accounts,date,time,facebook caption,instagram caption,ai',
    `copy-of-look1.mp4,facebook: NC Northpole,${y}-01-25,9:00 AM,again,,no`,
    `look1.mp4,facebook: NC Northpole,${y}-02-25,9:00 AM,later,,no`,
  ].join('\n'));
  const p = await (await json('/folder-import/preview')).json();
  assert.strictEqual(p.counts.problems, 0);
  assert.strictEqual(p.rows[0].repeats.length, 1);
  assert.strictEqual(p.rows[0].repeats[0].status, 'scheduled');
  assert.strictEqual(p.rows[1].repeats.length, 0, '41 days later is fine');
  const r = await (await json('/folder-import/approve', { token: p.token, skipRepeats: true })).json();
  assert.strictEqual(r.created, 1);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM posts WHERE caption='again'").get().n, 0);

  // New post asks before scheduling the same video again.
  const send = (extra = {}) => {
    const fd = new FormData();
    fd.set('caption', 'by hand');
    fd.set('accountIds', String(fb));
    fd.set('scheduledAt', new Date(Date.UTC(y, 0, 20, 15)).toISOString());
    fd.set('media', new Blob([fs.readFileSync(path.join(folder, 'look1.mp4'))], { type: 'video/mp4' }), 'look1.mp4');
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    return fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  };
  const asked = await send();
  assert.strictEqual(asked.status, 409);
  const body = await asked.json();
  assert.strictEqual(body.repeat, true);
  assert.strictEqual(body.repeats[0].account, 'NC Northpole');
  assert.strictEqual((await send({ allowRepeat: '1' })).status, 201);
});

test('the folder import only works on the Mac itself', async () => {
  const st = await (await fetch(`${base}/api/folder-import/status`)).json();
  assert.strictEqual(st.available, true);
  for (const headers of [
    { 'X-Forwarded-For': '8.8.8.8' }, { 'Tailscale-Funnel-Request': '?1' }, { 'cf-connecting-ip': '1.2.3.4' },
    { Origin: 'https://evil.example' },
  ]) {
    const r = await json('/folder-import/preview', {}, headers);
    assert.strictEqual(r.status, 404, JSON.stringify(headers));
  }
  // A request that names the public address (fetch can't change Host, so use http.request).
  const status = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/folder-import/preview', method: 'POST',
      headers: { Host: 'viralpost.tail90f661.ts.net', 'Content-Type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end('{}');
  });
  assert.strictEqual(status, 404);
  const viaIp = await fetch(`http://127.0.0.1:${server.address().port}/api/folder-import/status`, { headers: { 'X-Forwarded-Host': 'app.viralattraction.com' } });
  assert.strictEqual((await viaIp.json()).available, false);
});

test('missed posts wait for your OK instead of going out late', async () => {
  const now = new Date();
  const addDue = (minsAgo, acct = fb) => {
    const id = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('missed one', ?)").run(new Date(now - minsAgo * 60e3).toISOString()).lastInsertRowid;
    return db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)').run(id, acct).lastInsertRowid;
  };
  const buzz = [];
  const notify = { send: async (title, body) => buzz.push(title) };
  db.prepare("INSERT INTO app_state (key, value) VALUES ('heartbeat', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(new Date(now - 60e3).toISOString());
  assert.deepStrictEqual(missed.tick(now, { notify }), [], 'app was running: nothing held');

  // The Mac slept for 2 hours.
  const a = addDue(90), b = addDue(30);
  const justNow = addDue(1); // due a minute ago: just goes
  db.prepare("UPDATE app_state SET value=? WHERE key='heartbeat'").run(new Date(now - 120 * 60e3).toISOString());
  const held = missed.tick(now, { notify });
  assert.deepStrictEqual(held.sort(), [a, b].sort());
  assert.deepStrictEqual(buzz, ['Posts were missed']);
  assert.strictEqual(db.prepare('SELECT held_at FROM post_targets WHERE id=?').get(justNow).held_at, null);

  // Held posts aren't picked up by the scheduler and don't block automatic updates.
  const due = db.prepare("SELECT t.id FROM post_targets t JOIN posts p ON p.id=t.post_id WHERE t.status='scheduled' AND t.held_at IS NULL AND p.scheduled_at <= ?").all(now.toISOString()).map((r) => r.id);
  assert.ok(!due.includes(a) && !due.includes(b));
  db.prepare('DELETE FROM post_targets WHERE id=?').run(justNow);

  const list = await (await fetch(`${base}/api/missed`)).json();
  assert.deepStrictEqual(list.items.map((i) => i.target_id).sort(), [a, b].sort());
  const res = await (await fetch(`${base}/api/results?status=missed`)).json();
  assert.strictEqual(res.items.length, 2);

  await json('/missed/skip', { targetIds: [a] });
  const sa = db.prepare('SELECT status, error, held_at FROM post_targets WHERE id=?').get(a);
  assert.strictEqual(sa.status, 'failed');
  assert.match(sa.error, /^Missed:/);
  const failed = await (await fetch(`${base}/api/posts/failed`)).json();
  assert.ok(failed.groups.some((g) => g.key === 'missed'));

  missed.send([b], now.getTime());
  const sb = db.prepare('SELECT status, held_at, retry_at FROM post_targets WHERE id=?').get(b);
  assert.strictEqual(sb.held_at, null);
  assert.strictEqual(sb.status, 'scheduled');
  db.prepare('DELETE FROM post_targets WHERE id=?').run(b); // don't let the test scheduler try it
  const { quietForPosts } = require('../src/autoupdate');
  assert.strictEqual(typeof quietForPosts(db), 'boolean');
});

test('account check: green, yellow before a sign-in runs out, red when signed out; keys never shown', async () => {
  const soon = addAccount('facebook', 'P2', 'Soon Page');
  db.prepare('UPDATE accounts SET access_token=? WHERE id=?').run('tok-soon-abcdefghijk', soon);
  const out = addAccount('facebook', 'P3', 'Gone Page');
  db.prepare('UPDATE accounts SET access_token=? WHERE id=?').run('tok-gone-abcdefghijk', out);
  debugAnswer = {
    'tok-soon-abcdefghijk': { is_valid: true, expires_at: 0, data_access_expires_at: Math.floor(Date.now() / 1000) + 3 * 86400 },
    'tok-gone-abcdefghijk': { is_valid: false, error: { message: 'Session has expired' } },
  };
  db.prepare("DELETE FROM accounts WHERE platform='tiktok'").run(); // no TikTok keys in tests
  const r = await (await json('/accounts/health/check')).json();
  const by = Object.fromEntries(r.accounts.map((a) => [a.name + a.platform, a]));
  assert.strictEqual(by['NC Northpolefacebook'].state, 'ok');
  assert.strictEqual(by['Soon Pagefacebook'].state, 'soon');
  assert.match(by['Soon Pagefacebook'].message, /runs out in 3 days/);
  assert.strictEqual(by['Gone Pagefacebook'].state, 'bad');
  const text = JSON.stringify(r) + JSON.stringify(await (await fetch(`${base}/api/accounts/health`)).json()) + JSON.stringify(await (await fetch(`${base}/api/accounts`)).json());
  for (const s of [SECRET_PAGE_TOKEN, 'tok-soon-abcdefghijk', 'tok-gone', 'app-secret-xyz']) assert.ok(!text.includes(s), `${s} must not be shown`);

  const buzz = [];
  await require('../src/health').checkAll({ alert: true, notify: { send: async (t, b) => buzz.push(b) } });
  await require('../src/health').checkAll({ alert: true, notify: { send: async (t, b) => buzz.push(b) } });
  assert.strictEqual(buzz.length, 1, 'one phone warning a day');
  assert.match(buzz[0], /Soon Page/);
  assert.match(buzz[0], /Gone Page/);
});

test('Results lists every post with status, link, error and numbers', async () => {
  const at = new Date(Date.now() - 2 * 864e5).toISOString();
  const p = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('went out', ?)").run(at).lastInsertRowid;
  db.prepare("INSERT INTO post_targets (post_id, account_id, status, permalink, published_at, views, likes, comments) VALUES (?,?,'published','https://facebook.com/p/1',?,500,40,3)").run(p, fb, at);
  const q = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('did not', ?)").run(at).lastInsertRowid;
  db.prepare("INSERT INTO post_targets (post_id, account_id, status, error) VALUES (?,?,'failed','Instagram said no (code 9004)')").run(q, ig);
  const r = await (await fetch(`${base}/api/results?days=7`)).json();
  const pub = r.items.find((i) => i.caption === 'went out');
  assert.deepStrictEqual([pub.status, pub.permalink, pub.views, pub.likes, pub.comments], ['published', 'https://facebook.com/p/1', 500, 40, 3]);
  const bad = r.items.find((i) => i.caption === 'did not');
  assert.strictEqual(bad.status, 'failed');
  assert.match(bad.error, /9004/);
  assert.ok(r.counts.published >= 1 && r.counts.failed >= 1);
  const onlyFailed = await (await fetch(`${base}/api/results?days=7&status=failed`)).json();
  assert.ok(onlyFailed.items.every((i) => i.status === 'failed'));
  assert.ok(!JSON.stringify(r).includes(SECRET_PAGE_TOKEN));
});

test('AI label yes: Instagram gets the Meta AI info flag; no means no flag', async () => {
  const meta = require('../src/meta');
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'media', 'ai.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'));
  const acct = { platform: 'instagram', external_id: 'I1', access_token: 't' };
  seen.length = 0;
  await meta.publishInstagram(acct, { caption: 'x', media_file: 'ai.jpg', media_type: 'image', ai: 1 }, { pollMs: 1 });
  assert.match(seen.find((r) => r.path.endsWith('/I1/media')).body, /is_ai_generated=true/);
  seen.length = 0;
  await meta.publishInstagram(acct, { caption: 'x', media_file: 'ai.jpg', media_type: 'image', ai: 0 }, { pollMs: 1 });
  assert.doesNotMatch(seen.find((r) => r.path.endsWith('/I1/media')).body, /is_ai_generated/);
});

test('CSV and New York time helpers', () => {
  const rows = folderImport.parseCsv('a;b;c\n1;"x;y";3\n');
  assert.deepStrictEqual(rows, [['a', 'b', 'c'], ['1', 'x;y', '3']]);
  assert.deepStrictEqual(folderImport.parseDate('Jan 5, 2027'), [2027, 1, 5]);
  assert.deepStrictEqual(folderImport.parseTime('12:15 am'), [0, 15]);
  assert.deepStrictEqual(folderImport.parseTime('12 PM'), [12, 0]);
  assert.strictEqual(folderImport.parseTime('25:00'), null);
  assert.strictEqual(folderImport.nyToIso([2027, 3, 14], [12, 0]), '2027-03-14T16:00:00.000Z', 'day summer time starts');
});
