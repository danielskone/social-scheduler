// New post with several times: one post per time, sharing one file; moving and deleting them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'multitime-')), APP_PASSWORD: '' });
const app = require('../src/server');
const db = require('../src/db');
const config = require('../src/config');

let server, base, fb;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  fb = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('facebook','P','Page','t')").run().lastInsertRowid;
});
test.after(() => server.close());

const day = (d, h) => new Date(Date.UTC(2030, 0, d, h)).toISOString();

test('several times make one post each, sharing the photo', async () => {
  const fd = new FormData();
  fd.set('caption', 'Hello');
  fd.set('accountIds', String(fb));
  fd.set('scheduledAt', day(1, 9));
  fd.set('scheduledAts', JSON.stringify([day(1, 17), day(1, 9), day(1, 13), day(2, 9), day(1, 9)]));
  fd.set('media', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'a.jpg');
  const res = await fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  const body = await res.json();
  assert.strictEqual(res.status, 201, JSON.stringify(body));
  assert.strictEqual(body.created, 4); // the repeated 9 AM counts once
  const rows = db.prepare('SELECT * FROM posts ORDER BY scheduled_at').all();
  assert.deepStrictEqual(rows.map((r) => r.scheduled_at), [day(1, 9), day(1, 13), day(1, 17), day(2, 9)]);
  assert.strictEqual(new Set(rows.map((r) => r.media_file)).size, 1);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM post_targets').get().n, 4);

  // Year view gets just the times.
  const times = await (await fetch(`${base}/api/posts/times?from=${day(1, 0)}&to=${day(3, 0)}`)).json();
  assert.strictEqual(times.length, 4);

  // Dragging one to a new time.
  const r = await fetch(`${base}/api/posts/${rows[1].id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduledAt: day(3, 15) }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT scheduled_at FROM posts WHERE id=?').get(rows[1].id).scheduled_at, day(3, 15));

  // Deleting one keeps the shared file for the others; deleting the last removes it.
  const file = path.join(config.mediaDir, rows[0].media_file);
  for (const [i, row] of rows.entries()) {
    await fetch(`${base}/api/posts/${row.id}`, { method: 'DELETE' });
    assert.strictEqual(fs.existsSync(file), i < rows.length - 1);
  }
});

test('more than 100 times is refused', async () => {
  const fd = new FormData();
  fd.set('caption', 'Hi');
  fd.set('accountIds', String(fb));
  fd.set('scheduledAt', day(5, 9));
  fd.set('scheduledAts', JSON.stringify([...Array(101)].map((_, i) => new Date(Date.UTC(2030, 1, 1, 0, i * 10)).toISOString())));
  const res = await fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  assert.strictEqual(res.status, 400);
});

test('calendar page has the Day and Year views and the extra times', async () => {
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /data-mode="day"/);
  assert.match(page, /data-mode="year"/);
  assert.match(page, /id="add-time"/);
  assert.match(page, /id="repeat"/);
});
