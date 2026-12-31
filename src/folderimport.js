// Bulk import from a folder on the Mac: a posts.csv file next to the videos it names.
// Calendar > More > "Add posts from my Trinity folder" reads it, shows a preview, and
// "Approve all" schedules everything. Only works on the Mac itself (see localonly.js).
//
// The folder is ~/Movies/Trinity VDOS (IMPORT_FOLDER in .env changes it). posts.csv columns,
// in any order (the first row names them; spelling and capitals don't matter):
//   video file name | accounts | date | time (New York) | Facebook caption | Instagram caption | AI label (yes/no)
// accounts: one or more, split by ; or , or a new line. "NC Northpole" picks every account with
//   that name, "facebook: NC Northpole" or "ig: @ncnorthpole" picks only that app.
// date: 2027-01-05, 1/5/2027 or Jan 5 2027. time: 5:30 PM or 17:30, New York time.
// TikTok and YouTube use the Instagram caption (or the Facebook one if that's empty).
//
// The videos are read straight from the folder (no upload, no file picker, no size limit) and
// linked into Viral Post's media folder, which takes no extra disk space on the same drive.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('./config');
const db = require('./db');
const repeats = require('./repeats');

const folder = () => process.env.IMPORT_FOLDER || path.join(os.homedir(), 'Movies', 'Trinity VDOS');
const CSV_NAME = 'posts.csv';
const TZ = 'America/New_York';
const VIDEO = new Set(['.mp4', '.mov', '.m4v']);
const PHOTO = new Set(['.jpg', '.jpeg', '.png']);
const NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };

// ---------- CSV ----------
// Quoted cells may hold commas, quotes ("") and new lines (captions often have them).
function parseCsv(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const sep = (() => { // Numbers/Excel in some countries save with ; instead of ,
    const first = s.split(/\r?\n/)[0] || '';
    return (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : first.includes('\t') && !first.includes(',') ? '\t' : ',';
  })();
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

const key = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function columns(header) {
  const k = header.map(key);
  const find = (test) => k.findIndex(test);
  return {
    file: find((h) => /video|file|media/.test(h) && !/caption/.test(h)),
    accounts: find((h) => /account|page|where/.test(h)),
    date: find((h) => /date|day/.test(h)),
    time: find((h) => /time/.test(h) && !/date/.test(h)),
    fb: find((h) => /(facebook|^fb)/.test(h)),
    ig: find((h) => /(instagram|^ig|insta)/.test(h)),
    ai: find((h) => /^ai|aigenerated|ailabel|madewithai/.test(h)),
  };
}

// ---------- Dates (New York time) ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function parseDate(text) {
  const t = String(text || '').trim().toLowerCase();
  let m;
  if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return [Number(m[1]), Number(m[2]), Number(m[3])];
  if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) return [Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[1]), Number(m[2])];
  if ((m = t.match(/^(?:[a-z]+,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) {
    const mo = MONTHS.indexOf(m[1]);
    if (mo >= 0) return [Number(m[3]), mo + 1, Number(m[2])];
  }
  return null;
}
function parseTime(text) {
  const t = String(text || '').trim().toLowerCase().replace(/\./g, '');
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3].startsWith('p') ? 12 : 0); } else if (m[2] === undefined) return null;
  if (h > 23 || min > 59) return null;
  return [h, min];
}
function zoneOffsetMs(utcMs, tz = TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(utcMs)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - utcMs;
}
// New York wall clock -> the real moment (handles summer/winter time).
function nyToIso([y, mo, d], [h, min]) {
  const wall = Date.UTC(y, mo - 1, d, h, min);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null; // e.g. Feb 30
  let t = wall - zoneOffsetMs(wall);
  t = wall - zoneOffsetMs(t);
  return new Date(t).toISOString();
}
const nyText = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// ---------- Accounts ----------
const norm = (s) => String(s || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]/g, '');
const PREFIX = { facebook: 'facebook', fb: 'facebook', instagram: 'instagram', ig: 'instagram', insta: 'instagram', tiktok: 'tiktok', tt: 'tiktok', youtube: 'youtube', yt: 'youtube' };
function matchAccounts(cell, all) {
  const found = [], problems = [];
  const parts = String(cell || '').split(/[;,\n|]+/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) problems.push('no accounts given');
  for (const part of parts) {
    const m = part.match(/^([a-z]+)\s*:\s*(.+)$/i);
    const platform = m && PREFIX[m[1].toLowerCase()];
    const name = platform ? m[2] : part;
    const pool = platform ? all.filter((a) => a.platform === platform) : all;
    const hits = pool.filter((a) => norm(a.name) === norm(name) || (a.username && norm(a.username) === norm(name)));
    if (!hits.length) { problems.push(`no connected ${platform ? `${NAMES[platform]} ` : ''}account called "${name}"`); continue; }
    const perApp = {};
    for (const a of hits) (perApp[a.platform] ||= []).push(a);
    for (const [pl, list] of Object.entries(perApp)) {
      if (list.length > 1) { problems.push(`"${name}" matches ${list.length} ${NAMES[pl]} accounts; write it as ${pl}: and the exact name`); continue; }
      if (!found.includes(list[0])) found.push(list[0]);
    }
  }
  return { found, problems };
}

