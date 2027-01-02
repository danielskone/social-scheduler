// Thin client for the Meta Graph API: login, Facebook Page posts, Instagram posts, stats.
const fs = require('fs');
const path = require('path');
const config = require('./config');

// What Viral Post asks for when you connect. These work for the app's own admins, also now the
// Meta app is Live.
const BASE_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'read_insights',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
  'business_management',
];
// Comments with who wrote them (Analytics) and Messenger / Instagram messages (CRM Conversations).
// Since the Meta app went Live, Facebook refuses the whole login while these aren't approved for
// the app ("Invalid Scopes"), so they are only asked for once turned on: META_EXTRA_SCOPES=on in
// .env (after adding them to the app's use cases or App Review). Posting never needs them.
const EXTRA_SCOPES = ['pages_read_user_content', 'instagram_manage_comments', 'pages_messaging', 'instagram_manage_messages'];
const scopes = (env = process.env) => (/^(on|1|true|yes)$/i.test(env.META_EXTRA_SCOPES || '') ? [...BASE_SCOPES, ...EXTRA_SCOPES] : BASE_SCOPES);
const SCOPES = scopes();

// safeToRetry = Facebook/Instagram answered with an error, so nothing was posted and trying
// again can't make a double post. Errors about sign-in or permissions never fix themselves.
class GraphError extends Error {
  constructor(message, { code, transient, safeToRetry = true } = {}) {
    super(message);
    this.code = code;
    this.transient = Boolean(transient);
    this.safeToRetry = safeToRetry && !(code === 190 || code === 10 || code === 368 || (code >= 200 && code < 300));
  }
}

// Network errors that happen before anything is sent (the connection never opened).
const NOT_CONNECTED = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN']);

function graphUrl(p, base = config.graphBase, version = config.graphVersion) {
  return `${base}/${version}/${p.replace(/^\//, '')}`;
}

async function call(method, p, params = {}, { base, body, version } = {}) {
  const url = new URL(graphUrl(p, base, version));
  let init = { method };
  if (method === 'GET') {
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  } else if (body) {
    init.body = body; // FormData
  } else {
    init.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    init.body = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined));
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    // The Mac couldn't even connect (internet hiccup): nothing was sent, so trying again is safe.
    // Any other "no answer" on a POST might have gone through, so that is never auto-retried.
    const neverSent = NOT_CONNECTED.has(e.cause?.code);
    // dropped: the connection broke after the request went out, so it may have posted anyway.
    // The scheduler checks the Page first and only tries again if it did not (see findPublished).
    throw Object.assign(new GraphError(neverSent ? `Couldn't connect to Facebook (the Mac's internet had a hiccup): ${e.message}` : `Could not reach Facebook: ${e.message}`,
      { safeToRetry: method === 'GET' || neverSent }), { cause: e.cause, dropped: method !== 'GET' && !neverSent });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const msg = data.error ? `${data.error.message} (code ${data.error.code})` : `HTTP ${res.status}`;
    throw new GraphError(msg, { code: data.error && data.error.code, transient: data.error && data.error.is_transient });
  }
  return data;
}

// ---------- Login ----------

function redirectUri() {
  return `${config.oauthBaseUrl}/auth/facebook/callback`;
}

function loginUrl(state) {
  const u = new URL(`https://www.facebook.com/${config.graphVersion}/dialog/oauth`);
  u.searchParams.set('client_id', config.metaAppId);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('state', state);
  if (config.metaLoginConfigId) u.searchParams.set('config_id', config.metaLoginConfigId);
  else u.searchParams.set('scope', scopes().join(','));
  u.searchParams.set('response_type', 'code');
  return u.toString();
}

// Exchanges the login code for a long-lived user token, then returns every Page
// (with its never-expiring Page token) and any Instagram account linked to it.
async function connectedAccountsFromCode(code) {
  const short = await call('GET', 'oauth/access_token', {
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    redirect_uri: redirectUri(),
    code,
  });
  const long = await call('GET', 'oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    fb_exchange_token: short.access_token,
  });
  return accountsForUserToken(long.access_token);
}

