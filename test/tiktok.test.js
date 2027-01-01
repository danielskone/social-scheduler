// TikTok: connect, draft (inbox) and direct posting, token refresh, stats, against a fake TikTok API.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const calls = [];
let statusFor = 'SEND_TO_USER_INBOX';
let inboxFull = false;
let dropUploads = 0;
let handPosted = false; // a video posted in the TikTok app, not by Viral Post
const tk = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
    const send = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const ok = { code: 'ok', message: '' };
    const p = url.pathname;
    if (p === '/v2/oauth/token/') {
      const f = new URLSearchParams(body.toString());
      if (f.get('grant_type') === 'authorization_code') return send({ access_token: 'act1', refresh_token: 'rft1', open_id: 'OPEN1', expires_in: 86400 });
      return send({ access_token: 'act2', refresh_token: 'rft2', open_id: 'OPEN1', expires_in: 86400 });
    }
    if (p === '/v2/user/info/') {
      const f = url.searchParams.get('fields');
      if (f === 'username') return send({ data: { user: { username: 'fvparade' } }, error: ok });
      if (f === 'follower_count') return send({ data: { user: { follower_count: 77 } }, error: ok });
      return send({ data: { user: { open_id: 'OPEN1', display_name: 'FV Parade', avatar_url: 'https://img/a.jpg' } }, error: ok });
    }
    if (p === '/v2/post/publish/creator_info/query/') return send({ data: { creator_nickname: 'FV Parade', creator_username: 'fvparade', privacy_level_options: ['SELF_ONLY'], max_video_post_duration_sec: 600 }, error: ok });
    if (p === '/v2/post/publish/inbox/video/init/' || p === '/v2/post/publish/video/init/') {
      if (inboxFull) return send({ error: { code: 'spam_risk_too_many_pending_share', message: 'too many pending' } }, 403);
      return send({ data: { publish_id: 'pub1', upload_url: `http://127.0.0.1:${tk.address().port}/upload/1` }, error: ok });
    }
    if (p === '/upload/1') {
      if (dropUploads > 0) { dropUploads--; return req.socket.destroy(); }
      res.writeHead(201); return res.end();
    }
    if (p === '/v2/post/publish/status/fetch/') {
      if (statusFor === 'PUBLISH_COMPLETE') { // raw JSON: the id is bigger than a JS number can hold
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7300000000000000001]},"error":{"code":"ok"}}');
      }
      return send({ data: { status: statusFor }, error: ok });
    }
    if (p === '/v2/video/list/') return send({ data: { has_more: false, videos: [{ id: '7300000000000000002', create_time: Math.floor(Date.now() / 1000), video_description: 'Draft one #FuquayVarina', share_url: 'https://www.tiktok.com/@fvparade/video/7300000000000000002' },
      ...(handPosted ? [{ id: '7300000000000000099', create_time: Math.floor(Date.now() / 1000) - 10 * 86400, video_description: 'Navy set try-on, posted by hand', share_url: 'https://www.tiktok.com/@fvparade/video/7300000000000000099', cover_image_url: 'https://img/cover99.jpg', like_count: 40, comment_count: 3, share_count: 4, view_count: 1234 }] : [])] }, error: ok });
    if (p === '/v2/video/query/') return send({ data: { videos: [{ id: '7300000000000000001', like_count: 5, comment_count: 1, share_count: 2, view_count: 300 }] }, error: ok });
    send({ error: { code: 'not_found', message: 'nope' } }, 404);
  });
});

let server, base, db, scheduler, tiktok;
test.before(async () => {
  await new Promise((r) => tk.listen(0, r));
  Object.assign(process.env, { VIDEO_GAP_MINUTES: '0', // these tests send many videos in a row; the gap has its own test
 
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'tt-')),
    TIKTOK_API_BASE: `http://127.0.0.1:${tk.address().port}`,
    TIKTOK_CLIENT_KEY: 'awkey12345', TIKTOK_CLIENT_SECRET: 'secret12345', APP_PASSWORD: '',
    POST_SPACING_MINUTES: '0', // these tests send several posts to one account at once
  });
  const app = require('../src/server');
  db = require('../src/db');
  scheduler = require('../src/scheduler');
  tiktok = require('../src/tiktok');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); tk.close(); });

