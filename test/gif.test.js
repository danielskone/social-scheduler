// GIF uploads in New post become an MP4 video, so they move on every platform.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'gif-')), APP_PASSWORD: '' });
const app = require('../src/server');
const db = require('../src/db');
const config = require('../src/config');
const clipper = require('../src/clipper');

let server, base, ig, tt;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  ig = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('instagram','I','Gram','t')").run().lastInsertRowid;
  tt = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('tiktok','T','Tok','t')").run().lastInsertRowid;
});
test.after(() => server.close());

function makeGif(seconds, size = '320x180') {
  const out = path.join(os.tmpdir(), `t-${Date.now()}.gif`);
  execFileSync(clipper.ffmpegPath(), ['-hide_banner', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=${seconds}`, out], { stdio: 'ignore' });
  return fs.readFileSync(out);
}

test('a short GIF becomes an MP4 video of at least 5 seconds, 720 wide, with sound track', async () => {
  const fd = new FormData();
  fd.set('caption', 'Parade!');
  fd.set('accountIds', `${ig},${tt}`);
  fd.set('scheduledAt', new Date(Date.UTC(2030, 0, 1, 9)).toISOString());
  fd.set('look', 'off');
  fd.set('media', new Blob([makeGif(1.5, '321x181')], { type: 'image/gif' }), 'parade.gif');
  const res = await fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  const body = await res.json();
  assert.strictEqual(res.status, 201, JSON.stringify(body));
  assert.strictEqual(body.media_type, 'video');
  assert.match(body.media_file, /\.mp4$/);
  const file = path.join(config.mediaDir, body.media_file);
  const info = await clipper.probe(file);
  assert.ok(info.duration >= 4.9, `duration ${info.duration}`);
  assert.strictEqual(info.width, 720);
  assert.strictEqual(info.height % 2, 0);
  assert.ok(info.hasAudio);
  assert.deepStrictEqual(fs.readdirSync(config.mediaDir).filter((f) => f.endsWith('.gif')), []);
});

test('a long GIF keeps its length', async () => {
  const fd = new FormData();
  fd.set('accountIds', String(ig));
  fd.set('scheduledAt', new Date(Date.UTC(2030, 0, 2, 9)).toISOString());
  fd.set('media', new Blob([makeGif(7, '800x800')], { type: 'image/gif' }), 'long.gif');
  const body = await (await fetch(`${base}/api/posts`, { method: 'POST', body: fd })).json();
  const info = await clipper.probe(path.join(config.mediaDir, body.media_file));
  assert.ok(info.duration > 6.5 && info.duration < 7.6, `duration ${info.duration}`);
  assert.strictEqual(info.width, 800);
});

test('a broken GIF gets a plain message', async () => {
  const fd = new FormData();
  fd.set('accountIds', String(ig));
  fd.set('scheduledAt', new Date(Date.UTC(2030, 0, 3, 9)).toISOString());
  fd.set('media', new Blob([Buffer.from('not a gif')], { type: 'image/gif' }), 'bad.gif');
  const res = await fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /GIF/);
});