const PAGE_FIELDS = 'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}';

// Pages that live in a business portfolio (which linking Instagram can cause) may
// be missing from me/accounts, so also look them up through the user's businesses.
async function listPages(userToken) {
  const byId = new Map();
  const pages = await call('GET', 'me/accounts', { access_token: userToken, fields: PAGE_FIELDS, limit: 100 });
  for (const p of pages.data || []) byId.set(p.id, p);
  try {
    const biz = await call('GET', 'me/businesses', {
      access_token: userToken,
      fields: `owned_pages.limit(100){${PAGE_FIELDS}},client_pages.limit(100){${PAGE_FIELDS}}`,
      limit: 50,
    });
    for (const b of biz.data || []) {
      for (const p of [...(b.owned_pages?.data || []), ...(b.client_pages?.data || [])]) {
        if (!byId.has(p.id) && p.access_token) byId.set(p.id, p);
      }
    }
  } catch { /* no business access; me/accounts is enough */ }
  return [...byId.values()];
}

async function accountsForUserToken(userToken) {
  const out = [];
  for (const p of await listPages(userToken)) {
    out.push({
      platform: 'facebook',
      external_id: p.id,
      name: p.name,
      username: null,
      picture_url: p.picture?.data?.url || null,
      access_token: p.access_token,
    });
    const ig = p.instagram_business_account;
    if (ig) {
      out.push({
        platform: 'instagram',
        external_id: ig.id,
        name: ig.name || ig.username,
        username: ig.username,
        picture_url: ig.profile_picture_url || null,
        // Instagram calls are made with the linked Page's token.
        access_token: p.access_token,
      });
    }
  }
  return out;
}

// ---------- Publishing ----------

function mediaPublicUrl(file) {
  return `${config.publicBaseUrl}/media/${encodeURIComponent(file)}`;
}

async function fileBlob(file) {
  const buf = await fs.promises.readFile(path.join(config.mediaDir, file));
  return new Blob([buf]);
}

// "Made with AI" label: is_ai_generated, Meta's self-disclosure flag. Sent when the account's
// "Made with AI" switch is on (Accounts page) or the post itself is marked AI (bulk import
// "AI label: yes"). Instagram takes it when the media container is made (before media_publish);
// Facebook takes it on Reels, in the last video_reels step ("finish"), with the description.
// Facebook has no AI flag for photos, text posts or regular Page videos.
const wantsAi = (account, post) => Boolean(account?.ai || post?.ai);
const aiInfo = (account, post) => (wantsAi(account, post) ? { is_ai_generated: 'true' } : {});

// The switch is on, so a post never goes out without the label: if Meta refuses it, or the post
// can't carry it, the post stops with the reason instead (never tried again without the label).
const AI_STOP = 'Viral Post stopped this post instead of posting it without the Made with AI label.';
function aiStop(message, code) {
  return Object.assign(new GraphError(`${message} ${AI_STOP}`, { code, safeToRetry: false }), { aiLabel: true });
}
// Meta said no to a request that carried the label: name the label when Meta's answer points at it
// (or is a plain "invalid parameter"), so it's clear why it stopped.
function aiRefused(err, account, post) {
  if (!wantsAi(account, post) || !(err instanceof GraphError) || err.aiLabel) return err;
  if (/is_ai_generated|ai[_ -]?generated/i.test(err.message) || err.code === 100) {
    return aiStop(`Meta did not accept the Made with AI label. Meta said: ${err.message}.`, err.code);
  }
  return err;
}
const FB_NO_AI = 'Facebook only takes the Made with AI label on Reels (tall videos of 3 to 90 seconds). Photos, text posts and wide or long videos can\'t carry it.';

