// TikTok: connect an account, send scheduled videos, read stats.
// Needs TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET (run `npm run tiktok-keys`).
//
// Two ways to post (TIKTOK_MODE):
//   draft  (default) the video is sent to your TikTok inbox at the scheduled time; TikTok
//          notifies you and you tap Post. Works right away, and posts can be public.
//   direct the video is posted by itself. TikTok keeps these PRIVATE until the app
//          passes TikTok's audit, so switch to this only after the audit.
//
// TikTok only allows https sign-in return addresses, so sign-in comes back through a tiny
// page on GitHub Pages (docs/tiktok-callback.html) that forwards to http://localhost:3000.
// The account's access_token column holds JSON: { refresh, access, exp, username }.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const SCOPES = ['user.info.basic', 'user.info.stats', 'video.upload', 'video.publish', 'video.list'];
const apiBase = () => (process.env.TIKTOK_API_BASE || 'https://open.tiktokapis.com').replace(/\/$/, '');
const clientKey = () => process.env.TIKTOK_CLIENT_KEY || '';
const clientSecret = () => process.env.TIKTOK_CLIENT_SECRET || '';
const mode = () => (process.env.TIKTOK_MODE === 'direct' ? 'direct' : 'draft');
const redirectUri = () => process.env.TIKTOK_REDIRECT_URI || 'https://danielskone.github.io/social-scheduler/tiktok-callback.html';
const configured = () => Boolean(clientKey() && clientSecret());

// Per-post TikTok choices from New post (who can see it, comments/duet/stitch, promotion labels).
if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'tiktok')) db.exec('ALTER TABLE posts ADD COLUMN tiktok TEXT');
db.exec('CREATE TABLE IF NOT EXISTS post_settings (key TEXT PRIMARY KEY, value TEXT)');

class TikTokError extends Error {}
const WAIT_CODES = new Set(['spam_risk_too_many_pending_share', 'spam_risk_too_many_posts']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loginUrl(state) {
  const u = new URL('https://www.tiktok.com/v2/auth/authorize/');
  u.searchParams.set('client_key', clientKey());
  u.searchParams.set('scope', SCOPES.join(','));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('state', state);
  return u.toString();
}

function explain(data, status) {
  const e = data?.error;
  const code = typeof e === 'string' ? e : e?.code;
  if (code === 'invalid_grant' || code === 'access_token_invalid') return 'TikTok sign-in has expired. Go to Accounts and click "Connect TikTok" again.';
  if (code === 'spam_risk_too_many_posts') return 'TikTok says this account has posted too much today.';
  if (code === 'spam_risk_too_many_pending_share') return 'Your TikTok inbox has too many videos waiting to be posted. Open TikTok > Inbox and post or delete them.';
  if (code === 'unaudited_client_can_only_post_to_private_accounts') return 'TikTok only lets unreviewed apps post to PRIVATE accounts. Use draft mode (the default) or make the TikTok account private.';
  if (code === 'scope_not_authorized') return 'TikTok permission missing. In the TikTok developer site, add the scopes from the setup guide, then Connect TikTok again.';
  return [typeof e === 'object' ? e?.message : data?.error_description, code].filter(Boolean).join(' ') || `HTTP ${status}`;
}

async function json(res) {
  const raw = await res.text().catch(() => '');
  let data = {};
  try { data = JSON.parse(raw); } catch { /* keep {} */ }
  Object.defineProperty(data, 'raw', { value: raw }); // video ids are too big for JS numbers
  const err = data.error;
  if (!res.ok || (typeof err === 'string' && err) || (err && err.code && err.code !== 'ok')) {
    const e = new TikTokError(explain(data, res.status));
    e.code = typeof err === 'string' ? err : err?.code;
    // TikTok's "come back later" answers: nothing was uploaded, so the scheduler waits and tries again.
    if (WAIT_CODES.has(e.code)) { e.tiktokWait = true; e.safeToRetry = true; }
    throw e;
  }
  return data;
}

async function tokenRequest(params) {
  return json(await fetch(`${apiBase()}/v2/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: clientKey(), client_secret: clientSecret(), ...params }),
  }));
}

const readTok = (account) => { try { return JSON.parse(account.access_token); } catch { return { refresh: account.access_token }; } };

// Access tokens last a day; refresh tokens a year, and TikTok may hand out a new one.
async function accessToken(account) {
  const t = readTok(account);
  if (t.access && t.exp > Date.now() + 120e3) return t.access;
  const r = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh });
  const next = { ...t, refresh: r.refresh_token || t.refresh, access: r.access_token, exp: Date.now() + (r.expires_in || 86400) * 1000 };
  if (r.refresh_expires_in) next.rexp = Date.now() + r.refresh_expires_in * 1000; // when you must connect TikTok again
  account.access_token = JSON.stringify(next);
  db.prepare("UPDATE accounts SET access_token=? WHERE platform='tiktok' AND external_id=?").run(account.access_token, account.external_id);
  return next.access;
}

async function call(method, p, token, body) {
  return json(await fetch(`${apiBase()}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }));
}

