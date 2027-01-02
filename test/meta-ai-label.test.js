// Made with AI label on Facebook and Instagram (Trinity, 2027-01-01).
// Runs on a throwaway database against a pretend Facebook/Instagram: nothing is posted anywhere.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-ai-'));
const seen = [];
let refuse = null; // a path ending that answers with Meta's error
const fakeGraph = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ method: req.method, path: u.pathname, body });
    res.setHeader('Content-Type', 'application/json');
    const p = u.pathname.replace(/^\/v[\d.]+\//, '');
    if (refuse && p.endsWith(refuse.path) && (!refuse.body || refuse.body.test(body))) { res.statusCode = 400; return res.end(JSON.stringify({ error: refuse.error })); }
    if (p.endsWith('/video_reels') && /upload_phase=start/.test(body)) return res.end(JSON.stringify({ video_id: 'vr1' }));
    if (p.endsWith('/video_reels')) return res.end(JSON.stringify({ success: true, post_id: 'P1_9' }));
    if (p.endsWith('/media') && /upload_type=resumable/.test(body)) return res.end(JSON.stringify({ id: 'reel1' }));
    res.end(JSON.stringify({ id: 'c1', success: true, images: [{ source: 'https://cdn.example/p.jpg', width: 1 }], status_code: 'FINISHED', permalink: 'https://x/1' }));
  });
});

