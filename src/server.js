const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const look = require('./look');
const fit = require('./fit');
const gif = require('./gif');
const outfit = require('./outfit');
const viralking = require('./viralking');
const os = require('os');
const config = require('./config');
const db = require('./db');
const meta = require('./meta');
const youtube = require('./youtube');
const tiktok = require('./tiktok');
const scheduler = require('./scheduler');
const { importBundle } = require('./importer');
const crm = require('../crm/server/crm');
const forms = require('../crm/server/forms');
const booking = require('../crm/server/booking');
const website = require('../crm/server/website');
const automations = require('../crm/server/automations');
const campaigns = require('../crm/server/campaigns');
const gcal = require('../crm/server/gcal');
const businesses = require('../crm/server/businesses');
const pipelines = require('../crm/server/pipelines');
const crmDashboard = require('../crm/server/dashboard');
const inbox = require('../crm/server/inbox');
const team = require('../crm/server/team');
const clipper = require('./clipper');
const compression = require('compression');
const { thumbFor } = require('./thumbs');
const apps = require('./apps');
const repeats = require('./repeats');

const app = express();
const appsOn = apps.enabledApps();
const appsOnKeys = new Set(appsOn.map((a) => a.key));
// On the Mac each app is its own program (APP=crm ...) on its own port; see src/apps.js.
const ownApp = apps.own();
// Customer copy behind the sign-up gateway (src/saas/): only the gateway may talk to it, and
// the gateway marks which requests come from a signed-in customer.
const fromGateway = (req) => Boolean(config.tenantKey) && same(req.headers['x-vp-tenant-key'] || '', config.tenantKey);
if (config.tenantKey) {
  app.use((req, res, next) => (fromGateway(req) ? next() : res.status(404).send('Not found')));
}
// Business template files can be bigger than a normal form.
app.use('/api/crm/biztemplates/upload', express.json({ limit: '4mb' }));
// Backup files sent back from your computer.
app.use('/api/crm/backups/upload', express.raw({ type: () => true, limit: '1gb' }));
app.use('/api/plan', express.json({ limit: '2mb' })); // Fill my month: many captions at once
app.use(express.json());
// Private app: ask search engines never to list it.
app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });

// The Cloudflare tunnel exists only so Instagram can download media. Anything else that
// arrives through it (it adds a cf-connecting-ip header) is refused, so the dashboard is
// never reachable from the open internet. Phones reach it over home Wi-Fi or Tailscale.
// The CRM's public sign-up forms (/f/...) and booking pages (/book/...) are the other exceptions: they are meant to be shared.
const viaTunnel = (req) => Boolean(req.headers['cf-connecting-ip']);
app.use((req, res, next) => {
  if (viaTunnel(req) && !req.path.startsWith('/media/') && !req.path.startsWith('/f/') && !req.path.startsWith('/book/')
    && !req.path.startsWith('/invoice/') && !req.path.startsWith('/r/') && !req.path.startsWith('/quote/') && !req.path.startsWith('/s/')
    && !['/chat/', '/pay/', '/portal', '/learn/', '/subscribe/', '/sign/', '/blog', '/e/', '/gift'].some((x) => req.path.startsWith(x))) return res.status(404).send('Not found');
  next();
});

// Media must stay public (no password) so Instagram can download it when publishing.
// File names never change, so phones may keep them for a month.
app.use('/media', express.static(config.mediaDir, { fallthrough: false, maxAge: '30d', immutable: true }));

// Pages and data are squeezed before they're sent, which matters a lot on cellular.
app.use(compression({ filter: (req, res) => !req.path.startsWith('/thumb/') && compression.filter(req, res) }));

// Public sign-up forms from the Contacts tab. No password, so anyone with the link can fill one in.
// Referral links: ?ref=CODE on any shared page remembers who sent the visitor.
app.use(['/s', '/pay', '/learn', '/portal', '/book', '/f', '/subscribe', '/blog', '/e', '/gift'], require('../crm/server/referrals').catcher);
app.use('/f', forms.publicForms);
app.use('/book', booking.publicBooking);
// Invoices you send (customers view and pay them) and review-request links: also meant to be shared.
const invoices = require('../crm/server/invoices');
const reviews = require('../crm/server/reviews');
app.use('/invoice', express.urlencoded({ extended: false }), invoices.publicRouter());
app.use('/r', reviews.publicRouter());
const quotes = require('../crm/server/quotes');
const sites = require('../crm/server/sites');
app.use('/quote', quotes.publicRouter());
app.use('/s', sites.publicRouter());
app.use('/chat', require('../crm/server/chat').publicRouter());
app.use('/pay', require('../crm/server/products').publicRouter());
app.use('/portal', require('../crm/server/portal').publicRouter());
app.use('/learn', require('../crm/server/courses').publicRouter());
app.use('/subscribe', require('../crm/server/plans').publicRouter());
app.use('/sign', require('../crm/server/contracts').publicRouter());
app.use('/blog', require('../crm/server/blog').publicRouter());
app.use('/e', require('../crm/server/events').publicRouter());
app.use('/gift', require('../crm/server/giftcards').publicRouter());

// ---------- Password protection ----------
// On this Mac (localhost) the password is optional. From a phone or any other device a
// password is required. Phones sign in once on /login and stay signed in (cookie).
const PUBLIC_FILES = new Set(['/login', '/login.html', '/manifest.webmanifest', '/style.css', '/sw.js', ...apps.APPS.map((a) => `/manifest-${a.key}.webmanifest`)]);
const isLocal = (req) => !viaTunnel(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const loginToken = () => crypto.createHmac('sha256', config.appPassword).update('viral-post-login').digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function cookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : '';
}
function signedIn(req) {
  if (config.tenantKey) return fromGateway(req) && req.headers['x-vp-user'] === '1';
  if (!config.appPassword) return isLocal(req);
  if (cookie(req, 'vp_login') && same(cookie(req, 'vp_login'), loginToken())) return true;
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const pass = Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':');
    return same(pass, config.appPassword);
  }
  return false;
}

const failed = new Map(); // ip -> { n, until }
app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
  const ip = req.socket.remoteAddress;
  const f = failed.get(ip) || { n: 0, until: 0 };
  const next = apps.APPS.some((a) => a.path !== '/' && a.path === req.body.next) ? `&next=${encodeURIComponent(req.body.next)}` : '';
  if (f.until > Date.now()) return res.redirect(`/login.html?error=wait${next}`);
  // A Viral Touch CRM team member signs in with their own email and password.
  if (req.body.email && !config.tenantKey) {
    const t = team.login(req.body.email, req.body.password);
    if (t) {
      failed.delete(ip);
      res.set('Set-Cookie', `vp_team=${t.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}`);
      return res.redirect(ownApp ? '/#contacts' : '/crm/#contacts');
    }
    f.n += 1;
    if (f.n >= 5) { f.n = 0; f.until = Date.now() + 15 * 60 * 1000; }
    failed.set(ip, f);
    return res.redirect(`/login.html?error=wrong&team=1${next}`);
  }
  if (config.appPassword && same(req.body.password || '', config.appPassword)) {
    failed.delete(ip);
    res.set('Set-Cookie', `vp_login=${loginToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`);
    if (ownApp) return res.redirect(`/#${ownApp.home}`);
    const back = apps.APPS.find((a) => a.path === req.body.next);
    return res.redirect(back ? `${back.path}#${back.home}` : '/#calendar');
  }
  f.n += 1;
  if (f.n >= 5) { f.n = 0; f.until = Date.now() + 15 * 60 * 1000; }
  failed.set(ip, f);
  res.redirect(`/login.html?error=wrong${next}`);
});

// Signing out (team members and phones).
app.get('/logout', (req, res, next) => {
  if (config.tenantKey) return next();
  res.set('Set-Cookie', ['vp_team=; Path=/; Max-Age=0', 'vp_login=; Path=/; Max-Age=0']);
  res.redirect(ownApp ? '/login.html' : '/login.html?next=%2Fcrm%2F');
});

// A team member (Viral Touch CRM only): their own login, limited to the CRM's pages and data.
const crmOnly = (req) => (ownApp ? ownApp.key === 'crm' : !req.path.startsWith('/api/') || req.path.startsWith('/api/crm'));
app.use((req, res, next) => {
  if (config.tenantKey || signedIn(req) || !cookie(req, 'vp_team')) return next();
  const m = team.fromCookie(cookie(req, 'vp_team'));
  if (!m || !crmOnly(req)) return next();
  if (!team.allowed(m, req)) return res.status(403).json({ error: 'Only the owner or an admin can do that.' });
  req.team = m;
  if (req.path.startsWith('/api/crm')) team.limitBusinesses(m, req);
  next();
});

app.use((req, res, next) => {
  if (PUBLIC_FILES.has(req.path) || req.path.startsWith('/icons/') || req.team || signedIn(req)) return next();
  if (config.tenantKey) return res.status(401).json({ error: 'Please sign in again.' });
  if (!config.appPassword) {
    return res.status(403).send('<meta name="viewport" content="width=device-width, initial-scale=1"><p style="font:18px system-ui;padding:20px">To open Viral Post on your phone, first set a password on your Mac. In Terminal run: <b>npm run password</b></p>');
  }
  if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) {
    const from = apps.APPS.find((a) => a.path !== '/' && (req.path === a.path || req.path + '/' === a.path));
    return res.redirect(from ? `/login.html?next=${encodeURIComponent(from.path)}` : '/login.html');
  }
  res.status(401).json({ error: 'Please sign in again.' });
});

