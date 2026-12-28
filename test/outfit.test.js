// Outfit video maker: photos and clips in, one tall labeled video out (real ffmpeg).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

let server, base, ff;
test.before(() => {
  Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'outfit-')), APP_PASSWORD: '' });
  ff = require('ffmpeg-static');
  server = require('../src/server').listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('the words file has the hook, each outfit label at its own time, and the AI tag', () => {
  const { buildAss } = require('../src/outfit');
  const ass = buildAss({ top: 'cozy {set}', items: [{ from: 0, to: 2, label: 'Light Denim + Navy\nClassic' }, { from: 2, to: 4, label: '' }], total: 4, aiTag: true });
  assert.match(ass, /0:00:00\.00,0:00:04\.00,Top,,0,0,0,,cozy set/);
  assert.match(ass, /0:00:00\.00,0:00:02\.00,Label,,0,0,0,,Light Denim \+ Navy\\NClassic/);
  assert.match(ass, /Tag,,0,0,0,,AI-generated/);
  assert.doesNotMatch(buildAss({ top: '', items: [], total: 1, aiTag: false }), /Dialogue/);
});

test('POST /api/outfit-video makes a 1080x1920 video from a photo and a clip', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-in-'));
  const png = path.join(dir, 'a.png'), mp4 = path.join(dir, 'b.mp4');
  execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=pink:s=600x800', '-frames:v', '1', png]);
  execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=1.5', '-pix_fmt', 'yuv420p', mp4]);
  const fd = new FormData();
  fd.append('files', new Blob([fs.readFileSync(png)], { type: 'image/png' }), 'a.png');
  fd.append('files', new Blob([fs.readFileSync(mp4)], { type: 'video/mp4' }), 'b.mp4');
  fd.set('labels', JSON.stringify(['Pink set', 'Second']));
  fd.set('top', 'finally found the coziest fall set');
  fd.set('photoSec', '2');
  const r = await fetch(`${base}/api/outfit-video`, { method: 'POST', body: fd });
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.equal(out.seconds, 3.5);
  const v = await fetch(`${base}${out.url}`);
  assert.equal(v.status, 200);
  const file = path.join(dir, 'out.mp4');
  fs.writeFileSync(file, Buffer.from(await v.arrayBuffer()));
  const info = (() => { try { execFileSync(ff, ['-hide_banner', '-i', file]); } catch (e) { return String(e.stderr); } return ''; })();
  assert.match(info, /1080x1920/);
  assert.match(info, /Audio: aac/);
});

test('no files is refused with a plain message', async () => {
  const r = await fetch(`${base}/api/outfit-video`, { method: 'POST', body: new FormData() });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Pick at least one/);
});

test('presets: the two ready-made ones are there, your own can be saved, replaced and removed', async () => {
  const list = await (await fetch(`${base}/api/outfit-presets`)).json();
  assert.deepEqual(list.map((p) => p.name), ['Color Combo Couple', 'Trinity Outfit Try-On']);
  const couple = list[0];
  assert.equal(couple.top, 'Which color combo is your favorite?');
  assert.equal(couple.labels.length, 5);
  assert.equal(couple.prompts.length, 5);
  assert.match(couple.prompts[1].text, /burgundy and blush pink/);
  assert.equal(list[1].prompts.length, 5);

  const post = (b) => fetch(`${base}/api/outfit-presets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post({ name: 'color combo couple' })).status, 400); // ready-made names are taken
  assert.equal((await post({ name: '  ' })).status, 400);
  let r = await post({ name: 'Denim week', top: 'Pick one', photoSec: 3, aiTag: true, labels: ['A', 'B'], prompts: couple.prompts });
  assert.equal(r.status, 200);
  r = await post({ name: 'Denim week', top: 'Pick one!', photoSec: 99, labels: ['A'] });
  const saved = (await r.json()).presets.filter((p) => !p.builtIn);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].top, 'Pick one!');
  assert.equal(saved[0].photoSec, 6);
  assert.equal((await fetch(`${base}/api/outfit-presets/Color%20Combo%20Couple`, { method: 'DELETE' })).status, 404);
  assert.equal((await fetch(`${base}/api/outfit-presets/Denim%20week`, { method: 'DELETE' })).status, 200);
  assert.equal((await (await fetch(`${base}/api/outfit-presets`)).json()).length, 2);
});

test('words go above the head by default; "middle" keeps the first layout', () => {
  const { buildAss } = require('../src/outfit');
  const style = (ass, name) => ass.split('\n').find((l) => l.startsWith(`Style: ${name},`)).split(',');
  const edges = buildAss({ top: 'x', items: [], total: 1, aiTag: true });
  assert.equal(style(edges, 'Label')[18], '8'); // top-center
  assert.ok(Number(style(edges, 'Label')[21]) < 400);
  assert.equal(style(edges, 'Tag')[18], '9'); // top right, out of the top line's way
  const middle = buildAss({ top: 'x', items: [], total: 1, aiTag: true, place: 'middle' });
  assert.equal(style(middle, 'Label')[18], '5');
});