let db, meta, scheduler, server, base, aiaccounts;
const media = () => path.join(process.env.DATA_DIR, 'media');
const makeVideo = (name, w, h, sec) => execFileSync(require('ffmpeg-static'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:d=${sec}`, '-pix_fmt', 'yuv420p', path.join(media(), name)]);

test.before(async () => {
  await new Promise((r) => fakeGraph.listen(0, '127.0.0.1', r));
  const g = `http://127.0.0.1:${fakeGraph.address().port}`;
  Object.assign(process.env, { DATA_DIR: path.join(dir, 'data'), APP_PASSWORD: '', GRAPH_BASE: g, GRAPH_VIDEO_BASE: g, IG_UPLOAD_BASE: g, SKIP_MEDIA_CHECK: '1', POST_SPACING_MINUTES: '0', VIDEO_GAP_MINUTES: '0' });
  const app = require('../src/server');
  db = require('../src/db');
  meta = require('../src/meta');
  scheduler = require('../src/scheduler');
  aiaccounts = require('../src/aiaccounts');
  fs.mkdirSync(media(), { recursive: true });
  makeVideo('tall.mp4', 360, 640, 4);
  makeVideo('wide.mp4', 640, 360, 4);
  fs.writeFileSync(path.join(media(), 'pic.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
test.after(() => { server.close(); fakeGraph.close(); });

const add = (platform, ext, name, username = null, ai = 0) => db.prepare('INSERT INTO accounts (platform, external_id, name, username, access_token, ai) VALUES (?,?,?,?,?,?)')
  .run(platform, ext, name, username, 'tok', ai).lastInsertRowid;
const bodyOf = (end) => seen.filter((r) => r.path.endsWith(end)).map((r) => r.body);

let fbT, igT, fbOther, igOther, ttT;
test('one-time setup: backup first, switch on for Trinity\'s two accounts only', async () => {
  fbT = add('facebook', 'PT', 'Trinity Outfit Ideas');
  igT = add('instagram', 'IT', 'Trinity', 'trinity192styles');
  fbOther = add('facebook', 'PO', 'NC Northpole', null, 1); // was on by mistake: goes off
  igOther = add('instagram', 'IO', 'NC Northpole', 'ncnorthpole');
  ttT = add('tiktok', 'TT', 'trinitee192', 'trinitee192', 1); // TikTok switch untouched
  const buzz = [];
  const r = await aiaccounts.runOnce('test-fix', { notify: { send: async (t, b) => buzz.push(b) } });
  assert.deepStrictEqual(r.on, ['Facebook "Trinity Outfit Ideas"', 'Instagram @trinity192styles']);
  assert.deepStrictEqual(r.missing, []);
  const ai = Object.fromEntries(db.prepare('SELECT id, ai FROM accounts').all().map((a) => [a.id, a.ai]));
  assert.deepStrictEqual([ai[fbT], ai[igT], ai[fbOther], ai[igOther], ai[ttT]], [1, 1, 0, 0, 1]);
  const backups = fs.readdirSync(path.join(process.env.DATA_DIR, 'backups')).filter((f) => f.startsWith('before-ai-label-'));
  assert.strictEqual(backups.length, 1);
  assert.match(buzz[0], /Trinity Outfit Ideas/);
  assert.strictEqual(await aiaccounts.runOnce('test-fix', { notify: { send: async () => {} } }), null, 'only once');
});

test('Accounts page: the switch saves on Facebook and Instagram accounts', async () => {
  const list = await (await fetch(`${base}/api/accounts`)).json();
  assert.strictEqual(list.find((a) => a.id === igT).ai, true);
  const r = await fetch(`${base}/api/accounts/${igOther}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ai: true }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT ai FROM accounts WHERE id=?').get(igOther).ai, 1);
  db.prepare('UPDATE accounts SET ai=0 WHERE id=?').run(igOther);
});

test('Facebook Reel: is_ai_generated goes in the finish step only', async () => {
  seen.length = 0;
  await meta.publishFacebook({ external_id: 'PT', access_token: 't', ai: true }, { caption: 'Knit set', media_file: 'tall.mp4', media_type: 'video' });
  const [start, finish] = bodyOf('/PT/video_reels');
  assert.doesNotMatch(start, /is_ai_generated/);
  assert.match(finish, /upload_phase=finish/);
  assert.match(finish, /is_ai_generated=true/);
  seen.length = 0;
  await meta.publishFacebook({ external_id: 'PO', access_token: 't', ai: false }, { caption: 'Lights', media_file: 'tall.mp4', media_type: 'video' });
  assert.ok(bodyOf('/PO/video_reels').every((b) => !/is_ai_generated/.test(b)), 'switch off: no label');
});

test('Instagram: is_ai_generated goes on the container, before media_publish', async () => {
  seen.length = 0;
  await meta.publishInstagram({ external_id: 'IT', access_token: 't', ai: true }, { caption: 'x', media_file: 'tall.mp4', media_type: 'video' }, { pollMs: 1 });
  const order = seen.map((r) => r.path.replace(/^\/v[\d.]+\//, ''));
  const made = order.indexOf('IT/media');
  assert.ok(made >= 0 && made < order.indexOf('IT/media_publish'));
  assert.match(bodyOf('/IT/media')[0], /is_ai_generated=true/);
  assert.doesNotMatch(bodyOf('/IT/media_publish')[0], /is_ai_generated/);
  seen.length = 0;
  await meta.publishInstagram({ external_id: 'IT', access_token: 't', ai: true }, { caption: 'x', media_file: 'pic.jpg', media_type: 'image' }, { pollMs: 1 });
  assert.match(bodyOf('/IT/media')[0], /is_ai_generated=true/);
});

test('Facebook photo or wide video with the switch on: stops before sending anything', async () => {
  for (const post of [{ media_file: 'pic.jpg', media_type: 'image' }, { media_file: 'wide.mp4', media_type: 'video' }, {}]) {
    seen.length = 0;
    await assert.rejects(meta.publishFacebook({ external_id: 'PT', access_token: 't', ai: true }, { caption: 'x', ...post }),
      (e) => /Made with AI label/.test(e.message) && e.safeToRetry === false);
    assert.strictEqual(seen.length, 0, 'nothing sent to Facebook');
  }
});

test('Meta refuses the label: post stops with the error, is never sent without it', async () => {
  const at = new Date(Date.now() - 60e3).toISOString();
  const p = db.prepare("INSERT INTO posts (caption, media_file, media_type, scheduled_at) VALUES ('Trinity look', 'tall.mp4', 'video', ?)").run(at).lastInsertRowid;
  const tIg = db.prepare("INSERT INTO post_targets (post_id, account_id, status) VALUES (?,?,'scheduled')").run(p, igT).lastInsertRowid;
  const tFb = db.prepare("INSERT INTO post_targets (post_id, account_id, status) VALUES (?,?,'scheduled')").run(p, fbT).lastInsertRowid;
  refuse = { path: '/media', body: /is_ai_generated/, error: { message: '(#100) Param is_ai_generated is not supported', code: 100 } };
  seen.length = 0;
  await scheduler.publishDue(new Date());
  const ig = db.prepare('SELECT status, error FROM post_targets WHERE id=?').get(tIg);
  assert.strictEqual(ig.status, 'failed');
  assert.match(ig.error, /Meta did not accept the Made with AI label/);
  assert.match(ig.error, /is_ai_generated is not supported/);
  assert.ok(bodyOf('/IT/media').every((b) => /is_ai_generated=true/.test(b)), 'every try carried the label');
  assert.strictEqual(bodyOf('/IT/media_publish').length, 0, 'never published');
  assert.strictEqual(db.prepare('SELECT status FROM post_targets WHERE id=?').get(tFb).status, 'published', 'Facebook reel still went out with its label');
  refuse = { path: '/video_reels', body: /upload_phase=finish/, error: { message: 'Invalid parameter', code: 100 } };
  const p2 = db.prepare("INSERT INTO posts (caption, media_file, media_type, scheduled_at) VALUES ('Trinity 2', 'tall.mp4', 'video', ?)").run(at).lastInsertRowid;
  const t2 = db.prepare("INSERT INTO post_targets (post_id, account_id, status) VALUES (?,?,'scheduled')").run(p2, fbT).lastInsertRowid;
  await scheduler.publishDue(new Date());
  const fb2 = db.prepare('SELECT status, error, retry_at FROM post_targets WHERE id=?').get(t2);
  assert.strictEqual(fb2.status, 'failed');
  assert.strictEqual(fb2.retry_at, null, 'not tried again');
  assert.match(fb2.error, /stopped this post instead of posting it without the Made with AI label/);
  refuse = null;
});

test('Calendar shows on each post whether the AI label will be sent', async () => {
  const at = new Date(Date.now() + 864e5).toISOString();
  const mk = (file, type, acct) => {
    const id = db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at) VALUES (?,?,?,?)').run('c', file, type, at).lastInsertRowid;
    db.prepare("INSERT INTO post_targets (post_id, account_id, status) VALUES (?,?,'scheduled')").run(id, acct);
    return id;
  };
  const reel = mk('tall.mp4', 'video', fbT), photo = mk('pic.jpg', 'image', fbT), igp = mk('pic.jpg', 'image', igT), other = mk('tall.mp4', 'video', fbOther);
  const one = async (id) => (await (await fetch(`${base}/api/posts/${id}`)).json()).targets[0].ai_label;
  assert.strictEqual((await one(reel)).state, 'on');
  assert.strictEqual((await one(photo)).state, 'stop');
  assert.strictEqual((await one(igp)).state, 'on');
  assert.strictEqual((await one(other)).state, 'off');
  const list = await (await fetch(`${base}/api/posts?from=${new Date().toISOString()}&to=${new Date(Date.now() + 2 * 864e5).toISOString()}`)).json();
  assert.strictEqual(list.find((p) => p.id === photo).targets[0].ai_label.state, 'stop');
  const warn = await scheduler.headsUp(new Date(Date.now() + 864e5 - 3600e3));
  assert.ok(warn.some((w) => /Made with AI label/.test(w)), 'phone heads-up for the post that will stop');
});

test('Reel: label is also set on the live Page post (v27 edit), other Pages never', async () => {
  seen.length = 0;
  await meta.publishFacebook({ external_id: 'PT', access_token: 'tok', ai: 1 }, { caption: 'Trinity', media_file: 'tall.mp4', media_type: 'video' });
  const edit = seen.find((r) => r.method === 'POST' && r.path === '/v27.0/P1_9');
  assert.ok(edit, 'edits the Page post');
  assert.match(edit.body, /is_ai_generated=true/);
  seen.length = 0;
  await meta.publishFacebook({ external_id: 'PO', access_token: 'tok', ai: 0 }, { caption: 'Other', media_file: 'tall.mp4', media_type: 'video' });
  assert.ok(!seen.some((r) => /is_ai_generated/.test(r.body)), 'no label for other Pages');
});

test('Reel is live but the extra label step is refused: still counts as posted', async () => {
  refuse = { path: '/P1_9', error: { message: 'Unsupported post request', code: 100 } };
  const r = await meta.publishFacebook({ external_id: 'PT', access_token: 'tok', ai: 1 }, { caption: 'Trinity', media_file: 'tall.mp4', media_type: 'video' });
  assert.strictEqual(r.id, 'P1_9');
  refuse = null;
});

test('One time: labels Trinity posts already up on Facebook, only once', async () => {
  const at = new Date(Date.now() - 864e5).toISOString();
  const live = (ext, acct) => {
    const p = db.prepare("INSERT INTO posts (caption, media_file, media_type, scheduled_at) VALUES ('Funnel neck + wide leg = done', 'tall.mp4', 'video', ?)").run(at).lastInsertRowid;
    db.prepare("INSERT INTO post_targets (post_id, account_id, status, external_post_id, published_at) VALUES (?,?,'published',?,?)").run(p, acct, ext, at);
  };
  db.prepare("UPDATE post_targets SET status='failed' WHERE status='published'").run(); // earlier tests' posts out of the way
  live('PT_old1', fbT);
  live('777', fbT); // a reel saved by its video id
  live('PO_x', fbOther); // switch off: untouched
  live('IG1', igT); // Instagram: untouched
  seen.length = 0;
  const buzz = [];
  const backfill = require('../src/aibackfill');
  const r = await backfill.runOnce('test-backfill', { gapMs: 0, notify: { send: async (t, b) => buzz.push(b) } });
  assert.strictEqual(r.labeled.length, 2);
  const edits = seen.filter((x) => x.method === 'POST' && /is_ai_generated=true/.test(x.body)).map((x) => x.path);
  assert.deepStrictEqual(edits.sort(), ['/v27.0/PT_777', '/v27.0/PT_old1']);
  assert.match(buzz[0], /2 Trinity Facebook posts/);
  assert.strictEqual(await backfill.runOnce('test-backfill', { gapMs: 0, notify: { send: async () => {} } }), null, 'only once');
});