// What the calendar shows for one account of a post: will the AI label be sent?
// reel: is the video Reel-shaped (tall, 3 to 90 s)? Only needed for Facebook videos.
function aiLabelPlan(platform, account, post, reel) {
  if (platform !== 'facebook' && platform !== 'instagram') return null;
  if (!wantsAi(account, post)) return { state: 'off', text: 'No AI label' };
  if (platform === 'instagram') return { state: 'on', text: 'Made with AI label will be sent' };
  if (post.media_file && post.media_type === 'video' && reel) return { state: 'on', text: 'Made with AI label will be sent (Reel)' };
  if (account?.ai) return { state: 'stop', text: `${FB_NO_AI} This post will stop instead of going out without it.` };
  return { state: 'off', text: 'Facebook has no AI label for this kind of post' };
}

async function publishFacebook(account, post) {
  const token = account.access_token;
  let result;
  // Switch on: only a Reel can carry the label, so anything else stops here, before sending.
  if (account.ai && !(post.media_file && post.media_type === 'video' && await isReelShaped(post.media_file))) {
    throw aiStop(FB_NO_AI);
  }
  if (!post.media_file) {
    result = await call('POST', `${account.external_id}/feed`, { message: post.caption, access_token: token });
  } else if (post.media_type === 'image') {
    const form = new FormData();
    form.set('access_token', token);
    form.set('caption', post.caption);
    form.set('source', await fileBlob(post.media_file), post.media_file);
    result = await call('POST', `${account.external_id}/photos`, {}, { body: form });
  } else if (await isReelShaped(post.media_file)) {
    result = await publishFacebookReel(account, post);
  } else {
    const form = new FormData();
    form.set('access_token', token);
    form.set('description', post.caption);
    form.set('source', await fileBlob(post.media_file), post.media_file);
    result = await call('POST', `${account.external_id}/videos`, {}, { body: form, base: config.graphVideoBase });
  }
  const id = result.post_id || result.id;
  let permalink = null;
  try {
    permalink = (await call('GET', id, { fields: 'permalink_url', access_token: token })).permalink_url || null;
    // Reels come back as "/reel/123/" without the site; make it a full link.
    if (permalink && permalink.startsWith('/')) permalink = `https://www.facebook.com${permalink}`;
  } catch { /* video posts may not expose this right away */ }
  return { id, permalink };
}

// Tall (9:16) videos of 3 to 90 seconds go up through Facebook's own Reels upload, so the
// Page gets a real Reel that plays full screen in everyone's feed. Wide or long videos stay
// regular Page videos.
async function isReelShaped(file) {
  try {
    const info = await require('./clipper').probe(path.join(config.mediaDir, file));
    return Boolean(info && info.height > info.width && info.duration >= 3 && info.duration <= 90);
  } catch {
    return false;
  }
}

async function publishFacebookReel(account, post) {
  const token = account.access_token;
  const pageId = account.external_id;
  // Nothing shows on the Page until the last step ("finish"), so a failure before it is safe to retry.
  const start = await call('POST', `${pageId}/video_reels`, { upload_phase: 'start', access_token: token });
  const buf = await fs.promises.readFile(path.join(config.mediaDir, post.media_file));
  const uri = start.upload_url || `${config.igUploadBase}/video-upload/${config.graphVersion}/${start.video_id}`;
  let res;
  try {
    res = await fetch(uri, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(buf.length) }, body: buf });
  } catch (e) {
    throw new GraphError(`Could not send the reel to Facebook: ${e.message}`, { safeToRetry: true }); // nothing shows until "finish"
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || data.success === false) {
    const err = data.error || data.debug_info || {};
    throw new GraphError(`Facebook didn't accept the reel upload: ${err.message || `HTTP ${res.status}`}`, { code: err.code });
  }
  // Meta's Page video_reels docs: publishing details (description, title, is_ai_generated) go in
  // the "finish" step, which is also the step that publishes. Refused here = nothing posted.
  const done = await call('POST', `${pageId}/video_reels`, {
    upload_phase: 'finish', video_id: start.video_id, video_state: 'PUBLISHED', description: post.caption, ...aiInfo(account, post), access_token: token,
  }).catch((e) => { throw aiRefused(e, account, post); });
  if (done.success === false) throw new GraphError('Facebook did not publish the reel.');
  const id = done.post_id || start.video_id;
  // Second guarantee: also set the label on the Page post itself. The reel is already live, so a
  // refusal here is only logged (failing now would make the scheduler post it twice).
  if (wantsAi(account, post)) {
    await labelFacebookPost(account, id).catch((e) => console.error(`[ai-label] reel ${id} is live, but the extra label step was refused: ${e.message}`));
  }
  return { id };
}

