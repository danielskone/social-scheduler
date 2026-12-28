// ViralKing AI link: shows the pictures and videos from Daniel's own ViralKing AI app
// (avatars like Trinity, products, finished videos) inside Viral Post, so he can pick them
// in New post and in Make an outfit video without downloading files by hand.
//
// It signs in to ViralKing with his own ViralKing email and password, exactly like the
// ViralKing website does, so it only ever sees his own files. The email, password and
// ViralKing's public address are kept in .env on his Mac (never in this public code).
// Customer copies of Viral Post never get this.
const fs = require('fs');
const path = require('path');
const config = require('./config');

const envPath = process.env.VIRALKING_ENV_FILE || path.join(__dirname, '..', '.env'); // tests use their own file
const DEFAULT_SITE = 'https://viralkingai.vercel.app';
const BUCKET = 'media';

// What ViralKing calls each kind of file, in the order the picker shows them.
const KINDS = [
  { kind: 'avatar', label: 'Avatars' },
  { kind: 'export', label: 'Finished videos' },
  { kind: 'generated_clip', label: 'Scenes' },
  { kind: 'image', label: 'Pictures' },
  { kind: 'product', label: 'Products' },
  { kind: 'video', label: 'Uploaded videos' },
];

// Only Daniel's own copy (on his Mac, or his owner copy on the sign-up site).
const allowed = () => !config.tenantKey || config.ownerCopy;

function settings() {
  return {
    site: (process.env.VIRALKING_SITE || DEFAULT_SITE).replace(/\/$/, ''),
    email: process.env.VIRALKING_EMAIL || '',
    password: process.env.VIRALKING_PASSWORD || '',
    url: (process.env.VIRALKING_SUPABASE_URL || '').replace(/\/$/, ''),
    key: process.env.VIRALKING_KEY || '',
  };
}
const configured = () => allowed() && Boolean(settings().email && settings().password);

function setVar(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => line) : `${text.replace(/\n?$/, '\n')}${line}\n`;
}
function saveEnv(vars) {
  let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  for (const [k, v] of Object.entries(vars)) {
    text = setVar(text, k, String(v).replace(/[\r\n]/g, ''));
    process.env[k] = String(v);
  }
  fs.writeFileSync(envPath, text, { mode: 0o600 });
}

// ViralKing's website carries its database address and its public sign-in key (the same
// ones every visitor's browser gets). Find them there so Daniel never has to copy keys.
async function discover(site) {
  const pages = ['/login', '/'];
  const seen = new Set();
  for (const page of pages) {
    let html;
    try { html = await (await fetch(site + page)).text(); } catch { continue; }
    const scripts = [...html.matchAll(/["'](\/_next\/static\/[^"']+\.js)["']/g)].map((m) => m[1]);
    for (const src of [page, ...scripts]) {
      if (seen.has(src)) continue;
      seen.add(src);
      let text = html;
      if (src !== page) { try { text = await (await fetch(site + src)).text(); } catch { continue; } }
      const url = (text.match(/https:\/\/[a-z0-9]{10,40}\.supabase\.co/) || [])[0];
      const key = (text.match(/sb_publishable_[A-Za-z0-9_-]{10,}/) || text.match(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/) || [])[0];
      if (url && key) return { url, key };
    }
  }
  throw new Error('Viral Post could not find the ViralKing AI app online. Check that it opens in your browser.');
}

let session = null; // { token, until, userId }