test('connect goes through the https forwarding page and saves the account', async () => {
  const r = await fetch(`${base}/auth/tiktok`, { redirect: 'manual' });
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.host, 'www.tiktok.com');
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://danielskone.github.io/social-scheduler/tiktok-callback.html');
  assert.match(loc.searchParams.get('scope'), /video\.upload/);
  const cb = await fetch(`${base}/auth/tiktok/callback?code=c1&state=${loc.searchParams.get('state')}`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /connected=1/);
  const a = db.prepare("SELECT * FROM accounts WHERE platform='tiktok'").get();
  assert.equal(a.external_id, 'OPEN1');
  assert.equal(a.username, 'fvparade');
  assert.equal(JSON.parse(a.access_token).refresh, 'rft1');
});

async function schedule(caption, tiktokChoices, wantStatus = 201) {
  const id = db.prepare("SELECT id FROM accounts WHERE platform='tiktok'").get().id;
  const fd = new FormData();
  if (tiktokChoices) fd.set('tiktok', JSON.stringify(tiktokChoices));
  fd.set('allowRepeat', '1'); // these tests reuse one test file on purpose
  fd.set('caption', caption); fd.set('scheduledAt', new Date(Date.now() - 1000).toISOString()); fd.set('accountIds', String(id));
  fd.set('media', new Blob([Buffer.from('fakevideo')], { type: 'video/mp4' }), 'clip.mp4');
  const r = await fetch(`${base}/api/posts`, { method: 'POST', body: fd });
  assert.equal(r.status, wantStatus, await r.clone().text());
  return wantStatus === 201 ? (await r.json()).id : (await r.json()).error;
}
const target = (postId) => db.prepare('SELECT * FROM post_targets WHERE post_id=?').get(postId);

test('draft mode sends the video to the TikTok inbox', async () => {
  const postId = await schedule('Draft one #FuquayVarina');
  await scheduler.publishDue();
  const t = target(postId);
  assert.equal(t.status, 'published', t.error);
  assert.ok(calls.some((c) => c.path === '/v2/post/publish/inbox/video/init/'));
  const put = calls.find((c) => c.path === '/upload/1');
  assert.equal(put.headers['content-range'], 'bytes 0-8/9');
  assert.equal(put.body.toString(), 'fakevideo');
});

test('a dropped upload connection is tried again instead of failing the post', async () => {
  dropUploads = 1;
  const postId = await schedule('Slow wifi video');
  await scheduler.publishDue();
  const t = target(postId);
  assert.equal(t.status, 'published', t.error);
  assert.equal(dropUploads, 0);
});

test('direct mode posts with the allowed privacy and links the video', async () => {
  process.env.TIKTOK_MODE = 'direct';
  statusFor = 'PUBLISH_COMPLETE';
  const postId = await schedule('Direct one', { privacy: 'SELF_ONLY', comment: true, duet: false, stitch: false, disclose: true, brand: true, branded: false });
  await scheduler.publishDue();
  delete process.env.TIKTOK_MODE;
  const t = target(postId);
  assert.equal(t.status, 'published', t.error);
  const init = JSON.parse(calls.find((c) => c.path === '/v2/post/publish/video/init/').body.toString());
  assert.equal(init.post_info.privacy_level, 'SELF_ONLY');
  assert.equal(init.post_info.title, 'Direct one');
  assert.equal(init.post_info.disable_comment, false);
  assert.equal(init.post_info.disable_duet, true);
  assert.equal(init.post_info.brand_organic_toggle, true);
  assert.equal(init.post_info.brand_content_toggle, false);
  assert.equal(t.permalink, 'https://www.tiktok.com/@fvparade/video/7300000000000000001');

  await scheduler.refreshStats();
  const s = db.prepare('SELECT likes, comments, shares, views FROM post_targets WHERE id=?').get(t.id);
  assert.deepEqual({ ...s }, { likes: 5, comments: 1, shares: 2, views: 300 });
});