// Adds the Made with AI label to a Facebook Page post that is already live: is_ai_generated on
// POST /{page-post-id} (Graph API v27.0 and newer, so this one call names that version).
// id is what the scheduler saved: a Page post id (PAGE_POST) or, for some reels, the video id,
// which is turned into its Page post id first. Returns the Page post id that was labeled.
const AI_EDIT_VERSION = 'v27.0';
async function labelFacebookPost(account, id) {
  const token = account.access_token;
  let postId = String(id || '');
  if (!postId) throw new GraphError('This post has no Facebook id saved.');
  if (!postId.includes('_')) {
    try {
      const v = await call('GET', postId, { fields: 'post_id', access_token: token }, { version: AI_EDIT_VERSION });
      if (v.post_id) postId = String(v.post_id);
    } catch { /* not a video id, or Facebook won't say: use the Page id form below */ }
    if (!postId.includes('_')) postId = `${account.external_id}_${postId}`;
  }
  const r = await call('POST', postId, { is_ai_generated: 'true', access_token: token }, { version: AI_EDIT_VERSION });
  if (r && r.success === false) throw new GraphError('Facebook did not add the Made with AI label.');
  return postId;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reachable(url) {
  if (process.env.SKIP_MEDIA_CHECK) return true;
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
    return res.ok;
  } catch { return false; }
}

// Instagram can't take a file upload for photos: it downloads them from a link. The Mac's own
// public link (a quick tunnel) is what made posts fail with "unknown error (code 1)", so instead
// the photo is first uploaded to the linked Facebook Page as a hidden, unpublished photo (it never
// shows on the Page), and Instagram downloads it from Facebook's servers. It's removed afterwards.
async function hostOnFacebook(token, file) {
  const page = await call('GET', 'me', { fields: 'id', access_token: token });
  const form = new FormData();
  form.set('access_token', token);
  form.set('published', 'false');
  form.set('source', await fileBlob(file), file);
  const photo = await call('POST', `${page.id}/photos`, {}, { body: form });
  const info = await call('GET', photo.id, { fields: 'images', access_token: token });
  const best = (info.images || []).slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0];
  if (!best || !best.source) throw new GraphError('Facebook did not return a link for the uploaded photo.');
  return { url: best.source, remove: () => call('DELETE', photo.id, { access_token: token }).catch(() => {}) };
}

// Videos are sent straight to Instagram ("resumable upload"), so nothing has to be downloaded
// from this Mac either.
async function uploadReel(account, post) {
  const token = account.access_token;
  const container = await call('POST', `${account.external_id}/media`, { media_type: 'REELS', upload_type: 'resumable', caption: post.caption, ...aiInfo(account, post), access_token: token })
    .catch((e) => { throw aiRefused(e, account, post); });
  const buf = await fs.promises.readFile(path.join(config.mediaDir, post.media_file));
  const uri = container.uri || `${config.igUploadBase}/ig-api-upload/${config.graphVersion}/${container.id}`;
  let res;
  try {
    res = await fetch(uri, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(buf.length) }, body: buf });
  } catch (e) {
    throw new GraphError(`Could not send the video to Instagram: ${e.message}`); // nothing is posted until media_publish
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || data.success === false) {
    const err = data.error || data.debug_info || {};
    throw new GraphError(`Instagram didn't accept the video upload: ${err.message || `HTTP ${res.status}`}`, { code: err.code });
  }
  return container;
}

