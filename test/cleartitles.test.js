// One-time fix: remove titles from posts not sent yet, keep sent posts as they are.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'titles-')), APP_PASSWORD: '' });
const db = require('../src/db');
const clear = require('../src/cleartitles');

test('clears titles of unsent posts once, keeps captions and sent posts', async () => {
  const fb = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('facebook','P','Page','t')").run().lastInsertRowid;
  const yt = db.prepare("INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('youtube','Y','Chan','t')").run().lastInsertRowid;
  const add = (statuses) => {
    const id = db.prepare("INSERT INTO posts (caption, title, scheduled_at) VALUES ('My caption', 'My title', '2026-12-20T15:00:00Z')").run().lastInsertRowid;
    statuses.forEach((s, i) => db.prepare('INSERT INTO post_targets (post_id, account_id, status) VALUES (?,?,?)').run(id, [fb, yt][i], s));
    return id;
  };
  const waiting = add(['scheduled', 'scheduled']);
  const failed = add(['failed']);
  const sent = add(['published']);
  const partly = add(['published', 'failed']);
  const sends = [];
  const notify = { send: async (t, m) => sends.push(m) };
  assert.strictEqual(await clear.runOnce('t1', { notify }), 2);
  const get = (id) => db.prepare('SELECT caption, title FROM posts WHERE id=?').get(id);
  assert.deepStrictEqual(get(waiting), { caption: 'My caption', title: null });
  assert.strictEqual(get(failed).title, null);
  assert.strictEqual(get(sent).title, 'My title');
  assert.strictEqual(get(partly).title, 'My title');
  assert.match(sends[0], /2 posts/);
  // Runs only once: a title added later is kept.
  db.prepare("UPDATE posts SET title='New' WHERE id=?").run(waiting);
  assert.strictEqual(await clear.runOnce('t1', { notify }), null);
  assert.strictEqual(get(waiting).title, 'New');
});
