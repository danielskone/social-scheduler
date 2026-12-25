// Viral Clips: branding (logo, business name, location, phone) on the clips of a video. Each video has its own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
process.env.CLIPS_HW = '0';
const clipper = require('../src/clipper');
const branding = require('../src/branding');
const db = require('../src/db');
let server, root;
test.before(async () => {
  server = require('../src/server').listen(0);
  await new Promise((r) => server.once('listening', r));
  root = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); server.closeAllConnections(); });

const ff = clipper.ffmpegPath();
function makeJob() {
  const src = path.join(dir, `in-${Date.now()}.mp4`);
  // A plain dark grey video, so the logo and the band are easy to find.
  execFileSync(ff, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x568:r=30', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src]);
  const job = db.prepare(`INSERT INTO clip_jobs (name, source_file, duration, width, height, status, transcript) VALUES ('t', ?, 8, 320, 568, 'ready', '{"segments":[]}')`).run(src).lastInsertRowid;
  fs.mkdirSync(path.join(dir, 'clips', String(job)), { recursive: true });
  const id = db.prepare(`INSERT INTO clips (job_id, n, start, end, title, text, framing, captions, status) VALUES (?, 1, 0.5, 6.5, 'Hi', '', 'center', 'none', 'ready')`).run(job).lastInsertRowid;
  return { job, id };
}
const row = (id) => db.prepare('SELECT * FROM clips WHERE id=?').get(id);
async function waitReady(id) {
  for (let i = 0; i < 240; i++) { const r = row(id); if (r.status === 'ready' || r.status === 'failed') return r; await new Promise((x) => setTimeout(x, 500)); }
  return row(id);
}
// The color of one pixel of a clip's picture at 2 seconds.
function pixel(file, x, y) {
  const raw = execFileSync(ff, ['-loglevel', 'error', '-ss', '2', '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...raw.subarray(0, 3)];
}

test('logo place and size, and the band moves out of the logo\'s way', () => {
  const s = { hasLogo: true, logoW: 400, logoH: 200, size: 'medium', corner: 'top-right', textPlace: 'top', name: 'Viral Attraction', location: 'Fuquay-Varina, NC', phone: '919-555-0100' };
  const box = branding.logoBox(s, 'tall');
  assert.deepStrictEqual(box, { w: 216, h: 108, x: 1080 - 216 - 44, y: 110 });
  assert.strictEqual(branding.logoBox({ ...s, corner: 'bottom-left' }, 'tall').y, 1920 - 108 - 330, 'kept above the app buttons');
  const ass = branding.textAss(s, 'tall', 30);
  assert.match(ass, /Viral Attraction\\N.*Fuquay-Varina, NC {2}· {2}919-555-0100/);
  assert.match(ass, /,8,60,60,242,1/, 'top band below the logo (110 + 108 + 24)');
  assert.match(branding.textAss({ ...s, textPlace: 'bottom' }, 'tall', 30), /,2,60,60,330,1/);
  assert.strictEqual(branding.textAss({ ...s, name: '', location: '', phone: '' }, 'tall', 30), null);
  assert.deepStrictEqual(branding.clean({ corner: 'middle', size: 'huge', phone: '919 {\\pos(1,1)} 555\n0100' }, { ...s, onNew: true }).phone, '919 pos(1,1) 555 0100');
});

test('branding saved on a video with a logo goes on its clips, not on other videos, and can be copied', { timeout: 180000 }, async () => {
  const { id, job } = makeJob();
  const other = makeJob();
  const logo = path.join(dir, 'logo-in.png');
  execFileSync(ff, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xFF0000:s=300x150', '-frames:v', '1', logo]);
  const form = new FormData();
  form.append('logo', new Blob([fs.readFileSync(logo)], { type: 'image/png' }), 'logo.png');
  for (const [k, v] of Object.entries({ name: 'Viral Attraction', phone: '919-555-0100', location: 'Fuquay-Varina, NC', corner: 'top-left', size: 'medium', textPlace: 'bottom', onNew: 'true', applyAll: 'true' })) form.append(k, v);
  const saved = await (await fetch(`${root}/api/clips/${job}/branding`, { method: 'POST', body: form })).json();
  assert.strictEqual(saved.set, true);
  assert.deepStrictEqual([saved.logoW, saved.logoH, saved.corner, saved.phone], [300, 150, 'top-left', '919-555-0100']);
  assert.strictEqual(saved.remade, 1, 'only this video\'s clip');
  assert.strictEqual(row(other.id).brand, 0, 'the other video has its own branding (none yet)');
  assert.strictEqual((await (await fetch(`${root}/api/clips/${other.job}/branding`)).json()).set, false);
  assert.deepStrictEqual(saved.job.brand, { set: true, name: 'Viral Attraction' });
  assert.strictEqual((await fetch(root + saved.logo_url)).status, 200);
  assert.strictEqual(row(id).brand, 1);
  const done = await waitReady(id);
  assert.strictEqual(done.status, 'ready', done.error);
  const file = path.join(dir, 'clips', String(done.job_id), done.file);
  const box = branding.logoBox(branding.read(job), 'tall');
  const [r, g, b] = pixel(file, box.x + 20, box.y + 20);
  assert.ok(r > 200 && g < 60 && b < 60, `logo is red at its corner, got ${r},${g},${b}`);
  const [r2] = pixel(file, 1080 - 30, 30);
  assert.ok(r2 < 80, 'the other corner is the plain video');

  // Taken off one clip in Edit clip: made again without it.
  const off = await (await fetch(`${root}/api/clips/clip/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: false }) })).json();
  assert.strictEqual(off.remade, true);
  assert.strictEqual(off.brand, false);
  const plain = await waitReady(id);
  const [r3] = pixel(path.join(dir, 'clips', String(plain.job_id), plain.file), box.x + 20, box.y + 20);
  assert.ok(r3 < 80, 'no logo after taking it off');

  // New clips get it by themselves.
  const made = await (await fetch(`${root}/api/clips/${done.job_id}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start: 1, end: 5 }) })).json();
  assert.strictEqual(made.brand, true);

  // Copy it to the other video: same words and logo, its clips not changed until asked.
  const copied = await (await fetch(`${root}/api/clips/${other.job}/branding/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: job }) })).json();
  assert.deepStrictEqual([copied.set, copied.hasLogo, copied.phone, copied.corner], [true, true, '919-555-0100', 'top-left']);
  assert.strictEqual(row(other.id).brand, 0);
  assert.ok(fs.readFileSync(path.join(__dirname, '../public/clips.js'), 'utf8').includes('data-job-brand'));
});