async function publishInstagram(account, post, { pollMs = 5000, maxPolls = 60 } = {}) {
  if (!post.media_file) throw new GraphError('Instagram posts need a photo or video.');
  const token = account.access_token;
  let container, hosted = null;

  if (post.media_type === 'image') {
    let imageUrl;
    try {
      hosted = await hostOnFacebook(token, post.media_file);
      imageUrl = hosted.url;
    } catch (e) {
      // Fall back to the Mac's public link.
      console.error(`[instagram] couldn't stage the photo on Facebook (${e.message}); using this Mac's link instead`);
      imageUrl = await macLink(post.media_file);
    }
    container = await call('POST', `${account.external_id}/media`, { caption: post.caption, image_url: imageUrl, ...aiInfo(account, post), access_token: token })
      .catch(async (e) => { if (hosted) await hosted.remove(); throw aiRefused(e, account, post); });
  } else {
    try {
      container = await uploadReel(account, post);
    } catch (e) {
      if (e.aiLabel || e.code === 190 || e.code === 10 || (e.code >= 200 && e.code < 300)) throw e;
      console.error(`[instagram] direct video upload failed (${e.message}); using this Mac's link instead`);
      container = await call('POST', `${account.external_id}/media`, { caption: post.caption, media_type: 'REELS', video_url: await macLink(post.media_file), ...aiInfo(account, post), access_token: token })
        .catch((e2) => { throw aiRefused(e2, account, post); });
    }
  }

  try {
    // Media has to finish processing on Instagram's side before it can be published.
    for (let i = 0; i < maxPolls; i++) {
      const s = await call('GET', container.id, { fields: 'status_code,status', access_token: token });
      if (s.status_code === 'FINISHED') break;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') {
        throw new GraphError(`Instagram couldn't process the media: ${s.status || s.status_code}`);
      }
      if (i === maxPolls - 1) throw new GraphError('Timed out waiting for Instagram to process the media.');
      await sleep(pollMs);
    }
    const published = await call('POST', `${account.external_id}/media_publish`, { creation_id: container.id, access_token: token });
    let permalink = null;
    try {
      permalink = (await call('GET', published.id, { fields: 'permalink', access_token: token })).permalink || null;
    } catch { /* not critical */ }
    return { id: published.id, permalink };
  } finally {
    if (hosted) await hosted.remove();
  }
}

// The old way: Instagram downloads the file from this Mac's public link.
async function macLink(file) {
  if (!/^https:\/\//.test(config.publicBaseUrl)) {
    throw new GraphError('Instagram needs PUBLIC_BASE_URL to be a public https address so it can download your media.');
  }
  const url = mediaPublicUrl(file);
  if (!(await reachable(url))) {
    throw new GraphError("Instagram can't reach your Mac's public link right now, so it couldn't download the media. Will try again.");
  }
  return url;
}

// Quick check that a Facebook/Instagram connection still works (used for the heads-up check).
async function tokenWorks(account) {
  try {
    await call('GET', 'me', { fields: 'id', access_token: account.access_token });
    return { ok: true };
  } catch (e) {
    // Only a clear "signed out / no permission" answer counts; a network blip isn't a problem.
    return { ok: !(e.code === 190 || e.code === 10 || (e.code >= 200 && e.code < 300)), error: e.message };
  }
}

