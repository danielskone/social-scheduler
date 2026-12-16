// Fill my month, Fit each app, and the big views counter.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'fill-')), APP_PASSWORD: '' });
const app = require('../src/server');
const db = require('../src/db');
const config = require('../src/config');
const fit = require('../src/fit');
const look = require('../src/look');

let server, base, fb, ig, tt;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const add = (pl, id) => db.prepare('INSERT INTO accounts (platform, external_id, name, access_token) VALUES (?,?,?,?)').run(pl, id, `${pl} acct`, 't').lastInsertRowid;
  fb = add('facebook', 'P'); ig = add('instagram', 'I'); tt = add('tiktok', 'T');
});
test.after(() => server.close());

const ffmpeg = (args) => execFileSync(require('../src/clipper').ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const make = (name, args) => { const f = path.join(config.mediaDir, name); ffmpeg([...args, f]); return name; };

test('the right shape for each app', () => {
  assert.deepStrictEqual(fit.shapeFor('instagram', 'image', 1080, 1920, false), { width: 1536, height: 1920, name: '4x5' });
  assert.strictEqual(fit.shapeFor('instagram', 'image', 1080, 1350, false), null); // already 4:5
  assert.strictEqual(fit.shapeFor('instagram', 'image', 3000, 1000, false).name, '191x100');
  assert.strictEqual(fit.shapeFor('instagram', 'image', 1000, 1000, false, { png: true }).name, 'jpg');
  assert.strictEqual(fit.shapeFor('facebook', 'image', 1080, 1920, true), null);
  assert.strictEqual(fit.shapeFor('tiktok', 'video', 1920, 1080, true).name, '9x16');
  assert.strictEqual(fit.shapeFor('tiktok', 'video', 1920, 1080, false), null); // older posts: as they were
  assert.strictEqual(fit.shapeFor('tiktok', 'video', 1080, 1920, true), null);
  assert.strictEqual(fit.shapeFor('youtube', 'video', 1920, 1080, true), null);
});

test('a tall photo is fitted for Instagram, not cut', async () => {
  const file = make('tall.jpg', ['-f', 'lavfi', '-i', 'color=red:s=540x960', '-frames:v', '1']);
  const out = await fit.fileFor('instagram', { media_file: file, media_type: 'image', fit: 1 });
  assert.strictEqual(out, 'tall.fit-4x5.jpg');
  const info = await look.probe(path.join(config.mediaDir, out));
  assert.deepStrictEqual([info.width, info.height], [768, 960]);
  assert.strictEqual(await fit.fileFor('facebook', { media_file: file, media_type: 'image', fit: 1 }), file);
});

test('a wide video becomes tall for TikTok, keeps its sound', async () => {
  const file = make('wide.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-shortest', '-c:v', 'libx264', '-c:a', 'aac']);
  const out = await fit.fileFor('tiktok', { media_file: file, media_type: 'video', fit: 1 });
  assert.strictEqual(out, 'wide.fit-9x16.mp4');
  const info = await look.probe(path.join(config.mediaDir, out));
  assert.deepStrictEqual([info.width, info.height], [1080, 1920]);
  assert.ok(info.audio);
  assert.strictEqual(await fit.fileFor('youtube', { media_file: file, media_type: 'video', fit: 1 }), file);
  assert.strictEqual(await fit.fileFor('tiktok', { media_file: file, media_type: 'video', fit: null }), file);
});

test('Fill my month: files and words take turns; photos skip TikTok', async () => {
  const up = async (name, type, buf) => {
    const fd = new FormData();
    fd.set('media', new Blob([buf], { type }), name);
    const r = await fetch(`${base}/api/plan/upload`, { method: 'POST', body: fd });
    assert.strictEqual(r.status, 201);
    return r.json();
  };
  const photo = await up('a.jpg', 'image/jpeg', fs.readFileSync(path.join(config.mediaDir, 'tall.jpg')));
  const video = await up('b.mp4', 'video/mp4', fs.readFileSync(path.join(config.mediaDir, 'wide.mp4')));
  assert.strictEqual(photo.type, 'image'); assert.strictEqual(video.type, 'video');

  const best = await (await fetch(`${base}/api/plan/best-times?perDay=3`)).json();
  assert.strictEqual(best.hours.length, 3);
  assert.strictEqual(best.fromData, 0);

  const times = [1, 2, 3, 4].map((d) => new Date(Date.UTC(2031, 0, d, 15)).toISOString());
  const res = await fetch(`${base}/api/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    accountIds: [fb, ig, tt], files: [photo, video, { file: '../etc/passwd', type: 'image' }], captions: ['One', 'Two', 'Three'], times,
  }) });
  const body = await res.json();
  assert.strictEqual(res.status, 201, JSON.stringify(body));
  assert.strictEqual(body.created, 4);
  assert.ok(body.photoSkips);
  const rows = db.prepare(`SELECT p.*, GROUP_CONCAT(a.platform) AS pls FROM posts p JOIN post_targets t ON t.post_id=p.id JOIN accounts a ON a.id=t.account_id
    WHERE p.scheduled_at >= '2031' GROUP BY p.id ORDER BY p.scheduled_at`).all();
  assert.deepStrictEqual(rows.map((r) => r.caption), ['One', 'Two', 'Three', 'One']);
  assert.deepStrictEqual(rows.map((r) => r.media_type), ['image', 'video', 'image', 'video']);
  assert.ok(!rows[0].pls.includes('tiktok'));
  assert.ok(rows[1].pls.includes('tiktok'));
  assert.ok(rows.every((r) => r.fit === 1));

  const bad = await fetch(`${base}/api/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountIds: [fb], captions: ['x'], times: ['2001-01-01T00:00:00Z'] }) });
  assert.strictEqual(bad.status, 400);
});

test('analytics has the all-time views total', async () => {
  const post = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('old', '2020-01-01T00:00:00Z')").run().lastInsertRowid;
  db.prepare("INSERT INTO post_targets (post_id, account_id, status, published_at, views) VALUES (?,?,'published','2020-01-01T00:00:00Z',1234)").run(post, fb);
  const recent = db.prepare("INSERT INTO posts (caption, scheduled_at) VALUES ('new', ?)").run(new Date().toISOString()).lastInsertRowid;
  db.prepare("INSERT INTO post_targets (post_id, account_id, status, published_at, views) VALUES (?,?,'published',?,66)").run(recent, ig, new Date().toISOString());
  const a = await (await fetch(`${base}/api/analytics?days=30`)).json();
  assert.strictEqual(a.total.views, 1300);
  assert.strictEqual(a.total.viewsBefore, 1234);
  assert.strictEqual(a.total.posts, 2);
  assert.deepStrictEqual(a.total.perPlatform, { facebook: 1, instagram: 1 });
});