// An app that is switched off (APPS in .env) is closed: its pages and data can't be reached (nothing is deleted).
for (const a of apps.APPS) {
  if (appsOnKeys.has(a.key)) continue;
  for (const p of a.apis || []) app.use(p, (req, res) => res.status(404).json({ error: `${a.name} is not part of this plan.` }));
}

// Small previews for the calendar (see thumbs.js).
app.get('/thumb/:file', async (req, res) => {
  const file = await thumbFor(req.params.file);
  if (!file) return res.status(404).end();
  res.sendFile(file, { maxAge: '30d', immutable: true });
});

// Finished clips from the Clips tab (only for signed-in users).
app.get('/clipfile/:job/:file', clipper.serveFile);
// The app's own files: the page names each file with a fingerprint of its contents
// (app.js?v=1a2b3c), so the browser and phone keep them and don't ask the Mac again on every
// open. After an update the fingerprint changes, so the new version still loads right away.
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
// Viral Touch CRM keeps its own page files in crm/public; they load at the same addresses (/crm.js etc.).
const CRM_PUBLIC_DIR = path.join(__dirname, '..', 'crm', 'public');
// The CRM folder comes first: older installs can still have stale copies of these files in public/.
const fileIn = (file) => [CRM_PUBLIC_DIR, PUBLIC_DIR].map((d) => path.join(d, file)).find((f) => fs.existsSync(f)) || path.join(PUBLIC_DIR, file);
const fingerprints = new Map();
function fingerprint(file) {
  if (!fingerprints.has(file)) {
    let v = '0';
    try { v = crypto.createHash('sha1').update(fs.readFileSync(fileIn(file))).digest('hex').slice(0, 10); } catch { /* missing file */ }
    fingerprints.set(file, v);
  }
  return fingerprints.get(file);
}
// Each app (Viral Post, Viral Touch CRM, Viral Clips) has its own address,
// name, icon and menu. They share one page file; the server fills in which app it is.
let indexHtml = null;
const appPages = new Map();
function appPage(a) {
  if (!indexHtml || process.env.NODE_ENV === 'development') {
    fingerprints.clear();
    appPages.clear();
    indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
      .replace(/(src|href)="\/([\w.-]+\.(?:js|css))"/g, (m, attr, file) => `${attr}="/${file}?v=${fingerprint(file)}"`);
  }
  if (!appPages.has(a.key)) {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const icon = a.icon === 'icon' ? '/icons/icon-192.png' : `/icons/${a.icon}-192.png`;
    const info = JSON.stringify({ app: a.key, apps: apps.publicInfo(appsOn, Boolean(ownApp)) }).replace(/</g, '\\u003c');
    appPages.set(a.key, indexHtml
      .replace('<title>Viral Post</title>', `<title>${esc(a.name)}</title>`)
      .replace('content="Viral Post">', `content="${esc(a.short)}">`)
      .replace('href="/manifest.webmanifest"', `href="${a.key === 'scheduler' ? '/manifest.webmanifest' : `/manifest-${a.key}.webmanifest`}"`)
      .replace('href="/icons/apple-touch-icon.png"', `href="${apps.touchIcon(a)}"`)
      .replace(/src="\/icons\/icon-192\.png"/g, `src="${icon}"`)
      .replace(/<span class="app-name">Viral Post<\/span>/g, `<span class="app-name">${esc(a.name)}</span>`)
      .replace('<body>', `<body data-app="${a.key}">\n  <script>window.VP_APPS = ${info};</script>`));
  }
  return appPages.get(a.key);
}
const otherAppUrl = (req, a) => `${req.protocol}://${req.hostname}:${apps.portOf(a)}/`;
for (const a of apps.APPS) {
  const paths = a.path === '/' ? ['/', '/index.html'] : [a.path, a.path.slice(0, -1)];
  if (ownApp) {
    // This program is one app: its page is at '/'. Old links to another app go to that app's program.
    if (a.path === '/') continue;
    app.get(paths, (req, res) => res.redirect(a.key !== ownApp.key && appsOnKeys.has(a.key) ? otherAppUrl(req, a) : '/'));
    continue;
  }
  app.get(paths, (req, res) => {
    if (!appsOnKeys.has(a.key)) return res.redirect('/');
    if (a.path !== '/' && req.path === a.path.slice(0, -1)) return res.redirect(a.path);
    res.set('Cache-Control', 'no-cache').type('html').send(appPage(a));
  });
}
if (ownApp) app.get(['/', '/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(appPage(ownApp)));
for (const a of apps.APPS) {
  if (a.key !== 'scheduler') {
    app.get(`/manifest-${a.key}.webmanifest`, (req, res) => res.type('application/manifest+json').json(apps.manifest(a, Boolean(ownApp))));
  }
}
// The sign-in page shows the name and icon of the app you're signing in to.
if (ownApp && ownApp.key !== 'scheduler') {
  app.get('/login.html', (req, res) => {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, 'login.html'), 'utf8')
      .replace(/<title>Viral Post<\/title>/, `<title>${ownApp.name}</title>`)
      .replace('<h1>Viral Post</h1>', `<h1>${ownApp.name}</h1>`)
      .replace('content="Viral Post">', `content="${ownApp.short}">`)
      .replace(/\/icons\/apple-touch-icon\.png/g, apps.touchIcon(ownApp))
      .replace('href="/manifest.webmanifest"', `href="/manifest-${ownApp.key}.webmanifest"`);
    res.set('Cache-Control', 'no-cache').type('html').send(html);
  });
}
const staticOptions = {
  setHeaders(res) { if (res.req.query.v) res.set('Cache-Control', 'public, max-age=31536000, immutable'); },
};
app.use(express.static(CRM_PUBLIC_DIR, staticOptions));
app.use(express.static(PUBLIC_DIR, staticOptions));

// ---------- Connecting Facebook / Instagram ----------
const loginStates = new Set();

app.get('/auth/facebook', (req, res) => {
  if (!config.metaAppId || !config.metaAppSecret) {
    return res.status(500).send('Set META_APP_ID and META_APP_SECRET in .env first.');
  }
  const state = crypto.randomBytes(16).toString('hex');
  loginStates.add(state);
  res.redirect(meta.loginUrl(state));
});

app.get('/auth/facebook/callback', async (req, res) => {
  const { code, state, error_description } = req.query;
  if (error_description) return res.redirect(`/#accounts?error=${encodeURIComponent(error_description)}`);
  if (!state || !loginStates.delete(state)) return res.status(400).send('Login expired, please try again.');
  try {
    const accounts = await meta.connectedAccountsFromCode(code);
    saveAccounts(accounts);
    res.redirect(`/#accounts?connected=${accounts.length}`);
  } catch (err) {
    console.error('[connect]', err);
    res.redirect(`/#accounts?error=${encodeURIComponent(errText(err))}`);
  }
});

app.get('/auth/youtube', (req, res) => {
  if (!youtube.configured()) {
    return res.status(500).send('Add your Google keys first: in Terminal run "npm run youtube-keys", then "npm run background:on".');
  }
  const state = crypto.randomBytes(16).toString('hex');
  loginStates.add(state);
  res.redirect(youtube.loginUrl(state));
});

app.get('/auth/youtube/callback', async (req, res) => {
  const { code, state, error } = req.query;
  if (error) return res.redirect(`/#accounts?error=${encodeURIComponent(error === 'access_denied' ? 'Google sign-in was cancelled.' : error)}`);
  if (!state || !loginStates.delete(state)) return res.status(400).send('Login expired, please try again.');
  try {
    const accounts = await youtube.accountsFromCode(code);
    saveAccounts(accounts);
    res.redirect(`/#accounts?connected=${accounts.length}`);
  } catch (err) {
    console.error('[connect]', err);
    res.redirect(`/#accounts?error=${encodeURIComponent(errText(err))}`);
  }
});

app.get('/auth/tiktok', (req, res) => {
  if (!tiktok.configured()) {
    return res.status(500).send('Add your TikTok keys first: in Terminal run "npm run tiktok-keys", then "npm run background:on".');
  }
  const state = crypto.randomBytes(16).toString('hex');
  loginStates.add(state);
  res.redirect(tiktok.loginUrl(state));
});

app.get('/auth/tiktok/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;
  if (error) return res.redirect(`/#accounts?error=${encodeURIComponent(error_description || error)}`);
  if (!state || !loginStates.delete(state)) return res.status(400).send('Login expired, please try again.');
  try {
    const accounts = await tiktok.accountsFromCode(code);
    saveAccounts(accounts);
    res.redirect(`/#accounts?connected=${accounts.length}`);
  } catch (err) {
    console.error('[connect]', err);
    res.redirect(`/#accounts?error=${encodeURIComponent(errText(err))}`);
  }
});

// "fetch failed" alone says nothing; add the network reason (e.g. ENOTFOUND, certificate).
function errText(err) {
  const c = err && err.cause;
  return c ? `${err.message} (${[c.code, c.message].filter(Boolean).join(': ')})` : String(err.message || err);
}