async function accountsFromCode(code) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  const info = await call('GET', '/v2/user/info/?fields=open_id,display_name,avatar_url', t.access_token);
  const u = info.data?.user || {};
  let username = null;
  try { // needs the user.info.profile scope; fine if missing
    username = (await call('GET', '/v2/user/info/?fields=username', t.access_token)).data?.user?.username || null;
  } catch { /* optional */ }
  return [{
    platform: 'tiktok',
    external_id: t.open_id || u.open_id,
    name: u.display_name || username || 'TikTok account',
    username,
    picture_url: u.avatar_url || null,
    access_token: JSON.stringify({ refresh: t.refresh_token, access: t.access_token, exp: Date.now() + (t.expires_in || 86400) * 1000,
      ...(t.refresh_expires_in ? { rexp: Date.now() + t.refresh_expires_in * 1000 } : {}) }),
  }];
}

// Chunks: 10 MB each (the last one takes the rest, under 20 MB); files under 10 MB go in one
// piece. Small chunks matter on a slow home upload: one big piece can take over 5 minutes,
// and the request then times out (UND_ERR_HEADERS_TIMEOUT) before TikTok answers.
function chunking(size) {
  const MB = 1024 * 1024;
  if (size < 10 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

// Who is posting and what TikTok allows them right now. New post builds its TikTok
// choices from this (TikTok requires it, and it can change at any time).
async function creatorInfo(account) {
  const d = (await call('POST', '/v2/post/publish/creator_info/query/', await accessToken(account), {})).data || {};
  return {
    nickname: d.creator_nickname || null,
    username: d.creator_username || null,
    avatar: d.creator_avatar_url || null,
    privacy: d.privacy_level_options || [],
    commentOff: Boolean(d.comment_disabled),
    duetOff: Boolean(d.duet_disabled),
    stitchOff: Boolean(d.stitch_disabled),
    maxSec: d.max_video_post_duration_sec || null,
  };
}

const PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
// Checks the TikTok choices sent from New post. Returns { settings } or { error }.
function cleanSettings(raw) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { return { error: 'TikTok settings could not be read.' }; } }
  if (!o || typeof o !== 'object') return { settings: null };
  if (!PRIVACY.includes(o.privacy)) return { error: 'Choose who can see the TikTok video.' };
  const s = { privacy: o.privacy, comment: Boolean(o.comment), duet: Boolean(o.duet), stitch: Boolean(o.stitch), disclose: Boolean(o.disclose), ai: Boolean(o.ai) };
  s.brand = s.disclose && Boolean(o.brand);
  s.branded = s.disclose && Boolean(o.branded);
  if (s.disclose && !s.brand && !s.branded) return { error: 'You need to indicate if your content promotes yourself, a third party, or both.' };
  if (s.branded && s.privacy === 'SELF_ONLY') return { error: 'Branded content visibility cannot be set to private.' };
  return { settings: s };
}
// The last choices made in New post are kept, so imported posts can post the same way.
function saveDefaults(s) {
  db.prepare('INSERT INTO post_settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('tiktok', JSON.stringify(s));
}
function defaults() {
  try { return JSON.parse(db.prepare("SELECT value FROM post_settings WHERE key='tiktok'").get()?.value || 'null'); } catch { return null; }
}
// Settings to post this one with: its own, else the saved ones, but only when they are not
// "Only me" (a test post while waiting for TikTok's review must not make every post private).
function settingsFor(post) {
  try { if (post.tiktok) return JSON.parse(post.tiktok); } catch { /* fall through */ }
  const d = defaults();
  return d && d.privacy && d.privacy !== 'SELF_ONLY' ? d : null;
}

async function publishTikTok(account, post, { pollMs = 5000, maxPolls = 60, uploadRetryMs = 5000 } = {}) {
  if (post.media_type !== 'video' || !post.media_file) throw new TikTokError('TikTok posts need a video.');
  const token = await accessToken(account);
  const file = path.join(config.mediaDir, post.media_file);
  const buf = await fs.promises.readFile(file);
  const type = /\.mov$/i.test(file) ? 'video/quicktime' : 'video/mp4';
  const { chunkSize, count } = chunking(buf.length);
  const source_info = { source: 'FILE_UPLOAD', video_size: buf.length, chunk_size: chunkSize, total_chunk_count: count };

  let init;
  // Direct posting needs the choices made in New post (TikTok's rules); without them the
  // video goes to the TikTok inbox as before.
  const choice = mode() === 'direct' ? settingsFor(post) : null;
  const direct = Boolean(choice);
  if (direct) {
    const creator = (await call('POST', '/v2/post/publish/creator_info/query/', token, {})).data || {};
    const opts = creator.privacy_level_options || [];
    if (!opts.includes(choice.privacy)) throw new TikTokError('TikTok no longer offers the "who can see it" choice for this post. Open the post, pick again, and retry.');
    init = await call('POST', '/v2/post/publish/video/init/', token, {
      post_info: {
        title: String(post.caption || '').slice(0, 2200),
        privacy_level: choice.privacy,
        disable_comment: !choice.comment || Boolean(creator.comment_disabled),
        disable_duet: !choice.duet || Boolean(creator.duet_disabled),
        disable_stitch: !choice.stitch || Boolean(creator.stitch_disabled),
        brand_content_toggle: Boolean(choice.branded),
        brand_organic_toggle: Boolean(choice.brand),
        // TikTok shows "Creator labeled as AI-generated" on the video. Always on for AI accounts.
        is_aigc: Boolean(choice.ai || account.ai || post.ai),
      },
      source_info,
    });
  } else {
    init = await call('POST', '/v2/post/publish/inbox/video/init/', token, { source_info });
  }
  const { publish_id: publishId, upload_url: uploadUrl } = init.data || {};
  if (!publishId || !uploadUrl) throw new TikTokError('TikTok did not accept the upload. Please retry.');

  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    const end = i === count - 1 ? buf.length : start + chunkSize;
    let res;
    // A dropped connection on one piece is tried again (up to 3 times) instead of failing the post.
    for (let attempt = 1; ; attempt++) {
      try {
        res = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end - 1}/${buf.length}` },
          body: buf.subarray(start, end),
        });
        break;
      } catch (err) {
        if (attempt >= 3) throw err;
        await sleep(uploadRetryMs * attempt);
      }
    }
    if (!res.ok) throw new TikTokError(`TikTok upload failed (HTTP ${res.status}). Please retry.`);
  }

  for (let i = 0; i < maxPolls; i++) {
    const resp = await call('POST', '/v2/post/publish/status/fetch/', token, { publish_id: publishId });
    const s = resp.data || {};
    if (s.status === 'FAILED') throw new TikTokError(`TikTok couldn't post it: ${s.fail_reason || 'unknown reason'}`);
    if (!direct && s.status === 'SEND_TO_USER_INBOX') {
      // Inbox uploads don't carry a caption, so the alert includes it to copy and paste.
      const caption = String(post.caption || '').trim();
      // The inbox can't carry TikTok's AI label, so AI accounts get the steps to turn it on.
      const ai = account.ai || post.ai ? '\nThis is an AI video. Before you tap Post: tap More options, then turn on AI-generated content.' : '';
      return { id: publishId, permalink: null, note: `TikTok: open the TikTok app and tap the notification to finish posting.${ai}${caption ? `\nCaption to copy:\n${caption.slice(0, 2200)}` : ''}` };
    }
    if (direct && s.status === 'PUBLISH_COMPLETE') {
      const vid = (resp.raw.match(/publicl?a?l?y_available_post_id"\s*:\s*\[\s*"?(\d+)/) || [])[1];
      const user = readTok(account).username || account.username;
      return {
        id: vid ? String(vid) : publishId,
        permalink: vid && user ? `https://www.tiktok.com/@${user}/video/${vid}` : null,
        note: vid ? null : 'Posted as private (TikTok keeps posts private until the app is approved).',
      };
    }
    await sleep(pollMs);
  }
  throw new TikTokError('TikTok is still processing the video. Check the TikTok app before retrying, so it is not posted twice.');
}

async function videoStats(account, videoId) {
  if (!/^\d+$/.test(String(videoId))) return { likes: null, comments: null, shares: null, views: null }; // drafts have no public id
  const d = await call('POST', '/v2/video/query/?fields=id,like_count,comment_count,share_count,view_count', await accessToken(account), { filters: { video_ids: [String(videoId)] } });
  const v = d.data?.videos?.[0] || {};
  return { likes: v.like_count ?? null, comments: v.comment_count ?? null, shares: v.share_count ?? null, views: v.view_count ?? null };
}

// The user's own public videos, newest first, back to `sinceSec` (unix seconds).
async function listVideos(account, sinceSec, { maxPages = 10 } = {}) {
  const token = await accessToken(account);
  const out = [];
  let cursor;
  for (let page = 0; page < maxPages; page++) {
    const body = { max_count: 20 };
    if (cursor) body.cursor = cursor;
    const d = await call('POST', '/v2/video/list/?fields=id,create_time,title,video_description,share_url,cover_image_url,duration,like_count,comment_count,share_count,view_count', token, body);
    const vids = d.data?.videos || [];
    out.push(...vids);
    if (!d.data?.has_more || !vids.length || vids[vids.length - 1].create_time < sinceSec) break;
    cursor = d.data.cursor;
  }
  return out.filter((v) => v.create_time >= sinceSec);
}

const words = (t) => String(t || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Inbox uploads only get a temporary publish id. Once Daniel taps Post in the TikTok app,
// the real video shows up in his video list. Match each inbox post to that video:
// first by caption, otherwise the first new video made after it was sent (within 4 days).
function matchInbox(targets, videos) {
  const free = [...videos].sort((a, b) => a.create_time - b.create_time);
  const links = [];
  const take = (v) => free.splice(free.indexOf(v), 1);
  const ordered = [...targets].sort((a, b) => a.sentSec - b.sentSec);
  const after = (t) => free.filter((v) => v.create_time >= t.sentSec - 300 && v.create_time <= t.sentSec + 4 * 86400);
  const left = [];
  for (const t of ordered) { // caption matches first
    const key = words(t.caption).slice(0, 40);
    const v = key.length >= 12 && after(t).find((x) => words(`${x.title || ''} ${x.video_description || ''}`).includes(key));
    if (v) { take(v); links.push({ target: t, video: v }); } else left.push(t);
  }
  for (const t of left) {
    const v = after(t)[0];
    if (v) { take(v); links.push({ target: t, video: v }); }
  }
  return links;
}

async function followerCount(account) {
  const d = await call('GET', '/v2/user/info/?fields=follower_count', await accessToken(account));
  return d.data?.user?.follower_count ?? null;
}

// Account check: makes sure TikTok still accepts the sign-in, and says when it runs out
// (TikTok sign-ins last a year; older connections didn't save the date, so it's estimated).
async function checkToken(account, { connectedAt } = {}) {
  await accessToken(account);
  const t = readTok(account);
  const since = Date.parse(connectedAt || '');
  const rexp = t.rexp || (isNaN(since) ? null : since + 365 * 864e5);
  return { valid: true, expiresAt: rexp ? new Date(rexp).toISOString() : null, estimated: !t.rexp };
}

module.exports = { checkToken, configured, mode, redirectUri, loginUrl, accountsFromCode, publishTikTok, creatorInfo, cleanSettings, saveDefaults, defaults, settingsFor, videoStats, listVideos, matchInbox, followerCount, chunking, TikTokError };
