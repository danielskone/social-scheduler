// Viral Clips: editing captions line by line, the caption look, and the post text.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capedit-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
process.env.CLIPS_HW = '0';
const clipper = require('../src/clipper');
const db = require('../src/db');
let server, root;
test.before(async () => {
  server = require('../src/server').listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); server.closeAllConnections(); });

const seg = (start, end, text) => ({ start, end, text, words: text.split(' ').map((w, i, a) => ({ text: w, start: start + ((end - start) * i) / a.length, end: start + ((end - start) * (i + 1)) / a.length })) });
const events = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));

test('typed caption lines keep their own times', () => {
  const lines = [{ start: 0.5, end: 2, text: 'Welcome to Fuquay' }, { start: 3, end: 4, text: 'Merry Christmas' }];
  const ev = events(clipper.buildAss([], 'clean', 6, 'tall', { lines }));
  assert.strictEqual(ev.length, 5); // one per word
  assert.match(ev[0], /Dialogue: 0,0:00:00\.50,/);
  assert.match(ev[2], /,0:00:02\.00,Cap/); // the line ends when it was set to
  assert.match(ev[3], /Dialogue: 0,0:00:03\.00,.*Merry Christmas$/);
});

test('caption look: size, place and color', () => {
  const words = [{ text: 'Hi', start: 0, end: 1 }, { text: 'there', start: 1, end: 2 }];
  const style = (ass) => ass.split('\n').find((l) => l.startsWith('Style:')).split(',');
  const usual = clipper.buildAss(words, 'bold', 3);
  assert.deepStrictEqual([style(usual)[2], style(usual)[18], style(usual)[21]], ['92', '2', '560']);
  const big = clipper.buildAss(words, 'bold', 3, 'tall', { size: 'large', place: 'top', color: 'green' });
  assert.deepStrictEqual([style(big)[2], style(big)[18]], ['115', '8']);
  assert.match(events(big)[0], /\\c&H00FF66&/);
  assert.match(events(usual)[0], /\\c&H00E6FF&/, 'yellow as always');
  const clean = clipper.buildAss(words, 'clean', 3, 'tall', { color: 'pink', place: 'middle' });
  assert.strictEqual(style(clean)[3], '&H00A34FFF&', 'clean: all the words in the color');
  assert.strictEqual(style(clean)[18], '5');
  assert.deepStrictEqual(clipper.cleanCapStyle({ size: 'huge', place: 'left', color: 'plaid' }), { size: 'medium', place: 'auto', color: 'auto' });
});

test('typed lines are cleaned: in order, inside the clip, no overlaps, no empty lines, no caption code', () => {
  const out = clipper.cleanLines([
    { start: 5, end: 9, text: 'second' }, { start: 1, end: 6, text: ' first  line ' }, { start: 2, end: 3, text: '   ' }, { start: 8, end: 30, text: '{\\pos(1,1)}third' },
  ], 10);
  assert.deepStrictEqual(out, [{ start: 1, end: 5, text: 'first line' }, { start: 5, end: 8, text: 'second' }, { start: 8, end: 10, text: 'pos(1,1)third' }]);
});

