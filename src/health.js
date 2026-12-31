// "Account check": a green, yellow or red light for each connected account on the Accounts page.
//   green  = the sign-in works
//   yellow = it works, but runs out within 7 days: Reconnect soon
//   red    = signed out: Reconnect now, or posts to it will fail
//   grey   = couldn't check right now (no internet); tries again later
// Checked every 6 hours (and with the "Check now" button). Your phone buzzes once a day for each
// yellow or red account. Only the answer is kept; sign-ins (access tokens) are never shown or logged.
const db = require('./db');
const meta = require('./meta');
const youtube = require('./youtube');
const tiktok = require('./tiktok');

const SOON_DAYS = 7;
const NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };
const SIGNED_OUT = /invalid_grant|expired|revoked|unauthori[sz]ed|access_token_invalid|session|re-?connect|\(code 190\)|no longer works|permission/i;

// Error text can quote what was sent; make sure no sign-in key ever ends up in a message.
const clean = (msg, account) => {
  let m = String(msg || '').slice(0, 300);
  for (const secret of secretsOf(account)) if (secret && secret.length > 8) m = m.split(secret).join('…');
  return m.replace(/(access_token|refresh_token|input_token)=[^&\s]+/gi, '$1=…');
};
function secretsOf(account) {
  const out = [account.access_token];
  try { const t = JSON.parse(account.access_token); out.push(t.access, t.refresh); } catch { /* plain */ }
  return out.filter(Boolean).map(String);
}

async function checkOne(a, now = Date.now()) {
  let r;
  try {
    if (a.platform === 'facebook' || a.platform === 'instagram') r = await meta.tokenInfo(a);
    else if (a.platform === 'youtube') r = await youtube.checkToken(a);
    else if (a.platform === 'tiktok') r = await tiktok.checkToken(a, { connectedAt: a.connected_at || a.created_at });
    else r = { valid: true };
  } catch (err) {
    const msg = clean(err.message, a);
    const out = SIGNED_OUT.test(msg) || err.code === 190
      ? { state: 'bad', message: `${NAMES[a.platform]} signed this account out. Tap Reconnect. (${msg})` }
      : { state: 'unknown', message: `Couldn't check right now: ${msg}` };
    return { ...out, expires_at: null };
  }
  if (!r.valid) return { state: 'bad', message: `${NAMES[a.platform]} signed this account out. Tap Reconnect.${r.error ? ` (${clean(r.error, a)})` : ''}`, expires_at: null };
  const exp = r.expiresAt ? Date.parse(r.expiresAt) : null;
  const day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
  if (exp && exp <= now) return { state: 'bad', message: `The sign-in ran out on ${day(exp)}. Tap Reconnect.`, expires_at: r.expiresAt };
  if (exp && exp - now < SOON_DAYS * 864e5) {
    const days = Math.max(1, Math.ceil((exp - now) / 864e5));
    return { state: 'soon', message: `Works, but the sign-in runs out in ${days} day${days === 1 ? '' : 's'} (${day(exp)}). Tap Reconnect before then.`, expires_at: r.expiresAt };
  }
  return { state: 'ok', message: exp ? `Works. Sign-in good until ${r.estimated ? 'about ' : ''}${day(exp)}.` : 'Works.', expires_at: r.expiresAt || null };
}

let checking = null;
async function checkAll({ alert = false, now = Date.now(), notify = require('./notify') } = {}) {
  if (checking) return checking;
  checking = (async () => {
    const save = db.prepare(`INSERT INTO account_health (account_id, state, message, expires_at, checked_at) VALUES (?,?,?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET state=excluded.state, message=excluded.message, expires_at=excluded.expires_at, checked_at=excluded.checked_at`);
    const warn = [];
    const today = new Date(now).toISOString().slice(0, 10);
    for (const a of db.prepare('SELECT * FROM accounts ORDER BY platform, name').all()) {
      const h = await checkOne(a, now);
      save.run(a.id, h.state, h.message, h.expires_at, new Date(now).toISOString());
      if (alert && (h.state === 'bad' || h.state === 'soon')) {
        const w = db.prepare('SELECT warned_on FROM account_health WHERE account_id=?').get(a.id);
        if (w?.warned_on !== today) {
          warn.push(`${h.state === 'bad' ? '🔴' : '🟡'} ${NAMES[a.platform]} ${a.name}: ${h.message}`);
          db.prepare('UPDATE account_health SET warned_on=? WHERE account_id=?').run(today, a.id);
        }
      }
    }
    if (warn.length) {
      await notify.send('Account check: reconnect soon', `${warn.join('\n')}\nOpen Viral Post > Accounts and tap Reconnect.`, { priority: 'high', tags: 'warning' }).catch(() => {});
    }
    return list();
  })();
  try { return await checking; } finally { checking = null; }
}

// What the Accounts page shows. No sign-in keys in here.
function list() {
  return db.prepare(`SELECT a.id AS account_id, a.platform, a.name, h.state, h.message, h.expires_at, h.checked_at
    FROM accounts a LEFT JOIN account_health h ON h.account_id=a.id ORDER BY a.platform, a.name`).all()
    .map((r) => ({ ...r, state: r.state || 'unknown', message: r.message || 'Not checked yet.' }));
}

module.exports = { checkAll, checkOne, list, SOON_DAYS };
