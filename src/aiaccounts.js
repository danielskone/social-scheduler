// Daniel asked (2027-01-01): Trinity is an AI model, so her Facebook and Instagram posts carry
// Meta's "Made with AI" label. Runs once on the Mac (remembered by name):
//   1. saves a copy of the database in data/backups (before-ai-label-....db),
//   2. turns the Made with AI switch on for exactly these two accounts, and off for every other
//      Facebook and Instagram account (TikTok and YouTube switches are left as they are),
//   3. buzzes the phone with what it did.
// Accounts, posts and posting times are otherwise untouched.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const config = require('./config');

db.exec(`CREATE TABLE IF NOT EXISTS one_time_fixes (
  name TEXT PRIMARY KEY,
  changed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const TRINITY = [
  { platform: 'facebook', match: (a) => norm(a.name) === 'trinity outfit ideas', label: 'Facebook "Trinity Outfit Ideas"' },
  { platform: 'instagram', match: (a) => norm(a.username) === 'trinity192styles', label: 'Instagram @trinity192styles' },
];
const norm = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();

async function backup() {
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `before-ai-label-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  await db.backup(file);
  return file;
}

// Returns { on: [labels], missing: [labels], turnedOff: n }.
function run() {
  const meta = db.prepare(`SELECT id, platform, name, username, ai FROM accounts WHERE platform IN ('facebook','instagram')`).all();
  const on = [], missing = [], ids = new Set();
  for (const t of TRINITY) {
    const found = meta.filter((a) => a.platform === t.platform && t.match(a));
    if (found.length === 1) { ids.add(found[0].id); on.push(t.label); } else missing.push(t.label);
  }
  const set = db.prepare('UPDATE accounts SET ai=? WHERE id=?');
  let turnedOff = 0;
  db.transaction(() => {
    for (const a of meta) {
      const want = ids.has(a.id) ? 1 : 0;
      if (a.ai !== want) { set.run(want, a.id); if (!want) turnedOff++; }
    }
  })();
  return { on, missing, turnedOff };
}

async function runOnce(name, { notify = require('./notify') } = {}) {
  if (db.prepare('SELECT 1 FROM one_time_fixes WHERE name=?').get(name)) return null;
  const file = await backup(); // no backup, no change (an error here stops it; it tries again next start)
  const r = run();
  db.prepare('INSERT INTO one_time_fixes (name, changed) VALUES (?, ?)').run(name, r.on.length);
  console.log(`[ai-label] backup ${path.basename(file)}; Made with AI on for: ${r.on.join(', ') || 'none'}; not found: ${r.missing.join(', ') || 'none'}`);
  const lines = [];
  if (r.on.length) lines.push(`Made with AI label is on for ${r.on.join(' and ')}.`);
  if (r.missing.length) lines.push(`Not found: ${r.missing.join(' and ')}. Open Accounts and tick Made with AI on it.`);
  lines.push('Every other Facebook and Instagram account stays off.');
  await notify.send('AI label set up', lines.join('\n'), { tags: 'robot' }).catch(() => {});
  return r;
}

module.exports = { run, runOnce, backup };