function saveAccounts(accounts) {
  const upsert = db.prepare(`
    INSERT INTO accounts (platform, external_id, name, username, picture_url, access_token, connected_at)
    VALUES (@platform, @external_id, @name, @username, @picture_url, @access_token, datetime('now'))
    ON CONFLICT(platform, external_id) DO UPDATE SET
      name=excluded.name, username=excluded.username, picture_url=excluded.picture_url, access_token=excluded.access_token, connected_at=excluded.connected_at`);
  db.transaction((list) => list.forEach((a) => upsert.run(a)))(accounts);
  // A fresh connection: the account check (green/red light) looks again in a moment.
  setTimeout(() => require('./health').checkAll().catch(() => {}), 2000).unref();
}

// ---------- API ----------
const api = express.Router();

api.get('/status', (req, res) => {
  res.json({
    metaConfigured: Boolean(config.metaAppId && config.metaAppSecret),
    saas: Boolean(config.tenantKey), // a customer's copy: show Account / Sign out
    metaTestersOnly: Boolean(config.tenantKey) && !config.ownerCopy && process.env.META_TESTERS_ONLY === '1',
    publicBaseUrl: config.publicBaseUrl,
    instagramReady: config.publicBaseUrl.startsWith('https://'),
    redirectUri: meta.redirectUri(),
    youtubeConfigured: youtube.configured(),
    youtubeRedirectUri: youtube.redirectUri(),
    tiktokConfigured: tiktok.configured(),
    tiktokRedirectUri: tiktok.redirectUri(),
    tiktokMode: tiktok.mode(),
  });
});

// First-time tutorial (tour + Get started list) for Viral Post and Viral Clips. What each
// person has finished is saved in their own data folder, so every tester's private copy starts
// fresh, even when several testers use the same browser.
const tutorialFile = path.join(config.dataDir, 'tutorial.json');
const TUTORIAL_KEYS = /^(scheduler|clips)-(tour|tour2|tour3|start-hidden|home-screen)$/;
const readTutorial = () => { try { return JSON.parse(fs.readFileSync(tutorialFile, 'utf8')) || {}; } catch { return {}; } };
api.get('/tutorial', (req, res) => {
  res.json({ saas: Boolean(config.tenantKey) && !config.ownerCopy, metaTestersOnly: Boolean(config.tenantKey) && !config.ownerCopy && process.env.META_TESTERS_ONLY === '1', youtube: youtube.configured(), tiktok: tiktok.configured(), done: readTutorial() });
});
api.post('/tutorial', (req, res) => {
  const key = String(req.body?.key || '');
  if (!TUTORIAL_KEYS.test(key)) return res.status(400).json({ error: 'Unknown step.' });
  const done = readTutorial();
  if (req.body.value === false) delete done[key]; else done[key] = new Date().toISOString();
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(tutorialFile, JSON.stringify(done, null, 2));
  res.json({ ok: true, done });
});

api.get('/accounts', (req, res) => {
  res.json(db.prepare('SELECT id, platform, external_id, name, username, picture_url, ai FROM accounts ORDER BY platform, name').all()
    .map((a) => ({ ...a, ai: Boolean(a.ai) })));
});

// "All videos on this account are made with AI": TikTok then labels every post AI-generated.
api.patch('/accounts/:id', (req, res) => {
  const a = db.prepare('SELECT id FROM accounts WHERE id=?').get(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Account not found.' });
  if (typeof req.body.ai !== 'boolean') return res.status(400).json({ error: 'Nothing to change.' });
  db.prepare('UPDATE accounts SET ai=? WHERE id=?').run(req.body.ai ? 1 : 0, a.id);
  res.json({ ok: true, ai: req.body.ai });
});

api.delete('/accounts/:id', (req, res) => {
  db.prepare('DELETE FROM accounts WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: config.mediaDir,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^(image\/(jpeg|png|gif)|video\/(mp4|quicktime))$/.test(file.mimetype)),
});

// A GIF is turned into an MP4 right away, so it posts as a video everywhere (Instagram,
// TikTok and YouTube don't take GIFs, and Facebook would show it as a still photo).
async function gifToVideo(req) {
  if (req.file?.mimetype !== 'image/gif') return null;
  const src = req.file.path;
  const filename = req.file.filename.replace(/\.[^.]*$/, '') + '.mp4';
  const dest = path.join(path.dirname(src), filename);
  try {
    await gif.toMp4(src, dest);
  } catch (err) {
    fs.rmSync(src, { force: true }); fs.rmSync(dest, { force: true });
    req.file = null;
    console.error('GIF to video failed:', err.message);
    return 'That GIF could not be turned into a video. Please try another GIF.';
  }
  fs.rmSync(src, { force: true });
  Object.assign(req.file, { path: dest, filename, mimetype: 'video/mp4', size: fs.statSync(dest).size });
  return null;
}

// ViralKing AI (Daniel's own AI video app): pick its avatars, products and videos here.
const vkError = (res, err) => {
  if (!err.status) console.error('[viralking]', err.message);
  res.status(err.status || 502).json({ error: err.status ? err.message : 'ViralKing AI did not answer. Try again in a minute.' });
};
api.get('/viralking/status', (req, res) => res.json(viralking.status()));
api.post('/viralking/connect', async (req, res) => {
  try { res.json(await viralking.connect(req.body?.email, req.body?.password)); } catch (err) { vkError(res, err); }
});
api.post('/viralking/disconnect', (req, res) => {
  if (!viralking.status().available) return res.status(403).json({ error: 'Not available here.' });
  viralking.disconnect();
  res.json({ ok: true });
});
api.get('/viralking/media', async (req, res) => {
  if (!viralking.configured()) return res.status(409).json({ error: 'Connect ViralKing AI first.' });
  try { res.json({ groups: await viralking.list() }); } catch (err) { vkError(res, err); }
});
api.get('/viralking/thumb/:id', async (req, res) => {
  if (!viralking.configured()) return res.status(409).end();
  try {
    const file = await viralking.thumb(req.params.id);
    if (!file) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400').sendFile(file);
  } catch (err) { vkError(res, err); }
});
api.get('/viralking/file/:id', async (req, res) => {
  if (!viralking.configured()) return res.status(409).json({ error: 'Connect ViralKing AI first.' });
  try {
    const out = await viralking.file(req.params.id);
    if (!out) return res.status(404).json({ error: 'That file is not in ViralKing AI anymore.' });
    res.set('Content-Type', out.mime);
    res.set('X-File-Name', encodeURIComponent(out.name));
    const len = out.res.headers.get('content-length');
    if (len) res.set('Content-Length', len);
    require('stream').Readable.fromWeb(out.res.body).pipe(res);
  } catch (err) { vkError(res, err); }
});

// Outfit video presets: ready-made ones plus your own saved ones.
api.get('/outfit-presets', (req, res) => res.json(outfit.listPresets()));
api.post('/outfit-presets', (req, res) => {
  const out = outfit.savePreset(req.body || {});
  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ ok: true, preset: out.preset, presets: outfit.listPresets() });
});
api.delete('/outfit-presets/:name', (req, res) => {
  if (!outfit.deletePreset(req.params.name)) return res.status(404).json({ error: 'That preset was not found. Ready-made presets cannot be removed.' });
  res.json({ ok: true, presets: outfit.listPresets() });
});

// Outfit video maker (New post): photos or clips in, one tall labeled video out.
api.post('/outfit-video', upload.array('files', outfit.MAX_ITEMS), async (req, res) => {
  let labels = [];
  try { labels = [].concat(JSON.parse(req.body.labels || '[]')).map((l) => String(l || '').slice(0, 80)); } catch { labels = []; }
  try {
    const out = await outfit.make({
      files: req.files || [], labels, top: String(req.body.top || '').slice(0, 120),
      photoSec: req.body.photoSec, place: req.body.place === 'middle' ? 'middle' : 'edges', aiTag: !/^(0|false|off)$/i.test(String(req.body.aiTag ?? '1')),
    });
    res.json({ ...out, url: `/media/outfit/${out.file}` });
  } catch (err) {
    for (const f of req.files || []) fs.rmSync(f.path, { force: true });
    console.error('[outfit] ', err.message);
    res.status(400).json({ error: /Pick/.test(err.message) ? err.message : 'The outfit video could not be made. Try other photos or clips.' });
  }
});

// Made with AI label: on each Facebook/Instagram account of a post, say whether the label will be
// sent (ai_label: { state: on | off | stop, text }). Facebook needs a Reel-shaped video for it, so
// those videos are measured once (remembered by file name).
const reelShape = new Map();
async function addAiLabels(posts) {
  for (const p of posts) {
    for (const t of p.targets || []) {
      if (t.platform !== 'facebook' && t.platform !== 'instagram') continue;
      const account = { ai: Boolean(t.account_ai) };
      let reel = false;
      if (t.platform === 'facebook' && p.media_file && p.media_type === 'video' && meta.wantsAi(account, p)) {
        if (!reelShape.has(p.media_file)) reelShape.set(p.media_file, await meta.isReelShaped(p.media_file));
        reel = reelShape.get(p.media_file);
      }
      t.ai_label = meta.aiLabelPlan(t.platform, account, p, reel);
      t.account_ai = Boolean(t.account_ai);
    }
  }
  return posts;
}