async function makeJob() {
  const src = path.join(dir, `in-${Date.now()}.mp4`);
  execFileSync(clipper.ffmpegPath(), ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=30', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '12', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src]);
  const transcript = { segments: [seg(1, 4, 'hello from candy cane lane.'), seg(5, 9, 'the parade starts at four tonight.')], loudness: [] };
  const job = db.prepare(`INSERT INTO clip_jobs (name, source_file, duration, width, height, status, transcript) VALUES ('t', ?, 12, 320, 568, 'ready', ?)`).run(src, JSON.stringify(transcript)).lastInsertRowid;
  fs.mkdirSync(path.join(dir, 'clips', String(job)), { recursive: true });
  const add = (n) => db.prepare(`INSERT INTO clips (job_id, n, start, end, title, text, framing, captions, status) VALUES (?, ?, 0.5, 10, 'Hello', 'hello from candy cane lane. the parade starts at four tonight.', 'center', 'bold', 'ready')`).run(job, n).lastInsertRowid;
  return { job, a: add(1), b: add(2) };
}
const patch = (id, body) => fetch(`${root}/api/clips/clip/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const row = (id) => db.prepare('SELECT * FROM clips WHERE id=?').get(id);
async function waitReady(id) {
  for (let i = 0; i < 120; i++) { const r = row(id); if (r.status === 'ready' || r.status === 'failed') return r; await new Promise((x) => setTimeout(x, 500)); }
  return row(id);
}

test('the editor gets the lines, saves changed ones, and the clip is made with them', { timeout: 120000 }, async () => {
  const { a } = await makeJob();
  const got = await (await fetch(`${root}/api/clips/clip/${a}/lines`)).json();
  assert.strictEqual(got.edited, false);
  assert.ok(got.lines.length >= 3);
  assert.strictEqual(got.lines[0].start, 0.5, 'times start at 0 for the clip');
  assert.match(got.lines.map((l) => l.text).join(' '), /hello from candy cane lane\. the parade starts at four tonight\./);
  const lines = got.lines.map((l, i) => (i === 0 ? { ...l, text: 'Hello from' } : l));
  lines.push({ start: 9, end: 9.5, text: 'See you there!' });
  const out = await patch(a, { lines, capStyle: { size: 'large', place: 'top', color: 'pink' } });
  assert.strictEqual(out.remade, true);
  assert.strictEqual(out.lines_edited, true);
  assert.deepStrictEqual(out.cap_style, { size: 'large', place: 'top', color: 'pink' });
  assert.match(out.text, /^Hello from .*See you there!$/);
  assert.strictEqual(out.caption, 'Hello from candy cane lane.', 'the post text stays the sentence, not the lines run together');
  const again = await (await fetch(`${root}/api/clips/clip/${a}/lines`)).json();
  assert.strictEqual(again.edited, true);
  assert.strictEqual(again.lines.at(-1).text, 'See you there!');
  const done = await waitReady(a);
  assert.strictEqual(done.status, 'ready', done.error);
  assert.ok(fs.existsSync(path.join(dir, 'clips', String(done.job_id), done.file)));
});

test('a new post text or name alone is saved with no remake; the post text is used when scheduling', async () => {
  const { a } = await makeJob();
  const out = await patch(a, { postCaption: 'Come see the lights! Free and open to all.', title: 'Lights' });
  assert.strictEqual(out.remade, false);
  assert.strictEqual(row(a).status, 'ready');
  assert.strictEqual(out.caption, 'Come see the lights! Free and open to all.');
  assert.strictEqual(out.title, 'Lights');
  const cleared = await patch(a, { postCaption: '' });
  assert.strictEqual(cleared.caption, '', 'an emptied post text box means no post text');
});

test('Post text and name for all: one text and name on every clip, or taken off every clip, and unsent posts follow', async () => {
  const { job, a, b } = await makeJob();
  const acct = db.prepare(`INSERT INTO accounts (platform, external_id, name, access_token) VALUES ('facebook', ?, 'Page', 'x')`).run(`p${Date.now()}`).lastInsertRowid;
  const mkPost = (clip, status) => {
    const id = db.prepare(`INSERT INTO posts (caption, title, scheduled_at, clip_id) VALUES ('old words', 'Old name', '2030-01-01T00:00:00.000Z', ?)`).run(clip).lastInsertRowid;
    db.prepare('INSERT INTO post_targets (post_id, account_id, status) VALUES (?, ?, ?)').run(id, acct, status);
    return id;
  };
  const waiting = mkPost(a, 'scheduled'), gone = mkPost(b, 'published');
  const send = (body) => fetch(`${root}/api/clips/${job}/text-all`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  assert.strictEqual((await (await fetch(`${root}/api/clips/${job}/text-all`)).json()).waitingPosts, 1);
  let r = await send({ postCaption: ' Parade tonight! #fuquay ', title: 'Parade 2026' });
  assert.deepStrictEqual([r.clips, r.posts], [2, 1]);
  for (const c of r.job.clips) assert.deepStrictEqual([c.caption, c.title], ['Parade tonight! #fuquay', 'Parade 2026']);
  const post = (id) => db.prepare('SELECT caption, title FROM posts WHERE id=?').get(id);
  assert.deepStrictEqual({ ...post(waiting) }, { caption: 'Parade tonight! #fuquay', title: 'Parade 2026' });
  assert.deepStrictEqual({ ...post(gone) }, { caption: 'old words', title: 'Old name' }, 'posts already out stay as they are');
  r = await send({ postCaption: '', title: '', posts: false });
  for (const c of r.job.clips) assert.deepStrictEqual([c.caption, c.title], ['', ''], 'removed from every clip, no heard sentence comes back');
  assert.strictEqual(post(waiting).caption, 'Parade tonight! #fuquay', 'posts left alone when not ticked');
  assert.strictEqual(row(a).status, 'ready', 'no remake needed');
  assert.strictEqual((await send({})).error, 'Nothing to change.');
  assert.ok(fs.readFileSync(path.join(__dirname, '../public/clips.js'), 'utf8').includes('Post text and name for all'));
});

test('new start or end times bring back the heard captions; "use on every clip" sets the look on all', async () => {
  const { a, b } = await makeJob();
  await patch(a, { lines: [{ start: 1, end: 2, text: 'typed' }] });
  assert.ok(row(a).cap_lines);
  await patch(a, { start: 1, lines: [{ start: 1, end: 2, text: 'ignored' }] });
  assert.strictEqual(row(a).cap_lines, null);
  await patch(a, { capStyle: { color: 'blue' }, capStyleAll: true });
  assert.strictEqual(JSON.parse(row(b).cap_style).color, 'blue');
  assert.notStrictEqual(row(b).status, 'failed');
  const back = await patch(a, { lines: [{ start: 1, end: 2, text: 'typed' }] });
  assert.strictEqual(back.lines_edited, true);
  assert.strictEqual((await patch(a, { lines: null })).lines_edited, false, 'go back to what was heard');
});

test('Fix words also fixes typed lines and the post text', async () => {
  const { job, a } = await makeJob();
  await patch(a, { lines: [{ start: 1, end: 3, text: 'candy cane lane is open' }], postCaption: 'Visit candy cane lane tonight' });
  const r = await (await fetch(`${root}/api/clips/${job}/fix-words`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wrong: 'candy cane lane', right: 'Candy Cane Lane', remember: false }) })).json();
  assert.ok(r.clips >= 1);
  assert.strictEqual(JSON.parse(row(a).cap_lines)[0].text, 'Candy Cane Lane is open');
  assert.strictEqual(row(a).post_caption, 'Visit Candy Cane Lane tonight');
});

test('the editor has the line list, the caption look and the post text', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'clips.js'), 'utf8');
  assert.ok(!/name="(start|end)" step="0\.1"/.test(js), 'times like 9.71 must not block Save');
  for (const bit of ['id="ce-lines"', 'Add a line here', 'name="capSize"', 'name="capPlace"', 'data-color=', 'name="capAll"', 'name="postCaption"', 'Go back to what was heard']) assert.ok(js.includes(bit), bit);
});

test('Pick a part: the whole video streams for the scrub bar, and your own part becomes a clip shown first', { timeout: 120000 }, async () => {
  const { job } = await makeJob();
  // Videos the app takes in are saved as source.mp4 (or .mov...) in the video's own folder.
  const real = path.join(dir, 'clips', String(job), 'source.mp4');
  fs.copyFileSync(db.prepare('SELECT source_file FROM clip_jobs WHERE id=?').get(job).source_file, real);
  db.prepare('UPDATE clip_jobs SET source_file=? WHERE id=?').run(real, job);
  const jj = await (await fetch(`${root}/api/clips/${job}`)).json();
  assert.strictEqual(jj.source_url, `/clipfile/${job}/source.mp4`);
  const part = await fetch(root + jj.source_url, { headers: { Range: 'bytes=0-99' } });
  assert.strictEqual(part.status, 206, 'streams in pieces, so a 2 hour video never loads all at once');
  assert.strictEqual((await fetch(`${root}/clipfile/${job}/source.mov`)).status, 404);
  assert.strictEqual((await fetch(`${root}/clipfile/${job}/..%2Fscheduler.db`)).status, 404);

  const bad = await fetch(`${root}/api/clips/${job}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start: 5, end: 6 }) });
  assert.strictEqual(bad.status, 400);
  const made = await fetch(`${root}/api/clips/${job}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start: 4.5, end: 9.5 }) });
  assert.strictEqual(made.status, 201);
  const c = await made.json();
  assert.strictEqual(c.mine, true);
  assert.deepStrictEqual([c.start, c.end, c.n], [4.5, 9.5, 3]);
  assert.match(c.text, /parade starts at four tonight/);
  assert.strictEqual(c.title, 'The parade starts at four tonight.');
  const list = await (await fetch(`${root}/api/clips/${job}`)).json();
  assert.strictEqual(list.clips[0].id, c.id, 'your own clip shows first');
  const done = await waitReady(c.id);
  assert.strictEqual(done.status, 'ready', done.error);
});