function readYesNo(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t || /^(no|n|false|0|off)$/.test(t)) return { ai: false };
  if (/^(yes|y|true|1|on|ai)$/.test(t)) return { ai: true };
  return { error: `AI label should be yes or no, not "${v}"` };
}

// ---------- Preview ----------
// Reads the folder's posts.csv and checks every row. Nothing is saved.
async function preview({ dir = folder(), now = Date.now() } = {}) {
  const csvPath = path.join(dir, CSV_NAME);
  if (!fs.existsSync(dir)) return { folder: dir, error: `The folder "${dir}" was not found on this Mac.` };
  let text;
  try { text = fs.readFileSync(csvPath, 'utf8'); } catch { return { folder: dir, error: `There is no ${CSV_NAME} in the folder "${dir}".` }; }
  const token = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
  const table = parseCsv(text);
  if (table.length < 2) return { folder: dir, token, error: `${CSV_NAME} has no posts in it (the first row should be the column names).` };
  const col = columns(table[0]);
  const missing = Object.entries({ file: 'video file name', accounts: 'accounts', date: 'date', time: 'time' }).filter(([k]) => col[k] < 0).map(([, n]) => n);
  if (col.fb < 0 && col.ig < 0) missing.push('Facebook caption or Instagram caption');
  if (missing.length) return { folder: dir, token, error: `${CSV_NAME} is missing these columns: ${missing.join(', ')}. The first row should name the columns.` };

  const all = db.prepare('SELECT id, platform, name, username FROM accounts ORDER BY platform, name').all();
  const realDir = fs.realpathSync(dir);
  const hashes = new Map();
  const rows = [];
  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const cell = (c) => (c >= 0 ? String(r[c] ?? '').trim() : '');
    const problems = [], notes = [];
    const fileName = cell(col.file);
    let file = null;
    if (!fileName) problems.push('no video file name');
    else if (fileName !== path.basename(fileName) || fileName.startsWith('.')) problems.push('write only the file name, not a folder path');
    else {
      const full = path.join(dir, fileName);
      let real = null;
      try { real = fs.realpathSync(full); } catch { /* missing */ }
      if (!real || !fs.statSync(real).isFile()) problems.push(`"${fileName}" is not in the folder`);
      else if (path.dirname(real) !== realDir && !real.startsWith(realDir + path.sep)) problems.push(`"${fileName}" is not in the folder`);
      else {
        const ext = path.extname(fileName).toLowerCase();
        const type = VIDEO.has(ext) ? 'video' : PHOTO.has(ext) ? 'image' : null;
        if (!type) problems.push(`"${fileName}" is not an MP4, MOV, JPG or PNG`);
        else {
          if (!hashes.has(real)) hashes.set(real, await repeats.fingerprint(real));
          file = { name: fileName, path: real, type, size: fs.statSync(real).size, hash: hashes.get(real) };
        }
      }
    }
    const d = parseDate(cell(col.date));
    const t = parseTime(cell(col.time));
    let when = null;
    if (!d) problems.push(`can't read the date "${cell(col.date)}"`);
    if (!t) problems.push(`can't read the time "${cell(col.time)}"`);
    if (d && t) {
      when = nyToIso(d, t);
      if (!when) problems.push(`"${cell(col.date)}" is not a real date`);
      else if (Date.parse(when) < now + 2 * 60e3) problems.push(`${nyText(when)} is in the past`);
    }
    const acc = matchAccounts(cell(col.accounts), all);
    problems.push(...acc.problems);
    const ai = readYesNo(cell(col.ai));
    if (ai.error) problems.push(ai.error);
    const fbCap = cell(col.fb), igCap = cell(col.ig);
    const pls = new Set(acc.found.map((a) => a.platform));
    if (file && file.type === 'image' && (pls.has('tiktok') || pls.has('youtube'))) problems.push('TikTok and YouTube need a video, not a photo');
    if (pls.has('instagram') && igCap.length > 2200) problems.push('the Instagram caption is over 2,200 characters');
    if (pls.has('facebook') && !fbCap && igCap) notes.push('No Facebook caption, so Facebook uses the Instagram caption.');
    if (pls.has('instagram') && !igCap && fbCap) notes.push('No Instagram caption, so Instagram uses the Facebook caption.');
    if ((pls.has('tiktok') || pls.has('youtube')) && (igCap || fbCap)) notes.push(`${[pls.has('tiktok') && 'TikTok', pls.has('youtube') && 'YouTube'].filter(Boolean).join(' and ')} use${pls.has('tiktok') && pls.has('youtube') ? '' : 's'} the ${igCap ? 'Instagram' : 'Facebook'} caption.`);
    if (ai.ai && pls.has('facebook') && file?.type === 'image') notes.push('Facebook has no AI label for photos; the other apps get it.');
    rows.push({
      row: i + 1, file, fileName, when, whenText: when ? nyText(when) : '', accounts: acc.found.map((a) => ({ id: a.id, platform: a.platform, name: a.name, username: a.username })),
      fbCaption: fbCap, igCaption: igCap, ai: Boolean(ai.ai), problems, notes, repeats: [], already: false,
    });
  }

  // Already on the calendar (same file, account and time): skipped, so approving twice is safe.
  const sameSlot = db.prepare(`SELECT 1 FROM posts p JOIN post_targets t ON t.post_id=p.id WHERE p.scheduled_at=? AND t.account_id=? AND p.media_hash=? LIMIT 1`);
  for (const r of rows) {
    if (r.problems.length || !r.file) continue;
    r.already = r.accounts.every((a) => sameSlot.get(r.when, a.id, r.file.hash));
    if (r.already) { r.notes.push('Already on the calendar. It will be skipped.'); continue; }
    // No duplicates: the same video on the same account within 21 days, on the calendar...
    const found = await repeats.findRepeats({ hash: r.file.hash, accountIds: r.accounts.map((a) => a.id), at: r.when });
    for (const f of found) {
      const a = r.accounts.find((x) => x.id === f.accountId);
      r.repeats.push({ account: a.name, platform: a.platform, when: f.when, whenText: nyText(f.when), status: f.status, permalink: f.permalink, postId: f.postId });
    }
  }
  // ...and twice in this file.
  for (const r of rows) {
    if (r.problems.length || !r.file || r.already) continue;
    for (const o of rows) {
      if (o === r || o.problems.length || !o.file || o.already || o.file.hash !== r.file.hash) continue;
      if (Math.abs(Date.parse(o.when) - Date.parse(r.when)) > repeats.WINDOW_DAYS * 864e5) continue;
      for (const a of r.accounts.filter((x) => o.accounts.some((y) => y.id === x.id))) {
        r.repeats.push({ account: a.name, platform: a.platform, when: o.when, whenText: nyText(o.when), status: 'in this file', row: o.row });
      }
    }
  }
  const ok = rows.filter((r) => !r.problems.length);
  return {
    folder: dir, csv: csvPath, token, rows,
    counts: {
      rows: rows.length, problems: rows.length - ok.length, repeats: ok.filter((r) => r.repeats.length).length,
      already: ok.filter((r) => r.already).length,
      posts: ok.filter((r) => !r.already).reduce((n, r) => n + r.accounts.length, 0),
    },
  };
}