// After a dropped connection: did the post go out anyway? Looks at the account's newest posts
// for one made since `since` with the same words. Returns { found: { id, permalink } },
// { notFound: true }, or { unknown: reason } when Facebook won't let us look (then nothing is retried).
async function findPublished(account, post, since) {
  const from = Date.parse(since) - 2 * 60e3;
  const same = (text) => String(text || '').trim() === String(post.caption || '').trim();
  const fresh = (t) => Date.parse(t) >= from;
  const lists = account.platform === 'instagram'
    ? [[`${account.external_id}/media`, 'id,caption,timestamp,permalink', 'caption', 'timestamp', 'permalink']]
    : [[`${account.external_id}/published_posts`, 'id,message,created_time,permalink_url', 'message', 'created_time', 'permalink_url'],
      [`${account.external_id}/videos`, 'id,description,created_time,permalink_url', 'description', 'created_time', 'permalink_url']];
  let looked = 0, why = '';
  for (const [p, fields, text, time, link] of lists) {
    try {
      const r = await call('GET', p, { fields, limit: 25, access_token: account.access_token });
      looked++;
      const hit = (r.data || []).find((x) => fresh(x[time]) && same(x[text]));
      if (hit) {
        let permalink = hit[link] || null;
        if (permalink && permalink.startsWith('/')) permalink = `https://www.facebook.com${permalink}`;
        return { found: { id: hit.id, permalink } };
      }
    } catch (e) { why = e.message; }
  }
  return looked ? { notFound: true } : { unknown: why || 'Facebook did not let Viral Post look at the posts.' };
}

// Account check (green/red light): asks Facebook whether this account's sign-in still works and
// when it runs out. Page sign-ins usually never expire, but their "data access" runs out about
// 90 days after you last connected; then you have to Reconnect. The sign-in itself is never shown.
async function tokenInfo(account) {
  if (!config.metaAppId || !config.metaAppSecret) {
    const w = await tokenWorks(account);
    return { valid: w.ok, error: w.ok ? null : w.error, expiresAt: null };
  }
  const d = (await call('GET', 'debug_token', { input_token: account.access_token, access_token: `${config.metaAppId}|${config.metaAppSecret}` })).data || {};
  const secs = [d.expires_at, d.data_access_expires_at].map(Number).filter((n) => n > 0);
  return {
    valid: Boolean(d.is_valid),
    error: d.is_valid ? null : (d.error && d.error.message) || 'Facebook says this sign-in no longer works.',
    expiresAt: secs.length ? new Date(Math.min(...secs) * 1000).toISOString() : null,
  };
}

// ---------- Stats ----------

