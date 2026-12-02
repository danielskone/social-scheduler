// npm run reviewer : makes (or refreshes) a login for the Meta, Google or TikTok app reviewer,
// with free access, and shows the email and password to paste into the review form.
// Run it on the Mac that runs the customer site (npm run beta). Safe to run again: it only
// gives the same reviewer login a new password.
const crypto = require('crypto');
const path = require('path');
const root = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
const { createStore } = require('../src/saas/store');

const EMAIL = process.argv[2] || 'app-review@viralattraction.com';

function makePassword() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const pick = (n) => Array.from(crypto.randomBytes(n), (b) => abc[b % abc.length]).join('');
  return `Review-${pick(5)}-${pick(5)}`;
}

function makeReviewer({ dir, email = EMAIL, password = makePassword() } = {}) {
  const store = createStore(dir);
  let user = store.getUserByEmail(email);
  if (user) store.setPassword(user.id, password);
  else user = store.createUser({ email, name: 'App Reviewer', password, acceptedTerms: true });
  store.update(user.id, { status: 'free' });
  store.db.close();
  return { email, password };
}

module.exports = { makeReviewer, makePassword };

if (require.main === module) {
  const dir = process.env.SAAS_DIR || path.join(root, 'saas-data');
  const site = (process.env.SAAS_PUBLIC_URL || 'https://viralpost.tail90f661.ts.net').replace(/\/$/, '');
  const { email, password } = makeReviewer({ dir });
  console.log(`
REVIEWER LOGIN READY (free access, its own empty Viral Post).
Paste these into the review form, under test instructions:

Website: ${site}/login
Email: ${email}
Password: ${password}

Running this again makes a new password for the same login.`);
}