test('inbox (draft) posts get linked to the real video so stats show up', async () => {
  await scheduler.refreshStats();
  const t = db.prepare("SELECT t.* FROM post_targets t JOIN posts p ON p.id=t.post_id WHERE p.caption='Draft one #FuquayVarina'").get();
  assert.equal(t.external_post_id, '7300000000000000002');
  assert.equal(t.permalink, 'https://www.tiktok.com/@fvparade/video/7300000000000000002');
  assert.equal(t.views, 300);
});

test('New post gets the creator info, and bad TikTok choices are refused', async () => {
  const id = db.prepare("SELECT id FROM accounts WHERE platform='tiktok'").get().id;
  const info = await (await fetch(`${base}/api/tiktok/creator/${id}`)).json();
  assert.deepEqual(info.privacy, ['SELF_ONLY']);
  assert.equal(await schedule('x', { privacy: '' }, 400), 'Choose who can see the TikTok video.');
  assert.match(await schedule('x', { privacy: 'SELF_ONLY', disclose: true }, 400), /promotes yourself, a third party, or both/);
  assert.equal(await schedule('x', { privacy: 'SELF_ONLY', disclose: true, branded: true }, 400), 'Branded content visibility cannot be set to private.');
});

test('direct mode without choices (imports) still goes to the inbox, and "Only me" is never reused', async () => {
  process.env.TIKTOK_MODE = 'direct';
  statusFor = 'SEND_TO_USER_INBOX';
  calls.length = 0;
  tiktok.saveDefaults({ privacy: 'SELF_ONLY', comment: false, duet: false, stitch: false });
  db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at) VALUES (?,?,?,?)')
    .run('Imported one', db.prepare('SELECT media_file FROM posts WHERE media_file IS NOT NULL').get().media_file, 'video', new Date(Date.now() - 1000).toISOString());
  const postId = db.prepare('SELECT max(id) id FROM posts').get().id;
  db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)').run(postId, db.prepare("SELECT id FROM accounts WHERE platform='tiktok'").get().id);
  await scheduler.publishDue();
  delete process.env.TIKTOK_MODE;
  assert.equal(target(postId).status, 'published', target(postId).error);
  assert.ok(calls.some((c) => c.path === '/v2/post/publish/inbox/video/init/'));
  assert.ok(!calls.some((c) => c.path === '/v2/post/publish/video/init/'));
});

test('expired access tokens are refreshed and the new refresh token is saved', async () => {
  const a = db.prepare("SELECT * FROM accounts WHERE platform='tiktok'").get();
  db.prepare('UPDATE accounts SET access_token=? WHERE id=?').run(JSON.stringify({ refresh: 'rft1', access: 'old', exp: 0 }), a.id);
  const n = await tiktok.followerCount(db.prepare('SELECT * FROM accounts WHERE id=?').get(a.id));
  assert.equal(n, 77);
  const saved = JSON.parse(db.prepare('SELECT access_token FROM accounts WHERE id=?').get(a.id).access_token);
  assert.equal(saved.refresh, 'rft2');
  assert.equal(saved.access, 'act2');
});

test('a failed TikTok post is reported', async () => {
  statusFor = 'FAILED';
  const postId = await schedule('Will fail');
  await scheduler.publishDue();
  assert.equal(target(postId).status, 'failed');
  statusFor = 'SEND_TO_USER_INBOX';
});