function loadPost(id) {
  const post = db.prepare('SELECT * FROM posts WHERE id=?').get(id);
  if (!post) return null;
  post.targets = db.prepare(`
    SELECT t.*, a.platform, a.name AS account_name, a.username, a.ai AS account_ai
    FROM post_targets t JOIN accounts a ON a.id=t.account_id WHERE t.post_id=?`).all(id);
  return Object.assign(post, mediaUrls(post), { look_status: look.statusFor(post) });
}
function mediaUrls(post) {
  const media_url = post.media_file ? `/media/${post.media_file}` : post.media_source_url || null;
  return { media_url, thumb_url: post.media_file ? `/thumb/${post.media_file}` : media_url };
}

function validatePost({ caption, scheduledAt, accountIds, mediaType }) {
  if (!scheduledAt || isNaN(Date.parse(scheduledAt))) return 'Pick a date and time.';
  if (!accountIds.length) return 'Pick at least one account.';
  const accts = db.prepare(`SELECT * FROM accounts WHERE id IN (${accountIds.map(() => '?').join(',')})`).all(...accountIds);
  if (accts.length !== accountIds.length) return 'Unknown account.';
  if (accts.some((a) => a.platform === 'instagram') && !mediaType) return 'Instagram posts need a photo or video.';
  if (!caption && !mediaType) return 'Write something or add media.';
  if (caption && caption.length > 2200 && accts.some((a) => a.platform === 'instagram')) return 'Instagram captions are limited to 2,200 characters.';
  if (accts.some((a) => a.platform === 'youtube') && mediaType !== 'video') return 'YouTube posts need a video.';
  if (accts.some((a) => a.platform === 'tiktok') && mediaType !== 'video') return 'TikTok posts need a video.';
  return null;
}

// What TikTok allows this account right now (New post builds its TikTok choices from it).
api.get('/tiktok/creator/:id', async (req, res) => {
  const a = db.prepare("SELECT * FROM accounts WHERE id=? AND platform='tiktok'").get(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'TikTok account not found.' });
  try { res.json({ ...(await tiktok.creatorInfo(a)), saved: tiktok.defaults() }); } catch (err) {
    res.status(400).json({ error: err.tiktokWait ? 'TikTok says this account can\'t post more right now. Please try again later.' : err.message });
  }
});

api.post('/posts', upload.single('media'), async (req, res) => {
  const gifError = await gifToVideo(req);
  if (gifError) return res.status(400).json({ error: gifError });
  const caption = (req.body.caption || '').trim();
  const accountIds = [].concat(req.body.accountIds || []).flatMap((v) => String(v).split(',')).filter(Boolean).map(Number);
  // A clip from the Clips tab can be used instead of an uploaded file.
  const clipFile = req.file ? null : req.body.clipId ? clipper.copyClipToMedia(Number(req.body.clipId)) : null;
  if (!req.file && req.body.clipId && !clipFile) return res.status(400).json({ error: 'That clip is not ready yet. Try again in a minute.' });
  const mediaType = req.file ? (req.file.mimetype.startsWith('video') ? 'video' : 'image') : clipFile ? 'video' : null;
  let lk = look.pick(req.body.look, req.body.removeText);
  if (clipFile && clipper.clipFinished(Number(req.body.clipId))) lk = { look: null, removeText: 0 }; // already done in Viral Clips
  // Several times at once ("+ Add a time" / "Repeat every day" in New post): one post per time,
  // all sharing the same photo or video file. Sent as a JSON list in scheduledAts.
  let times = [];
  try { times = req.body.scheduledAts ? [].concat(JSON.parse(req.body.scheduledAts)) : []; } catch { times = []; }
  times = [...new Set(times.filter((t) => !isNaN(Date.parse(t))).map((t) => new Date(t).toISOString()))].sort();
  if (!times.length) times = [req.body.scheduledAt];
  let error = times.length > 100 ? 'That is more than 100 posts at once. Pick fewer times or days.' : null;
  for (const t of times) error ||= validatePost({ caption, scheduledAt: t, accountIds, mediaType });
  // PNG photos are fine for Instagram too: Fit each app makes a JPG copy for it (src/fit.js).
  // TikTok choices (only sent when TikTok posts by itself).
  const tt = req.body.tiktok ? tiktok.cleanSettings(req.body.tiktok) : { settings: null };
  if (!error && tt.error) error = tt.error;
  if (error) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    if (clipFile) fs.rmSync(path.join(config.mediaDir, clipFile), { force: true });
    return res.status(400).json({ error });
  }
  // No duplicates: the same video already on one of these accounts within 21 days? Ask first.
  let mediaHash = null;
  const mediaName = req.file?.filename || clipFile;
  if (mediaName) mediaHash = await repeats.hashOfMediaFile(mediaName);
  if (mediaHash && !/^(1|true|yes)$/i.test(String(req.body.allowRepeat || ''))) {
    const found = [];
    for (const t of times) found.push(...await repeats.findRepeats({ hash: mediaHash, accountIds, at: t }));
    if (found.length) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      if (clipFile) fs.rmSync(path.join(config.mediaDir, clipFile), { force: true });
      const names = new Map(db.prepare('SELECT id, name, platform FROM accounts').all().map((a) => [a.id, a]));
      return res.status(409).json({
        repeat: true,
        error: `This video is already ${found.some((f) => f.status === 'published') ? 'posted or scheduled' : 'scheduled'} on the same account within ${repeats.WINDOW_DAYS} days.`,
        repeats: found.map((f) => ({ ...f, account: names.get(f.accountId)?.name, platform: names.get(f.accountId)?.platform })),
      });
    }
  }
  if (tt.settings) tiktok.saveDefaults(tt.settings);
  const ids = db.transaction(() => times.map((when) => {
    const { lastInsertRowid } = db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at, title, look, remove_text, clip_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(caption, req.file?.filename || clipFile || null, mediaType, new Date(when).toISOString(), (req.body.title || '').trim() || null,
        mediaType ? lk.look : null, mediaType ? lk.removeText : 0, clipFile ? Number(req.body.clipId) : null);
    if (tt.settings) db.prepare('UPDATE posts SET tiktok=? WHERE id=?').run(JSON.stringify(tt.settings), lastInsertRowid);
    if (mediaHash) db.prepare('UPDATE posts SET media_hash=? WHERE id=?').run(mediaHash, lastInsertRowid);
    db.prepare('UPDATE posts SET fit=? WHERE id=?').run(/^(0|false|off)$/i.test(String(req.body.fit ?? '1')) ? 0 : 1, lastInsertRowid);
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)');
    accountIds.forEach((a) => ins.run(lastInsertRowid, a));
    return lastInsertRowid;
  }))();
  if (clipFile) clipper.markScheduled(Number(req.body.clipId), new Date(times[0]).toISOString());
  const id = ids[0];
  look.work().catch(() => {});
  res.status(201).json({ ...loadPost(id), created: ids.length });
});

// "Schedule all" in Viral Clips: many clips at once, each at its own time, to the same accounts.
// Body: { accountIds: [..], posts: [{ clipId, caption, title, scheduledAt }] }
api.post('/posts/from-clips', (req, res) => {
  const accountIds = [].concat(req.body?.accountIds || []).map(Number).filter(Boolean);
  const list = Array.isArray(req.body?.posts) ? req.body.posts.slice(0, 50) : [];
  if (!list.length) return res.status(400).json({ error: 'Pick at least one clip.' });
  for (const p of list) {
    const error = validatePost({ caption: String(p.caption || '').trim(), scheduledAt: p.scheduledAt, accountIds, mediaType: 'video' });
    if (error) return res.status(400).json({ error });
    if (Date.parse(p.scheduledAt) < Date.now() - 5 * 60e3) return res.status(400).json({ error: 'One of the times is in the past. Pick a later first day or start time.' });
  }
  const files = [];
  try {
    for (const p of list) {
      const f = clipper.copyClipToMedia(Number(p.clipId));
      if (!f) throw new Error('One of the clips is not ready yet. Try again in a minute.');
      files.push(f);
    }
  } catch (err) {
    files.forEach((f) => fs.rmSync(path.join(config.mediaDir, f), { force: true }));
    return res.status(400).json({ error: err.message });
  }
  const lk = look.pick(req.body?.look, req.body?.removeText);
  const ids = db.transaction(() => list.map((p, i) => {
    const when = new Date(p.scheduledAt).toISOString();
    const done = clipper.clipFinished(Number(p.clipId)); // look already added in Viral Clips
    const { lastInsertRowid } = db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at, title, look, remove_text, clip_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(String(p.caption || '').trim(), files[i], 'video', when, String(p.title || '').trim().slice(0, 100) || null, done ? null : lk.look, done ? 0 : lk.removeText, Number(p.clipId));
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)');
    accountIds.forEach((a) => ins.run(lastInsertRowid, a));
    clipper.markScheduled(Number(p.clipId), when);
    return lastInsertRowid;
  }))();
  look.work().catch(() => {});
  // Clips from other videos may already be at these times: keep an hour between posts per account.
  const moved = require('./spread').run().length;
  res.status(201).json({ created: ids.length, moved, first: list.map((p) => p.scheduledAt).sort()[0] });
});