async function signIn(s = settings(), { force = false } = {}) {
  if (!force && session && session.until > Date.now() + 60_000) return session;
  if (!s.url || !s.key) {
    const found = await discover(s.site);
    s = { ...s, ...found };
    if (s.email && s.email === process.env.VIRALKING_EMAIL) saveEnv({ VIRALKING_SUPABASE_URL: found.url, VIRALKING_KEY: found.key });
  }
  const res = await fetch(`${s.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: s.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: s.email, password: s.password }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.access_token) {
    const bad = res.status === 400 || res.status === 401 || /invalid/i.test(out.error_description || out.msg || out.message || '');
    throw Object.assign(new Error(bad ? 'ViralKing AI said that email or password is wrong.' : 'ViralKing AI did not answer. Try again in a minute.'), { status: bad ? 401 : 502 });
  }
  session = { token: out.access_token, until: Date.now() + (Number(out.expires_in) || 3600) * 1000, userId: out.user?.id || '', url: s.url, key: s.key };
  return session;
}

async function call(pathAndQuery, opts = {}) {
  let ses = await signIn();
  const go = () => fetch(`${ses.url}${pathAndQuery}`, { ...opts, headers: { apikey: ses.key, Authorization: `Bearer ${ses.token}`, ...(opts.headers || {}) } });
  let res = await go();
  if (res.status === 401 || res.status === 403) { ses = await signIn(settings(), { force: true }); res = await go(); }
  return res;
}

// Checks the email and password, then saves them on this Mac only.
async function connect(email, password, site) {
  if (!allowed()) throw Object.assign(new Error('Not available here.'), { status: 403 });
  email = String(email || '').trim();
  password = String(password || '');
  if (!/^\S+@\S+\.\S+$/.test(email) || !password) throw Object.assign(new Error('Type the email and password you use for ViralKing AI.'), { status: 400 });
  const s = { ...settings(), email, password, site: (site || settings().site).replace(/\/$/, '') };
  const ses = await signIn(s, { force: true });
  saveEnv({ VIRALKING_EMAIL: email, VIRALKING_PASSWORD: password, VIRALKING_SITE: s.site, VIRALKING_SUPABASE_URL: ses.url, VIRALKING_KEY: ses.key });
  return { ok: true };
}

function disconnect() {
  session = null;
  saveEnv({ VIRALKING_EMAIL: '', VIRALKING_PASSWORD: '' });
}

// The files, newest first. Liked ones (the heart in ViralKing) come first in each group.
async function list() {
  const res = await call('/rest/v1/assets?select=id,kind,file_name,mime_type,size_bytes,created_at,liked,thumb_path,storage_path&order=created_at.desc&limit=1000');
  if (!res.ok) throw Object.assign(new Error('ViralKing AI did not send the list of files. Try again in a minute.'), { status: 502 });
  const rows = await res.json();
  const items = rows.filter((r) => r.storage_path && /^(image|video)\//.test(r.mime_type || '')).map((r) => ({
    id: r.id,
    kind: r.kind,
    name: String(r.file_name || '').replace(/\.[a-z0-9]+$/i, ''),
    type: r.mime_type.startsWith('video') ? 'video' : 'image',
    mime: r.mime_type,
    size: Number(r.size_bytes) || 0,
    liked: Boolean(r.liked),
    at: r.created_at,
    thumb: Boolean(r.thumb_path),
  }));
  items.sort((a, b) => (b.liked - a.liked) || String(b.at).localeCompare(String(a.at)));
  const known = new Set(KINDS.map((k) => k.kind));
  const groups = KINDS.map((k) => ({ ...k, items: items.filter((i) => i.kind === k.kind) }));
  const other = items.filter((i) => !known.has(i.kind));
  if (other.length) groups.push({ kind: 'other', label: 'Other', items: other });
  return groups.filter((g) => g.items.length);
}

const safeId = (id) => /^[0-9a-f-]{36}$/i.test(String(id || ''));

async function asset(id) {
  if (!safeId(id)) return null;
  const res = await call(`/rest/v1/assets?select=file_name,mime_type,storage_path,thumb_path&id=eq.${id}`);
  if (!res.ok) return null;
  return (await res.json())[0] || null;
}

// Small preview pictures are kept on the Mac so the picker opens fast the next time.
const thumbDir = () => path.join(config.dataDir, 'viralking-thumbs');

async function download(storagePath) {
  const res = await call(`/storage/v1/object/authenticated/${BUCKET}/${storagePath.split('/').map(encodeURIComponent).join('/')}`);
  if (!res.ok) throw Object.assign(new Error('ViralKing AI did not send that file.'), { status: 502 });
  return res;
}

async function thumb(id) {
  if (!safeId(id)) return null;
  const dir = thumbDir();
  const cached = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => f.startsWith(`${id}.`));
  if (cached) return path.join(dir, cached);
  const a = await asset(id);
  if (!a) return null;
  const p = a.thumb_path || (a.mime_type?.startsWith('image') ? a.storage_path : null);
  if (!p) return null;
  const res = await download(p);
  const ext = (path.extname(p).toLowerCase() || '.jpg').replace('.jpeg', '.jpg');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}${ext}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

// The full file, streamed straight through to the browser.
async function file(id) {
  const a = await asset(id);
  if (!a) return null;
  const res = await download(a.storage_path);
  const ext = path.extname(a.storage_path) || (a.mime_type.startsWith('video') ? '.mp4' : '.jpg');
  const name = `${String(a.file_name || 'viralking').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w .-]+/g, '').trim() || 'viralking'}${ext.toLowerCase()}`;
  return { res, name, mime: a.mime_type };
}

function status() {
  if (!allowed()) return { available: false };
  return { available: true, connected: configured(), email: configured() ? settings().email : '' };
}

module.exports = { status, configured, connect, disconnect, list, thumb, file, discover, KINDS, _reset: () => { session = null; } };
