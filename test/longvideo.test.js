// Long videos (two hours or more) in Viral Clips: big uploads, picking up where it left off,
// time left, and clips from the whole video.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'long-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
const clipper = require('../src/clipper');

// A made-up two hour talk: about 1,000 sentences, all scoring about the same.
function twoHourTalk() {
  const words = 'how you never know what the secret is but here is the truth about money and love'.split(' ');
  const segments = [];
  let t = 0, k = 0;
  while (t < 7200) {
    const len = 3 + (k % 9);
    const text = Array.from({ length: Math.round(len * 2.5) }, (_, i) => words[(i * 7 + k) % words.length]).join(' ') + (k % 2 ? '.' : '');
    segments.push({ start: t, end: t + len, text, words: [] });
    t += len + 0.4 + (k % 3) * 0.3;
    k++;
  }
  return segments;
}

test('a two hour video gives clips from start to end, not just the first part', () => {
  const segments = twoHourTalk();
  const started = Date.now();
  const picks = clipper.pickClips({ segments, loudness: [], duration: 7200, length: 'medium', count: 8 });
  assert.strictEqual(picks.length, 8);
  const parts = new Set(picks.map((p) => Math.floor(p.start / 1200))); // six 20 minute parts
  assert.ok(parts.size >= 5, `clips came from only ${parts.size} of 6 parts: ${picks.map((p) => Math.round(p.start)).join(', ')}`);
  const fifty = clipper.pickClips({ segments, loudness: [], duration: 7200, length: 'short', count: 50 });
  assert.strictEqual(fifty.length, 50);
  assert.ok(Date.now() - started < 5000, 'picking is quick');
});

test('a clearly better moment still wins even when it is close to another clip', () => {
  const segments = twoHourTalk().map((s) => ({ ...s, text: s.text.replace(/^how /, 'and ') }));
  const i = segments.findIndex((s) => s.start > 60);
  segments[i - 1].text = segments[i - 1].text.replace(/\.?$/, '.');
  segments[i] = { ...segments[i], text: 'Why does everyone love this? Here is the secret: 5,000 people never miss it!' };
  const picks = clipper.pickClips({ segments, loudness: [], duration: 7200, length: 'short', count: 8 });
  assert.ok(picks.some((p) => p.text.startsWith('Why does everyone')));
});

test('up to 50 clips can be asked for, and the page offers 30, 40 and 50', () => {
  assert.strictEqual(clipper.MAX_CLIPS, 50);
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /<option>20<\/option><option>30<\/option><option>40<\/option><option>50<\/option>/);
});

test('time left is shown in plain words', () => {
  const ago = (s) => Date.now() - s * 1000;
  assert.strictEqual(clipper.timeLeft(10, 100, ago(5)), ''); // too early to tell
  assert.strictEqual(clipper.timeLeft(600, 7200, ago(600)), ' · about 1 hour 50 min left');
  assert.strictEqual(clipper.timeLeft(3600, 7200, ago(1500)), ' · about 25 minutes left');
  assert.strictEqual(clipper.timeLeft(7100, 7200, ago(3600)), ' · about a minute left');
  assert.strictEqual(clipper.timeLeft(1, 2, ago(7200)), ' · about 2 hours left');
});

test('a video bigger than the free space is stopped before it uploads, with a plain answer', () => {
  const GB = 1024 ** 3;
  assert.strictEqual(clipper.roomFor(10 * GB, 50 * GB), null);
  assert.match(clipper.roomFor(10 * GB, 8 * GB), /needs about 5 GB more free space .* 8\.0 GB free/);
  assert.strictEqual(clipper.roomFor(10 * GB, null), null); // can't tell: let it try
});

test('uploads have no 5 minute limit, and a too big upload gets the free space answer', async () => {
  const { longUploads } = require('../src/server');
  const server = longUploads(require('../src/server').listen(0));
  await new Promise((r) => server.once('listening', r));
  try {
    assert.strictEqual(server.requestTimeout, 0);
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/clips`, {
      method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(2 ** 50) }, body: '--x--', duplex: 'half',
    }).catch((e) => e);
    if (res instanceof Error) return; // some fetch versions refuse a wrong length; the check above still ran
    assert.strictEqual(res.status, 507);
    assert.match((await res.json()).error, /more free space/);
  } finally { server.close(); server.closeAllConnections(); }
});

test('listening picks up where it left off after a restart', { timeout: 120000 }, () => {
  const ffmpeg = clipper.ffmpegPath();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-'));
  const video = path.join(work, 'v.mp4');
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:d=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', video]);
  const out = path.join(work, 'speech.json');
  // What a first run saved before the Mac restarted: the first 10 seconds.
  const marker = Array.from({ length: 20 }, () => 9.9);
  const saved = { segments: [{ start: 2, end: 4, text: 'saved words', words: [] }] };
  fs.writeFileSync(`${out}.partial.json`, JSON.stringify({ model: 'base.en', engine: false, offset: 10, segments: saved.segments, loudness: marker }));
  const log = execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'speech-worker.js'), ffmpeg, video, path.join(work, 'no-models'), out, 'fast'], { encoding: 'utf8' });
  assert.match(log, /"resumed":true/);
  const r = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepStrictEqual(r.loudness.slice(0, 20), marker); // kept, not heard again
  assert.ok(r.loudness.length >= 39 && r.loudness.length <= 41, `about 40 half seconds, got ${r.loudness.length}`);
  assert.ok(r.loudness.slice(20).every((x) => x < 9), 'the rest was really heard');
  assert.strictEqual(r.segments[0].text, 'saved words');
  assert.ok(!fs.existsSync(`${out}.partial.json`), 'the saved progress is removed when done');
});

test('saved progress from the other speech model is not used', { timeout: 120000 }, () => {
  const ffmpeg = clipper.ffmpegPath();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-'));
  const video = path.join(work, 'v.mp4');
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:a', 'aac', video]);
  const out = path.join(work, 'speech.json');
  fs.writeFileSync(`${out}.partial.json`, JSON.stringify({ model: 'small.en', engine: false, offset: 4, segments: [], loudness: [9, 9, 9, 9, 9, 9, 9, 9] }));
  const log = execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'speech-worker.js'), ffmpeg, video, path.join(work, 'no-models'), out, 'fast'], { encoding: 'utf8' });
  assert.doesNotMatch(log, /resumed/);
  assert.ok(JSON.parse(fs.readFileSync(out, 'utf8')).loudness.every((x) => x < 9));
});