test('big files are split into allowed chunk sizes', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(tiktok.chunking(3 * MB), { chunkSize: 3 * MB, count: 1 });
  // A 40 MB video goes in 10 MB pieces, so a slow home upload never times out on one big piece.
  assert.deepEqual(tiktok.chunking(40 * MB), { chunkSize: 10 * MB, count: 4 });
  const odd = tiktok.chunking(25 * MB);
  assert.equal(odd.count, 2);
  assert.ok(25 * MB - (odd.count - 1) * odd.chunkSize < 20 * MB);
  const big = tiktok.chunking(205 * MB);
  assert.equal(big.chunkSize, 10 * MB);
  assert.equal(big.count, 20);
  assert.ok(205 * MB - (big.count - 1) * big.chunkSize <= 128 * MB);
});

test('a full TikTok inbox waits and tries again later instead of failing', async () => {
  inboxFull = true;
  const a = await schedule('Sunday video 1');
  const b = await schedule('Sunday video 2');
  const before = calls.filter((c) => c.path === '/v2/post/publish/inbox/video/init/').length;
  const t0 = Date.now();
  await scheduler.publishDue(new Date(t0));
  // Only one knock on TikTok's door; both wait, nothing failed.
  assert.equal(calls.filter((c) => c.path === '/v2/post/publish/inbox/video/init/').length, before + 1);
  for (const id of [a, b]) {
    const t = target(id);
    assert.equal(t.status, 'scheduled');
    assert.match(t.error, /Waiting on TikTok.*inbox/);
    assert.ok(Math.abs(new Date(t.retry_at) - (t0 + 6 * 3600e3)) < 5000);
  }
  await scheduler.publishDue(new Date(t0 + 3600e3)); // too early: left alone
  assert.equal(target(a).status, 'scheduled');

  inboxFull = false; // Daniel cleared his TikTok inbox
  await scheduler.publishDue(new Date(t0 + 6 * 3600e3 + 1000));
  assert.equal(target(a).status, 'published', target(a).error);
  assert.equal(target(b).status, 'published', target(b).error);
});

test('after 3 days of a full TikTok inbox the post shows as failed', async () => {
  inboxFull = true;
  const id = await schedule('Never cleared');
  let at = Date.now();
  for (let i = 0; i <= 12; i++) { await scheduler.publishDue(new Date(at)); at += 6 * 3600e3 + 1000; }
  const t = target(id);
  assert.equal(t.status, 'failed');
  assert.match(t.error, /inbox/);
  inboxFull = false;
});

test('inbox posts are matched to the real TikTok videos (caption first, then next new video)', () => {
  const { matchInbox } = require('../src/tiktok');
  const t0 = 1764100000;
  const targets = [
    { id: 1, sentSec: t0, caption: 'Comment FAIRY and we will send you the link! 12 warm fairy light strands' },
    { id: 2, sentSec: t0 + 86400, caption: 'Something with no matching text at all here' },
  ];
  const videos = [
    { id: '900', create_time: t0 - 5000, title: 'older video' }, // before it was sent: never used
    { id: '901', create_time: t0 + 86400 + 600, title: 'random' },
    { id: '902', create_time: t0 + 2 * 86400, video_description: 'Comment FAIRY and we will send you the link 12 warm fairy light strands #NCNorthPole' },
  ];
  const links = matchInbox(targets, videos).map((l) => [l.target.id, l.video.id]).sort();
  assert.deepEqual(links, [[1, '902'], [2, '901']]);
});

