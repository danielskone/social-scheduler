// Getting ready to sell: honest platform list on the welcome page, and a reviewer login.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pages = require('../src/saas/pages');
const { createStore, access } = require('../src/saas/store');
const { makeReviewer } = require('../scripts/reviewer');

test('welcome page names only the platforms customers can connect', () => {
  const html = pages.welcome({ priceLabel: '$19/month', trialDays: 90, signupsOpen: true, beta: false, platforms: ['Facebook', 'Instagram'] });
  assert.match(html, /Schedule to Facebook and Instagram,/);
  assert.doesNotMatch(html, /TikTok|YouTube/);
  assert.match(html, /\$19\/month/);
  assert.match(html, /90-day free trial/);
});

test('a beta with open sign-ups shows the sign-up button, not "invite only"', () => {
  const html = pages.welcome({ priceLabel: '$19/month', trialDays: 90, signupsOpen: true, beta: true, platforms: ['Facebook', 'Instagram'] });
  assert.match(html, /Start free trial/);
  assert.doesNotMatch(html, /invite only/);
});

test('npm run reviewer makes a free login, and running it again only changes the password', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-reviewer-'));
  const first = makeReviewer({ dir });
  assert.match(first.password, /^Review-[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
  const second = makeReviewer({ dir });
  assert.notStrictEqual(first.password, second.password);
  const store = createStore(dir);
  const users = store.listUsers();
  assert.strictEqual(users.length, 1);
  assert.strictEqual(users[0].status, 'free');
  assert.ok(access(users[0]).ok);
  assert.ok(store.verifyLogin(first.email, second.password));
  assert.ok(!store.verifyLogin(first.email, first.password));
  store.db.close();
});