async function facebookPostStats(account, postId) {
  // Regular posts have reactions; reels/videos only have likes. Comments need an extra
  // permission on some Pages, so fall back to fewer fields instead of failing.
  const attempts = [
    'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares',
    'reactions.summary(total_count).limit(0),shares',
    'likes.summary(true).limit(0),comments.summary(true).limit(0)',
    'likes.summary(true).limit(0)',
  ];
  let lastErr;
  for (const fields of attempts) {
    try {
      const d = await call('GET', postId, { fields, access_token: account.access_token });
      return {
        likes: (d.reactions || d.likes)?.summary?.total_count ?? null,
        comments: d.comments?.summary?.total_count ?? null,
        shares: d.shares?.count ?? (fields.includes('shares') ? 0 : null),
        views: await facebookViews(account, postId),
      };
    } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

// Facebook renamed its "how many people saw it" numbers over the years. Try the current name
// first and remember which one this Page answers to. Never fails: no number is just null.
const FB_VIEW_METRICS = ['post_media_view', 'post_video_views', 'post_impressions'];
let fbViewMetric = null;
async function facebookViews(account, postId) {
  const list = fbViewMetric ? [fbViewMetric, ...FB_VIEW_METRICS.filter((m) => m !== fbViewMetric)] : FB_VIEW_METRICS;
  for (const metric of list) {
    try {
      const ins = await call('GET', `${postId}/insights`, { metric, access_token: account.access_token });
      const row = ins.data?.[0];
      const v = row?.values?.[0]?.value ?? row?.total_value?.value;
      if (typeof v === 'number') { fbViewMetric = metric; return v; }
    } catch { /* this metric isn't available for this post type */ }
  }
  return null;
}

// ---------- Comments (who commented and what they said) ----------

const COMMENT_LIMIT = 50;
const noPermission = (e) => e && (e.code === 10 || (e.code >= 200 && e.code < 300));

async function facebookComments(account, postId) {
  // Facebook only shares a commenter's name with apps allowed to read Page user content;
  // without it the comments still come back, just unnamed.
  const base = 'id,message,created_time,like_count,comment_count,attachment{type,media{image{src}}}';
  const shape = (c) => ({
    id: c.id,
    name: c.from?.name || null,
    picture: c.from?.picture?.data?.url || null,
    text: c.message || (c.attachment ? '(photo or sticker)' : ''),
    time: c.created_time,
    likes: c.like_count ?? 0,
    replies: (c.comments?.data || []).map(shape),
  });
  let lastErr;
  for (const fields of [`${base},from{id,name,picture},comments.limit(10){id,message,created_time,like_count,from{id,name,picture}}`, base]) {
    try {
      const d = await call('GET', `${postId}/comments`, { fields, filter: 'toplevel', order: 'reverse_chronological', limit: COMMENT_LIMIT, access_token: account.access_token });
      const comments = (d.data || []).map(shape);
      return { comments, namesHidden: comments.length > 0 && comments.every((c) => !c.name), more: Boolean(d.paging?.next) };
    } catch (e) { lastErr = e; }
  }
  if (noPermission(lastErr)) return { comments: [], needsReconnect: true };
  throw lastErr;
}

async function instagramComments(account, mediaId) {
  try {
    const d = await call('GET', `${mediaId}/comments`, {
      fields: 'id,text,username,timestamp,like_count,replies{id,text,username,timestamp,like_count}',
      limit: COMMENT_LIMIT, access_token: account.access_token,
    });
    const shape = (c) => ({ id: c.id, name: c.username ? `@${c.username}` : null, username: c.username || null, text: c.text || '', time: c.timestamp, likes: c.like_count ?? 0, replies: (c.replies?.data || []).map(shape) });
    // Instagram lists oldest first; newest first is easier to read.
    const comments = (d.data || []).map(shape).sort((a, b) => String(b.time).localeCompare(String(a.time)));
    return { comments, more: Boolean(d.paging?.next) };
  } catch (e) {
    if (noPermission(e)) return { comments: [], needsReconnect: true };
    throw e;
  }
}

async function instagramPostStats(account, mediaId) {
  const d = await call('GET', mediaId, { fields: 'like_count,comments_count', access_token: account.access_token });
  let views = null;
  try {
    const ins = await call('GET', `${mediaId}/insights`, { metric: 'views', access_token: account.access_token });
    views = ins.data?.[0]?.values?.[0]?.value ?? ins.data?.[0]?.total_value?.value ?? null;
  } catch { /* insights aren't available for every media type */ }
  return { likes: d.like_count ?? null, comments: d.comments_count ?? null, shares: null, views };
}

async function followerCount(account) {
  const d = await call('GET', account.external_id, { fields: 'followers_count', access_token: account.access_token });
  return d.followers_count ?? null;
}

module.exports = {
  SCOPES,
  EXTRA_SCOPES,
  scopes,
  call,
  GraphError,
  loginUrl,
  redirectUri,
  connectedAccountsFromCode,
  accountsForUserToken,
  publishFacebook,
  labelFacebookPost,
  isReelShaped,
  aiLabelPlan,
  wantsAi,
  publishInstagram,
  tokenWorks,
  tokenInfo,
  findPublished,
  facebookPostStats,
  instagramPostStats,
  facebookComments,
  instagramComments,
  followerCount,
};