test('AI account: switch saves, direct posts carry is_aigc, inbox alert says how to add the AI label', async () => {
  const acct = db.prepare("SELECT * FROM accounts WHERE platform='tiktok'").get();
  const set = (ai) => fetch(`${base}/api/accounts/${acct.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ai }) });
  assert.equal((await set('yes')).status, 400);
  assert.equal((await set(true)).status, 200);
  const list = await (await fetch(`${base}/api/accounts`)).json();
  assert.equal(list.find((a) => a.id === acct.id).ai, true);

  // Direct: every post is labeled, even when the AI switch in New post was off.
  process.env.TIKTOK_MODE = 'direct';
  statusFor = 'PUBLISH_COMPLETE';
  const before = calls.filter((c) => c.path === '/v2/post/publish/video/init/').length;
  const postId = await schedule('Trinity in the ribbed knit set', { privacy: 'SELF_ONLY', comment: true, duet: false, stitch: false, disclose: false, ai: false });
  await scheduler.publishDue();
  delete process.env.TIKTOK_MODE;
  assert.equal(target(postId).status, 'published', target(postId).error);
  const inits = calls.filter((c) => c.path === '/v2/post/publish/video/init/');
  assert.equal(inits.length, before + 1);
  assert.equal(JSON.parse(inits.at(-1).body.toString()).post_info.is_aigc, true);

  // Inbox: TikTok can't take the label, so the phone alert tells him where to turn it on.
  statusFor = 'SEND_TO_USER_INBOX';
  const config = require('../src/config');
  fs.writeFileSync(path.join(config.mediaDir, 'ai-test.mp4'), 'fakevideo');
  const fresh = db.prepare('SELECT * FROM accounts WHERE id=?').get(acct.id);
  const res = await tiktok.publishTikTok({ ...fresh, ai: true }, { media_type: 'video', media_file: 'ai-test.mp4', caption: 'Knit set' }, { pollMs: 1 });
  assert.match(res.note, /More options, then turn on AI-generated content/);
  const plain = await tiktok.publishTikTok({ ...fresh, ai: false }, { media_type: 'video', media_file: 'ai-test.mp4', caption: 'Knit set' }, { pollMs: 1 });
  assert.doesNotMatch(plain.note, /AI-generated/);
  await set(false);
});

test('AI caption check flags fake-review, results and "not AI" words, and passes plain product words', () => {
  const { checkAiCaption } = require('../public/aicheck');
  const keys = (t) => checkAiCaption(t).map((w) => w.key);
  assert.deepEqual(keys('Ribbed knit set, true to size, 4 colors. Tap the bag to shop.'), []);
  assert.deepEqual(keys('I wore this all weekend and love it'), ['experience']);
  assert.deepEqual(keys('This dress is slimming, before and after!'), ['results']);
  assert.deepEqual(keys('Real girl, not AI'), ['real']);
  assert.deepEqual(keys('Same as Taylor Swift wore'), ['person']);
});

test('videos posted by hand in the TikTok app show in Analytics with their numbers, and per account', async () => {
  handPosted = true;
  await scheduler.refreshStats();
  handPosted = false;
  const acct = db.prepare("SELECT id FROM accounts WHERE platform='tiktok'").get().id;
  const v = db.prepare('SELECT * FROM tiktok_videos WHERE video_id=?').get('7300000000000000099');
  assert.equal(v.views, 1234);
  assert.equal(v.cover_url, 'https://img/cover99.jpg');
  // Videos Viral Post already posted are not counted twice.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tiktok_videos WHERE video_id='7300000000000000002'").get().n, 0);
  const an = await (await fetch(`${base}/api/analytics?days=30`)).json();
  const p = an.posts.find((x) => x.id === `tt-${acct}-7300000000000000099`);
  assert.ok(p, 'hand-posted video is in the list');
  assert.equal(p.outside, true);
  assert.equal(p.account_id, acct);
  assert.equal(p.views, 1234);
  assert.equal(p.permalink, 'https://www.tiktok.com/@fvparade/video/7300000000000000099');
  assert.ok(an.posts.every((x) => x.account_id), 'every post says which account it is from');
  assert.ok(an.byAccount[acct].views >= 1234 && an.byAccount[acct].posts >= 2);
  assert.ok(an.total.views >= an.byAccount[acct].views);
  assert.ok(an.previous.every((x) => 'account_id' in x));
});
