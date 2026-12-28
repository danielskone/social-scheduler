// ViralKing AI link: signs in with the owner's own ViralKing login (a fake ViralKing here),
// lists the avatars and videos, and passes previews and files through to New post.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const USER = '11111111-2222-3333-4444-555555555555';
const TRINITY = 'aaaaaaaa-0000-0000-0000-000000000001';
const CLIP = 'aaaaaaaa-0000-0000-0000-000000000002';
const SCENE = 'aaaaaaaa-0000-0000-0000-000000000003';
const PROJ = 'bbbbbbbb-0000-0000-0000-000000000001';
let mp4 = Buffer.alloc(0);
let fake, fakeUrl, server, base, envFile, signIns = 0;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vk-mp4-'));
  require('node:child_process').execFileSync(require('ffmpeg-static'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x568:r=30:d=2', '-pix_fmt', 'yuv420p', path.join(dir, 's.mp4')]);
  mp4 = fs.readFileSync(path.join(dir, 's.mp4'));
  fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    if (u.pathname === '/login') return send(200, '<script src="/_next/static/chunks/app/login/page-1.js"></script>', 'text/html');
    if (u.pathname === '/_next/static/chunks/app/login/page-1.js') return send(200, 'x("https://abcdefghijklmnopqrst.supabase.co","sb_publishable_TESTKEY123456")', 'text/javascript');
    if (req.headers.apikey !== 'sb_publishable_TESTKEY123456') return send(401, { message: 'No API key' });
    if (u.pathname === '/auth/v1/token') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const { email, password } = JSON.parse(body);
        if (email !== 'me@example.com' || password !== 'right-pass') return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        signIns++;
        send(200, { access_token: 'TOKEN', expires_in: 3600, user: { id: USER } });
      });
      return;
    }
    if (req.headers.authorization !== 'Bearer TOKEN') return send(401, { message: 'bad jwt' });
    if (u.pathname === '/rest/v1/projects') return send(200, [{ id: PROJ, title: 'Navy lounge set fitting room try-on' }]);
    if (u.pathname === '/rest/v1/assets') {
      const rows = [
        { id: CLIP, kind: 'export', file_name: 'Navy set.mp4', mime_type: 'video/mp4', size_bytes: 5, created_at: '2026-12-24T00:00:00Z', liked: false, thumb_path: `${USER}/library/thumbs/c.jpg`, storage_path: `${USER}/exports/c.mp4` },
        { id: SCENE, kind: 'generated_clip', project_id: PROJ, file_name: 'Scene 2.mp4', mime_type: 'video/mp4', size_bytes: 9, created_at: '2026-12-25T00:00:00Z', liked: false, thumb_path: null, storage_path: `${USER}/gen/s.mp4` },
        { id: TRINITY, kind: 'avatar', file_name: 'Trinity.jpg', mime_type: 'image/jpeg', size_bytes: 4, created_at: '2026-12-23T00:00:00Z', liked: true, thumb_path: null, storage_path: `${USER}/library/t.jpg` },
      ];
      const id = (u.searchParams.get('id') || '').replace('eq.', '');
      return send(200, id ? rows.filter((r) => r.id === id) : rows);
    }
    const files = { [`/storage/v1/object/authenticated/media/${USER}/library/t.jpg`]: 'JPEG', [`/storage/v1/object/authenticated/media/${USER}/exports/c.mp4`]: 'MP4XX', [`/storage/v1/object/authenticated/media/${USER}/library/thumbs/c.jpg`]: 'THUMB' };
    files[`/storage/v1/object/authenticated/media/${USER}/gen/s.mp4`] = mp4;
    if (files[u.pathname]) return send(200, files[u.pathname], 'application/octet-stream');
    send(404, { message: 'not found' });
  }).listen(0);
  await new Promise((r) => fake.once('listening', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vk-env-')), '.env');
  fs.writeFileSync(envFile, 'APP_PASSWORD=\n');
  Object.assign(process.env, {
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'vk-')), APP_PASSWORD: '', VIRALKING_ENV_FILE: envFile,
    VIRALKING_SITE: fakeUrl, VIRALKING_SUPABASE_URL: fakeUrl, VIRALKING_KEY: 'sb_publishable_TESTKEY123456',
  });
  server = require('../src/server').listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fake.close(); });