// ---------- Approve all ----------
// Reads posts.csv again (exactly what was previewed: `token` must still match) and schedules it.
// skipRepeats: leave out the rows that repeat a video within 21 days.
async function approve({ token, skipRepeats = false, dir = folder(), now = Date.now() } = {}) {
  const p = await preview({ dir, now });
  if (p.error) return { error: p.error };
  if (!token || token !== p.token) return { error: 'posts.csv changed since the preview. Please look at the new preview, then approve again.', changed: true };
  if (p.counts.problems) return { error: `Please fix the ${p.counts.problems} row${p.counts.problems === 1 ? '' : 's'} marked in red first, save posts.csv, then press Read posts.csv again.` };
  const todo = p.rows.filter((r) => !r.already && !(skipRepeats && r.repeats.length));
  if (!todo.length) return { created: 0, rows: 0, skipped: p.rows.length };

  // Each video goes into Viral Post's media folder once (a hard link: instant and no extra space
  // on the same drive; a copy otherwise), however many rows use it.
  fs.mkdirSync(config.mediaDir, { recursive: true });
  const saved = new Map(); // source path -> media file name
  const written = [];
  try {
    for (const r of todo) {
      if (saved.has(r.file.path)) continue;
      const ext = path.extname(r.file.name).toLowerCase().replace('.jpeg', '.jpg').replace('.m4v', '.mp4');
      const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
      const dest = path.join(config.mediaDir, name);
      try { fs.linkSync(r.file.path, dest); } catch { await fs.promises.copyFile(r.file.path, dest); }
      written.push(dest);
      saved.set(r.file.path, name);
    }
  } catch (err) {
    written.forEach((f) => fs.rmSync(f, { force: true }));
    return { error: `A video could not be read from the folder: ${err.message}` };
  }

  const ins = db.prepare(`INSERT INTO posts (caption, media_file, media_type, scheduled_at, title, look, remove_text, fit, ai, media_hash)
    VALUES (?,?,?,?,NULL,NULL,0,1,?,?)`);
  const insT = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)');
  let created = 0;
  const firstAt = todo.map((r) => r.when).sort()[0];
  try {
  db.transaction(() => {
    for (const r of todo) {
      // One post per caption: Facebook gets the Facebook caption, Instagram the Instagram one,
      // TikTok and YouTube the Instagram one (or Facebook's). They share the same video file.
      const groups = new Map();
      for (const a of r.accounts) {
        const cap = a.platform === 'facebook' ? (r.fbCaption || r.igCaption) : (r.igCaption || r.fbCaption);
        (groups.get(cap) || groups.set(cap, []).get(cap)).push(a.id);
      }
      for (const [caption, ids] of groups) {
        const { lastInsertRowid } = ins.run(caption, saved.get(r.file.path), r.file.type, r.when, r.ai ? 1 : 0, r.file.hash);
        ids.forEach((id) => insT.run(lastInsertRowid, id));
        created += ids.length;
      }
    }
  })();
  } catch (err) {
    written.forEach((f) => fs.rmSync(f, { force: true }));
    throw err;
  }
  return { created, rows: todo.length, skipped: p.rows.length - todo.length, first: firstAt, firstText: firstAt ? nyText(firstAt) : '' };
}

module.exports = { preview, approve, parseCsv, parseDate, parseTime, nyToIso, folder, CSV_NAME };