// ---------- Fill my month ----------
// Pick your accounts, add a few photos and videos and some words, say how many posts a day,
// and the whole month is planned: every day gets posts at your best times (from your own
// numbers in Analytics), the photos, videos and words take turns, and Fit each app gives every
// app the right shape. Photos skip TikTok and YouTube (they only take videos).
// Step 1: each photo or video is sent here first, one at a time (so big videos are fine).
api.post('/plan/upload', upload.single('media'), async (req, res) => {
  const gifError = await gifToVideo(req);
  if (gifError) return res.status(400).json({ error: gifError });
  if (!req.file) return res.status(400).json({ error: 'That file type can\'t be used. Use JPG, PNG, GIF, MP4 or MOV.' });
  const type = req.file.mimetype.startsWith('video') ? 'video' : 'image';
  res.status(201).json({ file: req.file.filename, type, url: `/media/${req.file.filename}`, thumb_url: `/thumb/${req.file.filename}` });
});

// Your best hours to post, from your own published posts (most likes, comments and shares on
// average). Hours are at least 2 hours apart, between 8 AM and 9 PM. Not enough posts yet: good
// everyday times are used.
function bestHours(perDay, now = Date.now()) {
  const rows = db.prepare(`SELECT t.published_at, t.likes, t.comments, t.shares FROM post_targets t
    WHERE t.status='published' AND t.published_at >= ?`).all(new Date(now - 90 * 864e5).toISOString());
  const by = {};
  for (const r of rows) {
    const h = new Date(r.published_at).getHours();
    if (h < 8 || h > 21) continue;
    (by[h] ||= { n: 0, e: 0 }); by[h].n++; by[h].e += (r.likes || 0) + (r.comments || 0) + (r.shares || 0);
  }
  const ranked = Object.entries(by).filter(([, x]) => x.n >= 2 && x.e > 0).map(([h, x]) => ({ h: Number(h), avg: x.e / x.n })).sort((a, b) => b.avg - a.avg);
  const picked = [];
  const fits = (h) => picked.every((p) => Math.abs(p - h) >= 2);
  for (const r of ranked) if (picked.length < perDay && fits(r.h)) picked.push(r.h);
  const fromData = picked.length;
  for (const h of [12, 18, 9, 15, 20, 10, 14, 17, 19, 8, 11, 13, 16, 21]) if (picked.length < perDay && fits(h)) picked.push(h);
  return { hours: picked.sort((a, b) => a - b), fromData };
}
api.get('/plan/best-times', (req, res) => res.json(bestHours(Math.min(5, Math.max(1, Number(req.query.perDay) || 1)))));

// Step 2: make the posts. Body: { accountIds, files: [{ file, type }], captions: [..], times: [iso..] }
api.post('/plan', (req, res) => {
  const b = req.body || {};
  const accountIds = [].concat(b.accountIds || []).map(Number).filter(Boolean);
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 60)
    .filter((f) => /^[\w.-]+$/.test(String(f?.file || '')) && fs.existsSync(path.join(config.mediaDir, String(f.file))))
    .map((f) => ({ file: String(f.file), type: f.type === 'video' ? 'video' : 'image' }));
  const captions = (Array.isArray(b.captions) ? b.captions : []).map((c) => String(c || '').trim()).filter(Boolean).slice(0, 200);
  const times = [...new Set((Array.isArray(b.times) ? b.times : []).filter((t) => !isNaN(Date.parse(t))).map((t) => new Date(t).toISOString()))].sort();
  if (!accountIds.length) return res.status(400).json({ error: 'Pick at least one account.' });
  if (!files.length && !captions.length) return res.status(400).json({ error: 'Add at least one photo or video, or some words.' });
  if (!times.length) return res.status(400).json({ error: 'Pick the days to fill.' });
  if (times.length > 300) return res.status(400).json({ error: 'That is more than 300 posts. Pick fewer posts a day or fewer days.' });
  if (Date.parse(times[0]) < Date.now() - 5 * 60e3) return res.status(400).json({ error: 'The first time has already passed. Start from tomorrow.' });
  const accts = db.prepare(`SELECT id, platform FROM accounts WHERE id IN (${accountIds.map(() => '?').join(',')})`).all(...accountIds);
  if (accts.length !== accountIds.length) return res.status(400).json({ error: 'Unknown account.' });
  const tooLong = captions.find((c) => c.length > 2200);
  if (tooLong && accts.some((a) => a.platform === 'instagram')) return res.status(400).json({ error: 'One of the captions is longer than Instagram allows (2,200 letters).' });

  // Who can take what: Instagram needs a photo or video, TikTok and YouTube need a video.
  const takes = (a, type) => (a.platform === 'tiktok' || a.platform === 'youtube' ? type === 'video' : a.platform === 'instagram' ? Boolean(type) : true);
  const lk = look.pick(b.look, b.removeText);
  let skipped = 0;
  const plan = times.map((when, i) => {
    const m = files.length ? files[i % files.length] : null;
    const caption = captions.length ? captions[i % captions.length] : '';
    const to = accts.filter((a) => takes(a, m?.type || null)).map((a) => a.id);
    return { when, m, caption, to };
  });
  const ids = db.transaction(() => plan.map((p) => {
    if (!p.to.length) { skipped++; return null; }
    const { lastInsertRowid } = db.prepare('INSERT INTO posts (caption, media_file, media_type, scheduled_at, look, remove_text, fit) VALUES (?,?,?,?,?,?,1)')
      .run(p.caption, p.m?.file || null, p.m?.type || null, p.when, p.m ? lk.look : null, p.m ? lk.removeText : 0);
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)');
    p.to.forEach((a) => ins.run(lastInsertRowid, a));
    return lastInsertRowid;
  }))().filter(Boolean);
  const photoSkips = plan.some((p) => p.m?.type === 'image') && accts.some((a) => a.platform === 'tiktok' || a.platform === 'youtube');
  look.work().catch(() => {});
  // Other posts may already be at these times: keep an hour between posts on each account.
  const moved = require('./spread').run().length;
  res.status(201).json({ created: ids.length, skipped, moved, photoSkips, first: times[0], last: times[times.length - 1] });
});

api.get('/posts', async (req, res) => {
  const from = req.query.from || new Date(Date.now() - 31 * 864e5).toISOString();
  const to = req.query.to || new Date(Date.now() + 62 * 864e5).toISOString();
  // Two queries for the whole range (not two per post), so a busy month opens quickly.
  const posts = db.prepare('SELECT * FROM posts WHERE scheduled_at BETWEEN ? AND ? ORDER BY scheduled_at').all(from, to);
  const byId = new Map(posts.map((p) => [p.id, Object.assign(p, mediaUrls(p), { look_status: look.statusFor(p), targets: [] })]));
  for (const t of db.prepare(`
    SELECT t.*, a.platform, a.name AS account_name, a.username, a.ai AS account_ai
    FROM post_targets t JOIN accounts a ON a.id=t.account_id JOIN posts p ON p.id=t.post_id
    WHERE p.scheduled_at BETWEEN ? AND ? ORDER BY t.id`).all(from, to)) byId.get(t.post_id)?.targets.push(t);
  await addAiLabels(posts);
  res.json(posts);
});

// Year view: just the times of the posts in a range (a whole year of posts would be slow to send).
api.get('/posts/times', (req, res) => {
  const from = req.query.from || new Date(new Date().getFullYear(), 0, 1).toISOString();
  const to = req.query.to || new Date(new Date().getFullYear() + 1, 0, 1).toISOString();
  res.json(db.prepare('SELECT scheduled_at FROM posts WHERE scheduled_at >= ? AND scheduled_at < ? ORDER BY scheduled_at').all(from, to).map((r) => r.scheduled_at));
});

