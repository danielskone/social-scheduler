// Publishes due posts and refreshes stats. Runs inside the web server process.
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const config = require('./config');
const db = require('./db');
const meta = require('./meta');
const media = require('./mediafetch');
const notify = require('./notify');

const youtube = require('./youtube');
const tiktok = require('./tiktok');
const crm = require('../crm/server/crm');
const website = require('../crm/server/website');
const automations = require('../crm/server/automations');
const campaigns = require('../crm/server/campaigns');
const gcal = require('../crm/server/gcal');
const thumbs = require('./thumbs');
const look = require('./look');
const fit = require('./fit');

const publishers = { facebook: meta.publishFacebook, instagram: meta.publishInstagram, youtube: youtube.publishYouTube, tiktok: tiktok.publishTikTok };
const postStats = { facebook: meta.facebookPostStats, instagram: meta.instagramPostStats, youtube: youtube.videoStats, tiktok: tiktok.videoStats };
const followers = { facebook: meta.followerCount, instagram: meta.followerCount, youtube: youtube.subscriberCount, tiktok: tiktok.followerCount };
let running = false;

// A post that fails for a temporary reason (Instagram "unknown error", the Mac's link not
// ready, a busy server) is tried again by itself: after 5, 20 and 60 minutes. Only if it
// still fails does it show as Failed and buzz your phone. It's only retried when we know
// nothing was posted, so a retry can never make a double post.
const RETRY_MINUTES = [5, 20, 60];
// TikTok (until the app is approved) puts each video in your TikTok inbox, and refuses new ones while
// too many are waiting there, or after too many posts in a day. Then the TikTok part waits and is
// tried again every 6 hours, for up to 3 days, instead of failing right away. Your phone gets one
// buzz telling you to clear the TikTok inbox. Nothing was uploaded, so it can't post twice.
const TIKTOK_WAIT_HOURS = 6;
const TIKTOK_MAX_WAITS = 12; // 12 x 6 hours = 3 days
const whenText = (d) => d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function retryable(err, platform) {
  if (err.safeToRetry === false) return false;
  if (err.safeToRetry === true) return true; // Facebook/Instagram said no; nothing was posted
  // Downloading the media for an imported post failed before anything was sent.
  return err.stage === 'media';
}