const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('finds ViralKing\'s database address and public key on its website', async () => {
  const { discover } = require('../src/viralking');
  assert.deepEqual(await discover(fakeUrl), { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_TESTKEY123456' });
});

test('not connected at first; a wrong password is refused and nothing is saved', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/viralking/status`)).json(), { available: true, connected: false, email: '' });
  assert.equal((await fetch(`${base}/api/viralking/media`)).status, 409);
  const r = await post('/api/viralking/connect', { email: 'me@example.com', password: 'wrong' });
  assert.equal(r.status, 401);
  assert.match((await r.json()).error, /email or password is wrong/);
  assert.doesNotMatch(fs.readFileSync(envFile, 'utf8'), /VIRALKING_PASSWORD/);
});

test('connect saves the login in .env, then lists avatars first with liked ones on top', async () => {
  const r = await post('/api/viralking/connect', { email: 'me@example.com', password: 'right-pass' });
  assert.equal(r.status, 200, await r.clone().text());
  const env = fs.readFileSync(envFile, 'utf8');
  assert.match(env, /^VIRALKING_EMAIL=me@example.com$/m);
  assert.match(env, /^VIRALKING_PASSWORD=right-pass$/m);
  assert.equal((await (await fetch(`${base}/api/viralking/status`)).json()).connected, true);
  const { groups } = await (await fetch(`${base}/api/viralking/media`)).json();
  assert.deepEqual(groups.map((g) => g.label), ['Avatars', 'Finished videos', 'Scenes']);
  assert.equal(groups[2].items[0].name, 'Navy lounge set fitting room try-on (scene 2)');
  assert.deepEqual(groups[0].items[0], { id: TRINITY, kind: 'avatar', name: 'Trinity', type: 'image', mime: 'image/jpeg', size: 4, liked: true, at: '2026-12-23T00:00:00Z', thumb: true });
  assert.equal(groups[1].items[0].type, 'video');
  assert.ok(signIns <= 2, 'signs in once and reuses it');
});

test('previews and full files come through; bad ids are refused', async () => {
  const t = await fetch(`${base}/api/viralking/thumb/${TRINITY}`);
  assert.equal(t.status, 200);
  assert.equal(await t.text(), 'JPEG');
  assert.equal(await (await fetch(`${base}/api/viralking/thumb/${CLIP}`)).text(), 'THUMB');
  const f = await fetch(`${base}/api/viralking/file/${CLIP}`);
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'video/mp4');
  assert.equal(decodeURIComponent(f.headers.get('x-file-name')), 'Navy set.mp4');
  assert.equal(await f.text(), 'MP4XX');
  const frame = await fetch(`${base}/api/viralking/thumb/${SCENE}`);
  assert.equal(frame.status, 200);
  const jpg = Buffer.from(await frame.arrayBuffer());
  assert.equal(jpg.subarray(0, 2).toString('hex'), 'ffd8', 'a JPEG picture made from the video');
  assert.equal((await fetch(`${base}/api/viralking/file/..%2F..%2Fetc`)).status, 404);
  assert.equal((await fetch(`${base}/api/viralking/file/aaaaaaaa-0000-0000-0000-00000000dead`)).status, 404);
});

test('sign out removes the password from .env', async () => {
  assert.equal((await post('/api/viralking/disconnect', {})).status, 200);
  assert.match(fs.readFileSync(envFile, 'utf8'), /^VIRALKING_PASSWORD=$/m);
  assert.equal((await (await fetch(`${base}/api/viralking/status`)).json()).connected, false);
});

test('video names: the project name tells "Full video" and "Scene 1" apart', () => {
  const { nameOf } = require('../src/viralking');
  const p = new Map([['x', 'Black knit set at-home …']]);
  assert.equal(nameOf({ file_name: 'Full video.mp4', project_id: 'x' }, p), 'Black knit set at-home');
  assert.equal(nameOf({ file_name: 'Edited video.mp4', project_id: 'x' }, p), 'Black knit set at-home (edited video)');
  assert.equal(nameOf({ file_name: 'Trinity.jpg', project_id: 'x' }, p), 'Trinity');
  assert.equal(nameOf({ file_name: 'Full video.mp4', project_id: null }, p), 'Full video');
});