// "Needs attention": every post of the last 30 days that did not go out to an account, with the
// reason in plain words and what to do. Grouped by reason so one fix covers many posts.
function errorHelp(platform, error) {
  const e = String(error || '').toLowerCase();
  const name = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' }[platform] || platform;
  if (platform === 'tiktok' && /pending_share|inbox|waiting to be posted|clear the tiktok inbox/.test(e)) return { key: 'inbox', why: 'Your TikTok inbox is full of videos waiting for you.', fix: 'TikTok sends each video to your TikTok inbox first, because the TikTok review is not done yet. On your phone, open the TikTok app, tap Inbox, then tap each Viral Post video and post it (or delete it). Then tap Try these again.' };
  if (/session|token|expired|oauth|re-?connect|190\b|invalid_grant|unauthori[sz]ed|access_token/.test(e)) return { key: 'login', why: `${name} signed this account out.`, fix: `Open Accounts and tap Reconnect on this account. Then tap Try all again.` };
  if (/quota|uploadlimit|too many|rate|spam|limit reached|come back later|spam_risk|reached the limit/.test(e)) return { key: 'limit', why: `${name} said too many posts for now.`, fix: platform === 'youtube' ? 'YouTube allows about 6 uploads a day for now. Try again tomorrow, or spread these posts out.' : platform === 'tiktok' ? 'TikTok allows only a few posts a day until its review is approved. Try again tomorrow.' : 'Wait a few hours, then tap Try all again.' };
  if (/permission|\(#10\)|\(#200\)|scope|not authorized|does not have|requires/.test(e)) return { key: 'perm', why: `${name} has not given Viral Post permission for this.`, fix: 'Open Accounts and tap Reconnect, and say yes to every permission it asks for.' };
  if (/aspect|ratio|resolution|duration|too long|too short|format|codec|unsupported|media|2207|video|image|photo|file/.test(e) && !/not found|missing|enoent/.test(e)) return { key: 'media', why: `${name} did not accept the photo or video.`, fix: 'Open the post, tick Fit each app if you see it, or use a different file. Then tap Try again.' };
  if (/enoent|not found|missing|no such file|404/.test(e)) return { key: 'file', why: 'The photo or video file is missing.', fix: 'Open the post and add the file again, or delete the post.' };
  if (/^missed:/.test(e)) return { key: 'missed', why: 'Missed while the iMac was asleep or Viral Post was closed. You chose not to send it late.', fix: 'Nothing to do. If you want it out after all, tap Try these again, or drag it to a new time in the Calendar.' };
  if (/restarted|timeout|timed out|econn|network|fetch failed|socket|503|502|500|unknown error|temporar/.test(e)) return { key: 'net', why: 'The internet or the app had a hiccup while posting.', fix: 'Tap Try all again. Check first that it did not post already.' };
  return { key: 'other', why: `${name} said no.`, fix: 'Read the message under it. Tap Try again, or send me a picture of it.' };
}
api.get('/posts/failed', (req, res) => {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = db.prepare(`SELECT t.id AS target_id, t.post_id, t.error, p.scheduled_at, p.caption, p.title, p.media_file, p.media_source_url, p.media_type, a.platform, a.name AS account_name
    FROM post_targets t JOIN posts p ON p.id=t.post_id JOIN accounts a ON a.id=t.account_id
    WHERE t.status='failed' AND p.scheduled_at >= ? AND (? IS NULL OR a.platform = ?) ORDER BY p.scheduled_at`).all(since, req.query.platform || null, req.query.platform || null);
  const groups = new Map();
  for (const r of rows) {
    const h = errorHelp(r.platform, r.error);
    const k = `${h.key}|${r.platform}|${h.why}`;
    if (!groups.has(k)) groups.set(k, { ...h, platform: r.platform, items: [] });
    groups.get(k).items.push({ ...r, ...mediaUrls(r) });
  }
  res.json({ count: new Set(rows.map((r) => r.post_id)).size, targets: rows.length, groups: [...groups.values()].sort((a, b) => b.items.length - a.items.length) });
});
// "Try all again": these failed accounts go back in line, now. Body: { postIds } or nothing for all.
api.post('/posts/retry-failed', (req, res) => {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const want = Array.isArray(req.body?.postIds) ? new Set(req.body.postIds.map(Number)) : null;
  const ids = db.prepare(`SELECT DISTINCT t.post_id FROM post_targets t JOIN posts p ON p.id=t.post_id WHERE t.status='failed' AND p.scheduled_at >= ?`).all(since)
    .map((r) => r.post_id).filter((id) => !want || want.has(id));
  const now = Date.now();
  db.transaction(() => ids.forEach((id, i) => {
    db.prepare(`UPDATE post_targets SET status='scheduled', error=NULL, attempts=0, retry_at=NULL WHERE post_id=? AND status='failed'`).run(id);
    // A minute apart, so the apps don't see a burst of posts.
    db.prepare(`UPDATE posts SET scheduled_at=? WHERE id=?`).run(new Date(now + i * 60000).toISOString(), id);
  }))();
  scheduler.publishDue().catch(() => {});
  res.json({ retried: ids.length });
});

api.get('/posts/:id', async (req, res) => {
  const post = loadPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  await addAiLabels([post]);
  res.json(post);
});

// Reschedule or edit caption. Only touches targets that haven't gone out yet.
api.patch('/posts/:id', (req, res) => {
  const post = loadPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  const { caption, scheduledAt, title } = req.body;
  if (post.targets.some((t) => t.status === 'published' || t.status === 'publishing')) {
    // Partly out (some accounts failed): the words can still be fixed for the accounts it hasn't
    // gone to yet, so "Retry failed" sends the right caption. Nothing else changes.
    const waiting = post.targets.some((t) => t.status === 'failed' || t.status === 'scheduled');
    const wordsOnly = Object.keys(req.body || {}).every((k) => k === 'caption' || k === 'title');
    if (!waiting || !wordsOnly) return res.status(409).json({ error: 'Already published to at least one account, so it can no longer be edited.' });
    if (caption !== undefined) db.prepare('UPDATE posts SET caption=? WHERE id=?').run(String(caption), post.id);
    if (title !== undefined) db.prepare('UPDATE posts SET title=? WHERE id=?').run(String(title).trim() || null, post.id);
    return res.json(loadPost(post.id));
  }
  if (scheduledAt !== undefined && isNaN(Date.parse(scheduledAt))) return res.status(400).json({ error: 'Invalid date.' });
  db.prepare('UPDATE posts SET caption=COALESCE(?, caption), scheduled_at=COALESCE(?, scheduled_at) WHERE id=?')
    .run(caption ?? null, scheduledAt ? new Date(scheduledAt).toISOString() : null, post.id);
  // A missed post moved to a new time is no longer "missed": it goes at the new time.
  if (scheduledAt) db.prepare("UPDATE post_targets SET held_at=NULL, retry_at=NULL WHERE post_id=? AND status='scheduled' AND held_at IS NOT NULL").run(post.id);
  if (title !== undefined) db.prepare('UPDATE posts SET title=? WHERE id=?').run(String(title).trim() || null, post.id);
  if ((req.body.look !== undefined || req.body.removeText !== undefined) && post.media_type) {
    const lk = look.pick(req.body.look ?? post.look ?? 'off', req.body.removeText ?? post.remove_text);
    db.prepare('UPDATE posts SET look=?, remove_text=? WHERE id=?').run(lk.look, lk.removeText, post.id);
    look.work().catch(() => {});
  }
  res.json(loadPost(post.id));
});

// Duplicate on the Calendar: a new copy of a post (same file, words and accounts), waiting to go out.
// Without a time it goes an hour after the original, or for a post that already went out,
// the next day at the same time that is still ahead.
api.post('/posts/:id/duplicate', (req, res) => {
  const post = loadPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  let at;
  if (req.body?.scheduledAt) {
    if (isNaN(Date.parse(req.body.scheduledAt))) return res.status(400).json({ error: 'Invalid date.' });
    at = new Date(req.body.scheduledAt);
    if (at < Date.now() - 60e3) return res.status(400).json({ error: 'That time has already passed. Pick a later time.' });
  } else {
    // An hour later on the same day (an hour earlier if that would go past midnight).
    const orig = new Date(post.scheduled_at);
    at = new Date(orig.getTime() + 3600e3);
    if (at.getDate() !== orig.getDate()) at = new Date(orig.getTime() - 3600e3);
    while (at < Date.now() + 5 * 60e3) at = new Date(at.getTime() + 864e5);
  }
  if (!post.targets.length) return res.status(400).json({ error: 'This post has no accounts to copy.' });
  const id = db.transaction(() => {
    const { lastInsertRowid } = db.prepare(`INSERT INTO posts (caption, media_file, media_type, scheduled_at, media_source_url, title, look, remove_text, tiktok, ai, media_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(post.caption, post.media_file, post.media_type, at.toISOString(), post.media_source_url ?? null,
      post.title ?? null, post.look ?? null, post.remove_text ? 1 : 0, post.tiktok ?? null, post.ai ?? null, post.media_hash ?? null);
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?,?)');
    [...new Set(post.targets.map((t) => t.account_id))].forEach((a) => ins.run(lastInsertRowid, a));
    return lastInsertRowid;
  })();
  look.work().catch(() => {});
  res.status(201).json(loadPost(id));
});

api.post('/posts/:id/retry', (req, res) => {
  db.prepare(`UPDATE post_targets SET status='scheduled', error=NULL, attempts=0, retry_at=NULL WHERE post_id=? AND status='failed'`).run(req.params.id);
  db.prepare(`UPDATE posts SET scheduled_at=? WHERE id=?`).run(new Date().toISOString(), req.params.id);
  scheduler.publishDue().catch(() => {});
  res.json(loadPost(req.params.id));
});

// "Delete all" on the Calendar: start fresh. Every post that hasn't gone out anywhere yet is
// removed (waiting, failed, or held for TikTok). Posts that already went out to at least one
// account stay, so Analytics keeps its history. Clips lose their "scheduled" mark so Viral
// Clips' Schedule all offers them again.
const unsentPosts = () => db.prepare(`SELECT p.id, p.media_file, p.clip_id FROM posts p
  WHERE NOT EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.status IN ('published','publishing'))`).all();
api.get('/posts/unsent/count', (req, res) => res.json({ count: unsentPosts().length }));
api.delete('/posts/unsent', (req, res) => {
  const rows = unsentPosts();
  db.transaction(() => {
    const del = db.prepare('DELETE FROM posts WHERE id=?');
    const unmark = db.prepare('UPDATE clips SET scheduled_at=NULL WHERE id=?');
    for (const r of rows) {
      del.run(r.id);
      if (r.clip_id) { try { unmark.run(r.clip_id); } catch { /* no clips table */ } }
    }
  })();
  const kept = new Set(db.prepare('SELECT media_file FROM posts WHERE media_file IS NOT NULL').all().map((r) => r.media_file));
  for (const r of rows) if (r.media_file && !kept.has(r.media_file)) fs.rmSync(path.join(config.mediaDir, r.media_file), { force: true });
  res.json({ deleted: rows.length });
});

api.delete('/posts/:id', (req, res) => {
  const post = loadPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM posts WHERE id=?').run(post.id);
  // Posts made with several times share one file: only remove it when no other post uses it.
  if (post.media_file && !db.prepare('SELECT 1 FROM posts WHERE media_file=?').get(post.media_file)) {
    fs.rmSync(path.join(config.mediaDir, post.media_file), { force: true });
  }
  res.json({ ok: true });
});

// ---------- Hollywood look ----------
api.get('/look/settings', (req, res) => res.json(look.settings()));
api.put('/look/settings', (req, res) => res.json(look.saveSettings({ look: req.body?.look, removeText: req.body?.removeText })));

// Before/after preview: one picture in (a photo, or a frame of the video), the finished picture out.
const previewUpload = multer({ storage: multer.diskStorage({ destination: os.tmpdir() }), limits: { fileSize: 25 * 1024 * 1024 } });
api.post('/look/preview', previewUpload.single('frame'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No picture sent.' });
  const src = `${req.file.path}${/png/.test(req.file.mimetype) ? '.png' : '.jpg'}`;
  fs.renameSync(req.file.path, src);
  let out = null;
  try {
    out = await look.preview(src, { look: req.body.look, removeText: /^(1|true|on)$/.test(String(req.body.removeText || '')) });
    res.type('image/jpeg').send(fs.readFileSync(out));
  } catch (err) {
    res.status(500).json({ error: `The preview couldn't be made: ${err.message}` });
  } finally {
    fs.rmSync(src, { force: true });
    if (out) fs.rmSync(out, { force: true });
  }
});

// "Use on all upcoming posts": sets the look on every photo/video post that hasn't gone out yet.
api.post('/look/apply-upcoming', (req, res) => {
  const lk = look.pick(req.body?.look, req.body?.removeText);
  const r = db.prepare(`UPDATE posts SET look=?, remove_text=? WHERE media_type IS NOT NULL AND scheduled_at >= ?
    AND id IN (SELECT post_id FROM post_targets WHERE status='scheduled')
    AND id NOT IN (SELECT post_id FROM post_targets WHERE status IN ('published','publishing'))`)
    .run(lk.look, lk.removeText, new Date().toISOString());
  look.saveSettings({ look: lk.look || 'off', removeText: Boolean(lk.removeText) });
  look.work().catch(() => {});
  res.json({ updated: r.changes });
});

const bundleUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 * 1024 } });
api.post('/import', bundleUpload.single('bundle'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Pick a post bundle file first.' });
  const result = importBundle(req.file.buffer.toString('utf8'));
  if (result.error) return res.status(400).json(result);
  scheduler.publishDue().catch(() => {});
  res.json(result);
});