// Posts for the same account never go out at the same time: each one waits until at least
// this many minutes after that account's last post (POST_SPACING_MINUTES=0 turns it off).
const spacingMin = () => Math.max(0, Number(process.env.POST_SPACING_MINUTES ?? 15) || 0);
// Video uploads (any account) go at least this many minutes apart, so the Mac's upload isn't
// shared by two big videos at once (VIDEO_GAP_MINUTES=0 turns it off).
const videoGapMin = () => Math.max(0, Number(process.env.VIDEO_GAP_MINUTES ?? 5) || 0);
const getState = db.prepare('SELECT value FROM app_state WHERE key=?');
const setState = db.prepare('INSERT INTO app_state (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
// Facebook/Instagram dropped the connection after the post was sent: wait, check the account
// for the post, and only send again (to that account only) if it isn't there. Up to 3 times.
const DROPPED_WAIT_MIN = 15;
const DROPPED_MAX = 3;

async function publishDue(now = new Date()) {
  if (running) return; // don't overlap if a slow video upload is still going
  running = true;
  try {
    const due = db.prepare(`
      SELECT t.id AS target_id, t.account_id AS target_account, t.verify_since, p.*, a.platform, a.external_id, a.access_token, a.name AS account_name, a.username AS account_username, a.ai AS account_ai
      FROM post_targets t
      JOIN posts p ON p.id = t.post_id
      JOIN accounts a ON a.id = t.account_id
      WHERE t.status = 'scheduled' AND t.held_at IS NULL AND p.scheduled_at <= ? AND (t.retry_at IS NULL OR t.retry_at <= ?)
      ORDER BY p.scheduled_at`).all(now.toISOString(), now.toISOString());
    const results = [];
    const tiktokFull = new Map(); // account id -> TikTok's "come back later" error, for this run
    const lastPost = db.prepare(`SELECT MAX(published_at) AS at FROM post_targets WHERE account_id=? AND status='published'`);

    for (const row of due) {
      if (spacingMin()) {
        const last = lastPost.get(row.target_account)?.at;
        const next = last ? new Date(new Date(last).getTime() + spacingMin() * 60e3) : null;
        if (next && next > now) { // this account just posted: send this one a little later
          db.prepare(`UPDATE post_targets SET retry_at=? WHERE id=?`).run(next.toISOString(), row.target_id);
          console.log(`[publish] post ${row.id} -> ${row.platform} ${row.account_name}: spaced out, going at ${next.toISOString()}`);
          continue;
        }
      }
      if (row.media_type === 'video' && videoGapMin()) {
        const last = Date.parse(getState.get('last_video_upload')?.value || '');
        const next = isNaN(last) ? null : new Date(last + videoGapMin() * 60e3);
        if (next && next > now) { // another video was just uploaded: this one goes a few minutes later
          db.prepare(`UPDATE post_targets SET retry_at=? WHERE id=?`).run(next.toISOString(), row.target_id);
          console.log(`[publish] post ${row.id} -> ${row.platform} ${row.account_name}: waiting ${videoGapMin()} min after the last video upload, going at ${next.toISOString()}`);
          continue;
        }
      }
      // Hollywood look / words removed: post the finished copy. If it's still being made, wait a little.
      let finished = look.mediaFor(row, now);
      if (finished.wait) { // not finished yet (e.g. "Post now"): finish it right here, then post
        await look.prepare(row);
        finished = look.mediaFor(row, now);
      }
      if (finished.wait) {
        db.prepare(`UPDATE post_targets SET retry_at=? WHERE id=?`).run(new Date(now.getTime() + 60e3).toISOString(), row.target_id);
        console.log(`[publish] post ${row.id} -> ${row.platform}: waiting for its Hollywood look to finish`);
        look.work().catch(() => {});
        continue;
      }
      row.media_file = finished.file;
      if (tiktokFull.has(row.target_account)) { // TikTok just said it's full: don't knock again this run
        holdTikTok(row, tiktokFull.get(row.target_account), now, false);
        continue;
      }
      const account = { platform: row.platform, external_id: row.external_id, access_token: row.access_token, username: row.account_username, ai: Boolean(row.account_ai) };
      if (row.verify_since) { // the last try lost its connection: did it post anyway?
        const seen = await meta.findPublished(account, row, row.verify_since).catch((e) => ({ unknown: e.message }));
        if (seen.found) {
          db.prepare(`UPDATE post_targets SET status='published', external_post_id=?, permalink=?, published_at=?, retry_at=NULL, verify_since=NULL, error=NULL WHERE id=?`)
            .run(seen.found.id, seen.found.permalink, row.verify_since, row.target_id);
          console.log(`[publish] post ${row.id} -> ${row.platform} ${row.account_name}: it did post after the dropped connection (${seen.found.id}); not sending again`);
          results.push({ postId: row.id, caption: row.caption, platform: row.platform, account: row.account_name, ok: true });
          continue;
        }
        if (seen.unknown) {
          db.prepare(`UPDATE post_targets SET status='failed', retry_at=NULL, verify_since=NULL, error=? WHERE id=?`)
            .run(`${row.platform === 'instagram' ? 'Instagram' : 'Facebook'} dropped the connection while posting, and Viral Post could not check if it went out (${seen.unknown}). Look at the account first. If it is not there, tap Try again.`, row.target_id);
          results.push({ postId: row.id, caption: row.caption, platform: row.platform, account: row.account_name, ok: false, error: 'Dropped connection; check the account before trying again.' });
          continue;
        }
        db.prepare('UPDATE post_targets SET verify_since=NULL WHERE id=?').run(row.target_id); // not there: send it again
      }
      db.prepare(`UPDATE post_targets SET status='publishing', error=NULL WHERE id=?`).run(row.target_id);
      const startedAt = new Date().toISOString();
      if (row.media_type === 'video') setState.run('last_video_upload', now.toISOString());
      try {
        if (row.media_source_url && !row.media_file) {
          row.media_file = await media.ensureMedia(row.id).catch((e) => { throw Object.assign(e, { stage: 'media' }); });
        }
        // Fit each app: the right shape for this app (Instagram photo sizes, tall videos for Reels and TikTok).
        row.media_file = await fit.fileFor(row.platform, row);
        const res = await publishers[row.platform](account, row);
        db.prepare(`UPDATE post_targets SET status='published', external_post_id=?, permalink=?, published_at=?, retry_at=NULL WHERE id=?`)
          .run(res.id, res.permalink, new Date().toISOString(), row.target_id);
        // The 5 minutes count from when this upload finished.
        if (row.media_type === 'video') setState.run('last_video_upload', new Date(Math.max(now.getTime(), Date.now())).toISOString());
        console.log(`[publish] post ${row.id} -> ${row.platform} ${row.account_name}: ${res.id}`);
        results.push({ postId: row.id, caption: row.caption, platform: row.platform, account: row.account_name, ok: true, note: res.note || null });
      } catch (err) {
        const why = err.cause ? `${err.message} (${[err.cause.code, err.cause.message].filter(Boolean).join(': ')})` : String(err.message || err);
        if (row.media_type === 'video') setState.run('last_video_upload', new Date(Math.max(now.getTime(), Date.now())).toISOString());
        const tries = db.prepare('SELECT attempts FROM post_targets WHERE id=?').get(row.target_id).attempts;
        if ((row.platform === 'facebook' || row.platform === 'instagram') && err.dropped && tries < DROPPED_MAX) {
          const at = new Date(now.getTime() + DROPPED_WAIT_MIN * 60e3);
          db.prepare(`UPDATE post_targets SET status='scheduled', attempts=attempts+1, retry_at=?, verify_since=?, error=? WHERE id=?`)
            .run(at.toISOString(), startedAt, `${row.platform === 'instagram' ? 'Instagram' : 'Facebook'} dropped the connection. At ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} Viral Post checks that it did not post, and only sends it again if it did not. Last error: ${why}`, row.target_id);
          console.error(`[publish] post ${row.id} -> ${row.platform} dropped connection; will check and maybe retry at ${at.toISOString()}`);
          continue;
        }
        if (row.platform === 'tiktok' && err.tiktokWait && tries < TIKTOK_MAX_WAITS) {
          tiktokFull.set(row.target_account, err);
          holdTikTok(row, err, now, true);
          continue;
        }
        if (row.platform !== 'youtube' && row.platform !== 'tiktok' && tries < RETRY_MINUTES.length && retryable(err, row.platform)) {
          const at = new Date(now.getTime() + RETRY_MINUTES[tries] * 60e3);
          db.prepare(`UPDATE post_targets SET status='scheduled', attempts=attempts+1, retry_at=?, error=? WHERE id=?`)
            .run(at.toISOString(), `Trying again at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (try ${tries + 2} of ${RETRY_MINUTES.length + 1}). Last error: ${why}`, row.target_id);
          console.error(`[publish] post ${row.id} -> ${row.platform} will retry in ${RETRY_MINUTES[tries]} min: ${err.message}`);
          continue; // no phone alert yet
        }
        db.prepare(`UPDATE post_targets SET status='failed', error=?, retry_at=NULL WHERE id=?`).run(tries ? `${why} (tried ${tries + 1} times)` : why, row.target_id);
        console.error(`[publish] post ${row.id} -> ${row.platform} failed: ${err.message}`);
        results.push({ postId: row.id, caption: row.caption, platform: row.platform, account: row.account_name, ok: false, error: String(err.message || err) });
      }
    }
    await notify.postResults(results);
  } finally {
    running = false;
  }
}

function holdTikTok(row, err, now, alert) {
  const tries = db.prepare('SELECT attempts FROM post_targets WHERE id=?').get(row.target_id).attempts;
  if (tries >= TIKTOK_MAX_WAITS) { // waited 3 days already: give up and show it as failed
    db.prepare(`UPDATE post_targets SET status='failed', error=?, retry_at=NULL WHERE id=?`)
      .run(`${err.message} (waited 3 days; clear the TikTok inbox, then click Retry)`, row.target_id);
    return;
  }
  const at = new Date(now.getTime() + TIKTOK_WAIT_HOURS * 3600e3);
  db.prepare(`UPDATE post_targets SET status='scheduled', attempts=attempts+1, retry_at=?, error=? WHERE id=?`)
    .run(at.toISOString(), `Waiting on TikTok. ${err.message} Viral Post will try again by itself ${whenText(at)}.`, row.target_id);
  console.error(`[publish] post ${row.id} -> tiktok waiting until ${at.toISOString()}: ${err.message}`);
  if (alert && tries === 0) {
    notify.send('TikTok inbox is full', `"${String(row.caption || '').slice(0, 60)}" is waiting.\n${err.message}\nViral Post will try again ${whenText(at)}.`,
      { priority: 'high', tags: 'point_right' }).catch(() => {});
  }
}

// Heads-up check: looks at the posts coming up in the next 3 hours and buzzes your phone early if
// one of them is going to fail (picture missing, Facebook/Instagram signed out), so there is time
// to fix it before it's due. Each problem is only reported once.
const warned = new Set();
async function headsUp(now = new Date()) {
  const soon = new Date(now.getTime() + 3 * 3600e3).toISOString();
  const rows = db.prepare(`
    SELECT t.id AS target_id, p.id AS post_id, p.caption, p.scheduled_at, p.media_file, p.media_source_url, p.media_type,
           a.id AS account_id, a.platform, a.access_token, a.name AS account_name, a.ai AS account_ai
    FROM post_targets t JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id
    WHERE t.status = 'scheduled' AND t.held_at IS NULL AND p.scheduled_at <= ? ORDER BY p.scheduled_at`).all(soon);
  const tokenOk = new Map();
  const problems = [];
  for (const r of rows) {
    if (warned.has(r.target_id)) continue;
    let problem = null;
    if (r.media_file && !fs.existsSync(path.join(config.mediaDir, r.media_file))) problem = 'its picture/video file is missing';
    else if (!r.media_file && r.media_source_url) {
      try { await media.ensureMedia(r.post_id); } catch (e) { problem = `its picture/video couldn't be downloaded (${e.message})`; }
    }
    if (!problem && (r.platform === 'facebook' || r.platform === 'instagram')) {
      if (!tokenOk.has(r.account_id)) tokenOk.set(r.account_id, await meta.tokenWorks(r));
      if (!tokenOk.get(r.account_id).ok) problem = `${r.account_name} needs to be reconnected (Accounts page)`;
    }
    // Made with AI switch on: Facebook only takes the label on Reels, so anything else will stop.
    if (!problem && r.platform === 'facebook' && r.account_ai && (r.media_file || !r.media_source_url)) {
      const reel = r.media_file && r.media_type === 'video' && await meta.isReelShaped(r.media_file);
      if (!reel) problem = 'it will stop: Facebook only takes the Made with AI label on tall videos of 3 to 90 seconds';
    }
    if (problem) {
      warned.add(r.target_id);
      const when = new Date(r.scheduled_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: process.env.BOOKING_TIMEZONE || 'America/New_York' });
      problems.push(`${when} ${r.platform} "${String(r.caption || '').slice(0, 40)}": ${problem}`);
    }
  }
  if (problems.length) {
    await notify.send('Heads up: fix before it posts', problems.join('\n'), { priority: 'high', tags: 'warning' }).catch(() => {});
  }
  return problems;
}