// ---------- Bulk import from the Trinity folder (only on the Mac itself) ----------
const folderImport = require('./folderimport');
const { onThisMac, onlyOnThisMac } = require('./localonly');
api.get('/folder-import/status', (req, res) => {
  if (!onThisMac(req)) return res.json({ available: false });
  res.json({ available: true, folder: folderImport.folder(), csv: folderImport.CSV_NAME });
});
api.post('/folder-import/preview', onlyOnThisMac, async (req, res, next) => {
  try { res.json(await folderImport.preview()); } catch (err) { next(err); }
});
api.post('/folder-import/approve', onlyOnThisMac, async (req, res, next) => {
  try {
    const r = await folderImport.approve({ token: String(req.body?.token || ''), skipRepeats: Boolean(req.body?.skipRepeats) });
    if (r.error) return res.status(r.changed ? 409 : 400).json(r);
    res.json(r);
  } catch (err) { next(err); }
});

// ---------- Missed posts (the Mac was asleep or the app was closed) ----------
const missed = require('./missed');
api.get('/missed', (req, res) => res.json({ items: missed.list() }));
api.post('/missed/send', (req, res) => {
  const out = missed.send(Array.isArray(req.body?.targetIds) ? req.body.targetIds : null);
  scheduler.publishDue().catch(() => {});
  res.json(out);
});
api.post('/missed/skip', (req, res) => res.json(missed.skip(Array.isArray(req.body?.targetIds) ? req.body.targetIds : null)));

// ---------- Account check: green / yellow / red light per account ----------
const health = require('./health');
api.get('/accounts/health', (req, res) => res.json({ accounts: health.list() }));
api.post('/accounts/health/check', async (req, res, next) => {
  try { res.json({ accounts: await health.checkAll() }); } catch (err) { next(err); }
});

// ---------- Results: every post, with its status, live link, error and numbers ----------
api.get('/results', (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const until = new Date(Date.now() + 90 * 864e5).toISOString();
  const status = ['scheduled', 'published', 'failed', 'publishing', 'missed'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(`
    SELECT t.id AS target_id, t.post_id, t.status, t.held_at, t.permalink, t.error, t.published_at, t.views, t.likes, t.comments, t.shares,
           t.stats_updated_at, t.retry_at, p.scheduled_at, p.caption, p.title, p.media_file, p.media_type, p.media_source_url, p.ai,
           a.platform, a.name AS account_name, a.username
    FROM post_targets t JOIN posts p ON p.id=t.post_id JOIN accounts a ON a.id=t.account_id
    WHERE p.scheduled_at >= ? AND p.scheduled_at <= ? AND (? IS NULL OR a.platform = ?)
    ORDER BY p.scheduled_at DESC, t.id`).all(since, until, req.query.platform || null, req.query.platform || null)
    .map((r) => ({ ...r, status: r.held_at && r.status === 'scheduled' ? 'missed' : r.status, ai: Boolean(r.ai), ...mediaUrls(r) }));
  const counts = { all: rows.length };
  rows.forEach((r) => { counts[r.status] = (counts[r.status] || 0) + 1; });
  res.json({ days, items: rows.filter((r) => !status || r.status === status), counts });
});

api.get('/analytics', (req, res) => {
  const days = Number(req.query.days || 30);
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const before = new Date(Date.now() - 2 * days * 864e5).toISOString();
  const rows = (from, to) => db.prepare(`
    SELECT t.*, p.caption, p.title, p.media_type, p.media_file, p.media_source_url, p.scheduled_at, a.platform, a.name AS account_name
    FROM post_targets t JOIN posts p ON p.id=t.post_id JOIN accounts a ON a.id=t.account_id
    WHERE t.status='published' AND t.published_at >= ? AND t.published_at < ? ORDER BY t.published_at DESC`).all(from, to);
  const withMedia = (p) => ({ ...p, media_url: p.media_file ? `/media/${p.media_file}` : p.media_source_url || null, thumb_url: p.media_file ? `/thumb/${p.media_file}` : p.media_source_url || null });
  // TikTok videos posted outside Viral Post (by hand in the app): same shape, marked outside.
  const outside = (from, to) => db.prepare(`
    SELECT v.*, a.platform, a.name AS account_name FROM tiktok_videos v JOIN accounts a ON a.id=v.account_id
    WHERE v.created_at >= ? AND v.created_at < ?`).all(from, to).map((v) => ({
    id: `tt-${v.account_id}-${v.video_id}`, account_id: v.account_id, platform: v.platform, account_name: v.account_name,
    caption: v.caption, title: null, media_type: 'video', media_url: null, thumb_url: v.cover_url, permalink: v.share_url,
    published_at: v.created_at, likes: v.likes, comments: v.comments, shares: v.shares, views: v.views, outside: true,
  }));
  const posts = [...rows(since, '9999').map(withMedia), ...outside(since, '9999')]
    .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  const previous = [...rows(before, since), ...outside(before, since)]
    .map(({ account_id, platform, likes, comments, shares, views }) => ({ account_id, platform, likes, comments, shares, views }));
  const failed = db.prepare(`SELECT COUNT(*) AS n FROM post_targets t JOIN posts p ON p.id=t.post_id
    WHERE t.status='failed' AND p.scheduled_at >= ?`).get(since).n;
  const failedByAccount = Object.fromEntries(db.prepare(`SELECT t.account_id, COUNT(*) AS n FROM post_targets t JOIN posts p ON p.id=t.post_id
    WHERE t.status='failed' AND p.scheduled_at >= ? GROUP BY t.account_id`).all(since).map((r) => [r.account_id, r.n]));
  const followers = db.prepare(`
    SELECT a.id AS account_id, a.platform, a.name, a.picture_url, f.taken_on, f.followers
    FROM follower_snapshots f JOIN accounts a ON a.id=f.account_id
    WHERE f.taken_on >= ? ORDER BY f.taken_on`).all(before.slice(0, 10));
  // The big views counter: every view on every post you ever published, and how many came before
  // this period (so the growth line starts at the right height).
  const total = db.prepare(`SELECT COALESCE(SUM(views),0) AS views, COUNT(*) AS posts,
    COALESCE(SUM(CASE WHEN published_at < ? THEN views END),0) AS viewsBefore
    FROM post_targets WHERE status='published'`).get(since);
  const perPlatform = Object.fromEntries(db.prepare(`SELECT a.platform, COUNT(*) AS n FROM post_targets t JOIN accounts a ON a.id=t.account_id
    WHERE t.status='published' GROUP BY a.platform`).all().map((r) => [r.platform, r.n]));
  // Plus the TikTok videos posted by hand, so the big counter matches the accounts.
  const extra = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(views),0) AS views, COALESCE(SUM(CASE WHEN created_at < ? THEN views END),0) AS viewsBefore FROM tiktok_videos`).get(since);
  total.views += extra.views; total.posts += extra.n; total.viewsBefore += extra.viewsBefore;
  if (extra.n) perPlatform.tiktok = (perPlatform.tiktok || 0) + extra.n;
  // The same totals per account, for when Analytics is showing only some accounts (like Trinity).
  const byAccount = {};
  const addTotals = (r) => { const x = (byAccount[r.account_id] ||= { views: 0, posts: 0, viewsBefore: 0 }); x.views += r.views; x.posts += r.posts; x.viewsBefore += r.viewsBefore; };
  db.prepare(`SELECT account_id, COALESCE(SUM(views),0) AS views, COUNT(*) AS posts, COALESCE(SUM(CASE WHEN published_at < ? THEN views END),0) AS viewsBefore
    FROM post_targets WHERE status='published' GROUP BY account_id`).all(since).forEach(addTotals);
  db.prepare(`SELECT account_id, COALESCE(SUM(views),0) AS views, COUNT(*) AS posts, COALESCE(SUM(CASE WHEN created_at < ? THEN views END),0) AS viewsBefore
    FROM tiktok_videos GROUP BY account_id`).all(since).forEach(addTotals);
  const sendingNow = db.prepare(`SELECT COUNT(*) AS n FROM post_targets WHERE status='publishing'`).get().n;
  res.json({ days, posts, previous, failed, followers, since, total: { ...total, perPlatform, sendingNow }, byAccount, failedByAccount });
});

// Who commented on one published post, and what they said. Official APIs only; TikTok
// doesn't let apps read comments, so it just points to the post.
api.get('/analytics/comments/:targetId', async (req, res) => {
  const t = db.prepare(`SELECT t.id, t.external_post_id, t.permalink, t.comments AS count, a.platform, a.name AS account_name,
    a.external_id, a.access_token, a.username FROM post_targets t JOIN accounts a ON a.id=t.account_id
    WHERE t.id=? AND t.status='published'`).get(req.params.targetId);
  if (!t) return res.status(404).json({ error: 'That post is not published (or was removed).' });
  const out = { platform: t.platform, account: t.account_name, permalink: t.permalink, count: t.count };
  try {
    let r;
    if (t.platform === 'facebook') r = await meta.facebookComments(t, t.external_post_id);
    else if (t.platform === 'instagram') r = await meta.instagramComments(t, t.external_post_id);
    else if (t.platform === 'youtube') r = await youtube.videoComments(t, t.external_post_id);
    else r = { comments: [], note: "TikTok doesn't let apps read comments. Tap \"Open post\" to see them in TikTok." };
    if (r.needsReconnect) r.note = `${t.platform === 'facebook' ? 'Facebook' : 'Instagram'} needs one more permission to show comments. Go to Accounts and click "Connect Facebook & Instagram" again, then come back.`;
    else if (r.namesHidden) r.note = 'Facebook hid the names of the people who commented. Reconnect Facebook & Instagram in Accounts to allow names.';
    res.json({ ...out, ...r });
  } catch (e) {
    res.json({ ...out, comments: [], note: `Couldn't load comments right now: ${e.message}` });
  }
});