async function refreshStats({ days = 30 } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  await linkTikTokInbox(since).catch((e) => console.error(`[stats] tiktok link: ${e.message}`));
  await syncTikTokVideos(Math.max(days, 90)).catch((e) => console.error(`[stats] tiktok videos: ${e.message}`));
  const rows = db.prepare(`
    SELECT t.id, t.external_post_id, a.platform, a.external_id, a.access_token, a.username
    FROM post_targets t JOIN accounts a ON a.id = t.account_id
    WHERE t.status='published' AND t.published_at >= ?`).all(since);
  for (const r of rows) {
    try {
      const s = await postStats[r.platform](r, r.external_post_id);
      db.prepare(`UPDATE post_targets SET likes=?, comments=?, shares=?, views=?, stats_updated_at=? WHERE id=?`)
        .run(s.likes, s.comments, s.shares, s.views, new Date().toISOString(), r.id);
    } catch (err) {
      console.error(`[stats] target ${r.id}: ${err.message}`);
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const a of db.prepare('SELECT * FROM accounts').all()) {
    try {
      const n = await followers[a.platform](a);
      if (n != null) {
        db.prepare(`INSERT INTO follower_snapshots (account_id, followers, taken_on) VALUES (?,?,?)
                    ON CONFLICT(account_id, taken_on) DO UPDATE SET followers=excluded.followers`).run(a.id, n, today);
      }
    } catch (err) {
      console.error(`[stats] followers for ${a.name}: ${err.message}`);
    }
  }
}

// TikTok inbox posts only know a temporary publish id, so their stats stay at zero.
// Find the real videos in the account's video list and link them.
async function linkTikTokInbox(since) {
  const rows = db.prepare(`
    SELECT t.id, t.account_id, t.external_post_id, t.published_at, p.caption, a.external_id, a.access_token, a.username
    FROM post_targets t JOIN posts p ON p.id = t.post_id JOIN accounts a ON a.id = t.account_id
    WHERE a.platform='tiktok' AND t.status='published' AND t.published_at >= ?`).all(since);
  const byAcct = new Map();
  for (const r of rows) (byAcct.get(r.account_id) || byAcct.set(r.account_id, []).get(r.account_id)).push(r);
  for (const list of byAcct.values()) {
    const todo = list.filter((r) => !/^\d+$/.test(String(r.external_post_id || '')));
    if (!todo.length) continue;
    const used = new Set(list.map((r) => String(r.external_post_id)));
    const sentSec = (r) => Math.floor(Date.parse(r.published_at) / 1000);
    const from = Math.min(...todo.map(sentSec)) - 600;
    const videos = (await tiktok.listVideos(todo[0], from)).filter((v) => !used.has(String(v.id)));
    const links = tiktok.matchInbox(todo.map((r) => ({ ...r, sentSec: sentSec(r) })), videos);
    for (const { target, video } of links) {
      db.prepare('UPDATE post_targets SET external_post_id=?, permalink=? WHERE id=?')
        .run(String(video.id), video.share_url || null, target.id);
    }
    if (links.length) console.log(`[stats] linked ${links.length} TikTok inbox post(s) to their videos`);
  }
}

// Every video on each TikTok account (last 90 days), with its numbers. Videos Viral Post posted
// are already in post_targets; the rest (posted by hand in the TikTok app, or inbox drafts we
// could not match) are kept in tiktok_videos so Analytics shows the account's real numbers.
async function syncTikTokVideos(days = 90) {
  const sinceSec = Math.floor((Date.now() - days * 864e5) / 1000);
  const now = new Date().toISOString();
  for (const a of db.prepare(`SELECT * FROM accounts WHERE platform='tiktok'`).all()) {
    let videos;
    try { videos = await tiktok.listVideos(a, sinceSec, { maxPages: 15 }); } catch (e) { console.error(`[stats] tiktok videos for ${a.name}: ${e.message}`); continue; }
    const ours = new Set(db.prepare(`SELECT external_post_id FROM post_targets WHERE account_id=? AND external_post_id IS NOT NULL`).all(a.id).map((r) => String(r.external_post_id)));
    const upsert = db.prepare(`INSERT INTO tiktok_videos (account_id, video_id, created_at, caption, share_url, cover_url, likes, comments, shares, views, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id, video_id) DO UPDATE SET caption=excluded.caption, share_url=excluded.share_url,
      cover_url=excluded.cover_url, likes=excluded.likes, comments=excluded.comments, shares=excluded.shares, views=excluded.views, updated_at=excluded.updated_at`);
    for (const v of videos) {
      const id = String(v.id);
      if (ours.has(id)) continue;
      upsert.run(a.id, id, new Date(v.create_time * 1000).toISOString(), String(v.video_description || v.title || '').trim() || null,
        v.share_url || null, v.cover_image_url || null, v.like_count ?? null, v.comment_count ?? null, v.share_count ?? null, v.view_count ?? null, now);
    }
    // A video that later got linked to one of our posts is counted there, not twice.
    db.prepare(`DELETE FROM tiktok_videos WHERE account_id=? AND video_id IN (SELECT external_post_id FROM post_targets WHERE account_id=?)`).run(a.id, a.id);
  }
}

function start() {
  // A post left "publishing" after a crash may or may not have gone out, so flag it
  // rather than retrying and risking a double post.
  db.prepare(`UPDATE post_targets SET status='failed', error='App restarted while publishing. Check the platform, then retry if it did not post.' WHERE status='publishing'`).run();
  // Missed posts (Mac asleep / app closed at their time) wait for your OK first; see missed.js.
  cron.schedule('* * * * *', () => {
    try { require('./missed').tick(); } catch (e) { console.error('[missed]', e.message); }
    publishDue().catch((e) => console.error(e));
  });
  // Account check: a green or red light per account, and a phone warning before a sign-in runs out.
  cron.schedule('37 */6 * * *', () => require('./health').checkAll({ alert: true }).catch((e) => console.error('[health]', e.message)));
  setTimeout(() => require('./health').checkAll({ alert: true }).catch(() => {}), 90e3).unref();
  cron.schedule('*/2 * * * *', () => media.prefetch().then(() => thumbs.warm(db)).catch((e) => console.error(e)));
  // Hollywood look: make the finished photos and videos for upcoming posts ahead of time.
  cron.schedule('* * * * *', () => look.work().catch((e) => console.error(e)));
  cron.schedule('25 4 * * *', () => { try { look.cleanUp(); fit.cleanUp(); } catch (e) { console.error(e); } });
  // Fit each app: make the right-shaped copies for posts going out in the next hour.
  cron.schedule('*/2 * * * *', () => fit.work().catch((e) => console.error(e)));
  cron.schedule('7-59/15 * * * *', () => headsUp().catch((e) => console.error(e)));
  cron.schedule('17 */3 * * *', () => refreshStats().catch((e) => console.error(e)));
}

// Viral Touch CRM's background work (its own program on the Mac; see src/apps.js).
function startCrm() {
  // Contacts: one phone alert at 8am (Eastern unless BOOKING_TIMEZONE says otherwise) with today's appointments, tasks and follow-ups.
  cron.schedule('0 8 * * *', () => crm.sendFollowUpReminder().catch((e) => console.error(e)), { timezone: process.env.BOOKING_TIMEZONE || 'America/New_York' });
  // Website sign-ups (e.g. viralattraction.com) -> Contacts, every 2 minutes.
  cron.schedule('1-59/2 * * * *', () => website.check().catch((e) => console.error(e)));
  website.check().catch(() => {});
  // CRM automations: carry on the ones whose "wait" is over.
  cron.schedule('* * * * *', () => { try { automations.runWaiting(); } catch (e) { console.error(e); } });
  // Email campaigns: read opens/clicks from Brevo and mark anyone who unsubscribed as "Do not contact".
  cron.schedule('41 * * * *', () => campaigns.hourly().catch((e) => console.error(e)));
  // Campaigns sent from your own mailbox go out a few at a time (and pick up again after a restart).
  cron.schedule('* * * * *', () => campaigns.runMailboxCampaigns().catch((e) => console.error(e)));
  // Invoices paid online with Stripe get marked paid (checks every 10 minutes, no webhooks needed).
  cron.schedule('*/10 * * * *', () => require('../crm/server/invoices').checkPending().catch((e) => console.error(e)));
  // Monthly payments: ask Stripe for new payments, cancels and failed cards.
  cron.schedule('3,13,23,33,43,53 * * * *', () => require('../crm/server/plans').syncAll().catch((e) => console.error(e)));
  // One friendly reminder to people who started paying and stopped.
  cron.schedule('*/15 * * * *', () => require('../crm/server/checkouts').run().catch((e) => console.error(e)));
  // Conversations: new emails from people in the CRM, every 2 minutes.
  cron.schedule('*/2 * * * *', () => require('../crm/server/inbox').check().catch((e) => console.error(e)));
  // Conversations: new Facebook and Instagram messages on your connected Pages, every 2 minutes.
  cron.schedule('1-59/2 * * * *', () => require('../crm/server/social').check().catch((e) => console.error(e)));
  // Google Calendar bookings (the website's "Book a free call" page) -> Contacts + Appointments.
  cron.schedule('*/5 * * * *', () => gcal.check().catch((e) => console.error(e)));
  gcal.check().catch(() => {});
  // Appointment reminder emails (a set number of hours before), every 15 minutes.
  cron.schedule('3-59/15 * * * *', () => require('../crm/server/booking').sendReminders().catch((e) => console.error(e)));
  // Team tasks: at 7am each person gets one email with their tasks due today or late.
  cron.schedule('0 7 * * *', () => require('../crm/server/tasks').sendDaily().catch((e) => console.error(e)), { timezone: process.env.BOOKING_TIMEZONE || 'America/New_York' });
  // Backups: a full copy every night at 2:30 (the last 14 are kept), and old activity history is cleared.
  cron.schedule('30 2 * * *', () => { require('../crm/server/backups').nightly().catch((e) => console.error(e)); try { require('../crm/server/audit').prune(); } catch (e) { console.error(e); } }, { timezone: process.env.BOOKING_TIMEZONE || 'America/New_York' });
  // Monthly reports: on the 1st at 8am, last month's numbers go to each business that asked for them.
  cron.schedule('0 8 1 * *', () => require('../crm/server/reports').sendMonthly().catch((e) => console.error(e)), { timezone: process.env.BOOKING_TIMEZONE || 'America/New_York' });
}

const isBusy = () => Boolean(db.prepare(`SELECT 1 FROM post_targets WHERE status='publishing' LIMIT 1`).get());

module.exports = { start, startCrm, publishDue, refreshStats, syncTikTokVideos, headsUp, isBusy };