api.post('/analytics/refresh', async (req, res) => {
  await scheduler.refreshStats();
  res.json({ ok: true });
});

app.use('/api/clips', clipper.router);
// Activity history: writes down every change made in the CRM (who, what, when).
app.use('/api/crm', require('../crm/server/audit').middleware);
app.use('/api/crm/businesses', businesses.router);
app.use('/api/crm/pipelines', pipelines.router);
app.use('/api/crm/inbox', inbox.router);
app.use('/api/crm/fields', require('../crm/server/fields').router);
app.use('/api/crm/invoices', invoices.router);
app.use('/api/crm/team', team.router);
app.use('/api/crm/me', team.me);
app.use('/api/crm/reviews', reviews.router);
app.use('/api/crm/quotes', quotes.router);
app.use('/api/crm/sites', sites.router);
app.use('/api/crm/reports', require('../crm/server/reports').router);
app.use('/api/crm/chat', require('../crm/server/chat').router);
app.use('/api/crm/products', require('../crm/server/products').router);
app.use('/api/crm/portal', require('../crm/server/portal').router);
app.use('/api/crm/courses', require('../crm/server/courses').router);
app.use('/api/crm/events', require('../crm/server/events').router);
app.use('/api/crm/lists', require('../crm/server/lists').router);
app.use('/api/crm/giftcards', require('../crm/server/giftcards').router);
app.use('/api/crm/loyalty', require('../crm/server/loyalty').router);
app.use('/api/crm/funnels', require('../crm/server/funnels').router);
app.use('/api/crm/coupons', require('../crm/server/coupons').router);
app.use('/api/crm/referrals', require('../crm/server/referrals').router);
app.use('/api/crm/community', require('../crm/server/community').router);
app.use('/api/crm/plans', require('../crm/server/plans').router);
app.use('/api/crm/checkouts', require('../crm/server/checkouts').router);
app.use('/api/crm/contracts', require('../crm/server/contracts').router);
app.use('/api/crm/blog', require('../crm/server/blog').router);
app.use('/api/crm/social', require('../crm/server/social').router);
app.use('/api/crm/taskboard', require('../crm/server/tasks').router);
app.use('/api/crm/biztemplates', require('../crm/server/snapshots').router);
app.use('/api/crm/backups', require('../crm/server/backups').router);
app.use('/api/crm/duplicates', require('../crm/server/dupes').router);
app.use('/api/crm/audit', require('../crm/server/audit').router);
app.use('/api/crm', crmDashboard.router);
app.use('/api/crm/forms', forms.router);
app.use('/api/crm/booking', booking.router);
app.use('/api/crm/automations', automations.router);
app.use('/api/crm/email', campaigns.router);
// Website sign-ups (see website.js): status for the Forms tab, and a "check now" button.
app.get('/api/crm/website', (req, res) => res.json({ ...website.status(), calendar: gcal.status() }));
app.post('/api/crm/website/check', async (req, res) => {
  const [w, g] = await Promise.all([website.check(), gcal.check()]);
  res.json({ ...w, booked: g.added || 0, error: w.error || g.error, ...website.status(), calendar: gcal.status() });
});
app.use('/api/crm', crm.router);
app.use('/api', api);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

// Each app runs its own background work: Viral Post publishes posts, Viral Touch CRM runs
// follow-ups, automations and emails, Viral Clips makes videos.
// One program with no APP (customer copies) runs all of it.
// Node stops any request that takes over 5 minutes, which cut off big uploads (a two hour video
// is many GB). Uploads may now take as long as they need.
function longUploads(server) {
  server.requestTimeout = 0;
  return server;
}

function startApp() {
  // The owner's copy on the sign-up site only shows the real data: the Mac's own programs
  // already publish posts and run the CRM, so it starts no background work (no double posting).
  const runs = (key) => process.env.NO_JOBS !== '1' && (!ownApp || ownApp.key === key);
  if (runs('scheduler')) scheduler.start();
  // On the Mac: posts Claude prepared in imports/ go onto the calendar by themselves.
  if (ownApp && runs('scheduler')) require('./autoimport').start();
  // On the Mac: one time, remove the titles from posts not sent yet (Daniel asked 2026-12-11).
  if (ownApp && runs('scheduler')) require('./cleartitles').runOnce('clear-titles-2026-12-11').catch((err) => console.error('[titles]', err.message));
  // On the Mac: one time, back up the database, then turn the Made with AI switch on for Trinity's
  // Facebook Page and Instagram only (Daniel asked 2027-01-01).
  if (ownApp && runs('scheduler')) require('./aiaccounts').runOnce('meta-ai-trinity-2027-01-01').catch((err) => console.error('[ai-label]', err.message));
  // On the Mac: one time, add the Made with AI label to Trinity's Facebook posts that are already
  // up (one reel went out before the switch and Facebook stopped recommending it; Daniel 2027-01-02).
  if (ownApp && runs('scheduler')) setTimeout(() => require('./aibackfill').runOnce('fb-ai-label-live-posts-2027-01-02').catch((err) => console.error('[ai-label]', err.message)), 90e3).unref();
  if (ownApp && runs('scheduler')) setTimeout(() => require('./spread').runOnce('spread-v1').catch((err) => console.error('[spread]', err.message)), 60e3).unref();
  if (runs('crm') && appsOnKeys.has('crm')) scheduler.startCrm();
  if (runs('clips') && appsOnKeys.has('clips')) clipper.start();
  // On the Mac: install new versions by themselves (see autoupdate.js).
  if (ownApp) require('./autoupdate').start(ownApp.key, { busy: () => (ownApp.key === 'clips' ? clipper.isBusy() : ownApp.key === 'scheduler' ? scheduler.isBusy() : false) });
  const port = ownApp && !process.env.PORT ? apps.portOf(ownApp) : config.port;
  const args = config.host ? [port, config.host] : [port];
  const server = app.listen(...args, () => console.log(`${ownApp ? ownApp.name : 'Viral Post'} running at http://localhost:${port}`));
  longUploads(server);
}

if (require.main === module) startApp();

module.exports = app;
module.exports.startApp = startApp;
module.exports.longUploads = longUploads;
