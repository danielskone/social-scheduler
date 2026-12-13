// The sign-up, sign-in, account and owner pages of the sellable version. Plain HTML, no
// build step, works on phones.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
:root{--bg:#f6f7fb;--card:#fff;--text:#111827;--muted:#6b7280;--line:#e5e7eb;--brand:#7c3aed;--brand2:#db2777;--bad:#b91c1c;--good:#047857}
@media (prefers-color-scheme:dark){:root{--bg:#0b0d12;--card:#151821;--text:#f3f4f6;--muted:#9ca3af;--line:#262a36}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
a{color:var(--brand)}main{max-width:440px;margin:0 auto;padding:32px 16px}main.wide{max-width:960px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px;margin-bottom:16px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px;margin-bottom:20px;text-decoration:none;color:var(--text)}
.logo img{width:40px;height:40px;border-radius:10px}
h1{font-size:24px;margin:0 0 6px}h2{font-size:18px;margin:0 0 10px}p{margin:0 0 12px}.muted{color:var(--muted)}.small{font-size:14px}
label{display:block;font-weight:600;font-size:14px;margin:14px 0 4px}
input[type=text],input[type=email],input[type=password],input[type=number],select{width:100%;font:inherit;padding:11px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--text)}
.check{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:14px}.check input{margin-top:4px}
.btn{display:inline-block;font:inherit;font-weight:600;padding:11px 18px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);cursor:pointer;text-decoration:none}
.btn.primary{background:linear-gradient(90deg,var(--brand),var(--brand2));border:0;color:#fff}.btn.full{width:100%;margin-top:18px}
.err{color:var(--bad);font-weight:600}.ok{color:var(--good);font-weight:600}
.pill{display:inline-block;padding:2px 10px;border-radius:99px;font-size:13px;font-weight:600;background:var(--line)}
.pill.good{background:#d1fae5;color:#065f46}.pill.bad{background:#fee2e2;color:#991b1b}
.hero{text-align:center;padding:24px 0}.hero h1{font-size:34px}.row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:16px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
.scroll{overflow-x:auto}td form{display:inline}td .btn{padding:5px 10px;font-size:13px;margin:2px 0}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:8px 0 18px}.feat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px}
.feat .ico{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;margin-bottom:10px}
.feat .ico svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.feat h3{margin:0 0 4px;font-size:17px}.feat p{margin:0;color:var(--muted);font-size:15px}
.steps3{counter-reset:s;list-style:none;padding:0;margin:0}.steps3 li{counter-increment:s;display:flex;gap:12px;align-items:flex-start;margin:0 0 12px}
.steps3 li::before{content:counter(s);flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;color:#fff;background:linear-gradient(135deg,var(--brand),var(--brand2))}
.trust{display:flex;gap:6px 16px;flex-wrap:wrap;justify-content:center;color:var(--muted);font-size:14px;margin-top:10px}.btn.big{padding:14px 26px;font-size:17px}
[hidden]{display:none!important}
`;

function layout(title, body, { wide = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} · Viral Post</title>
<link rel="icon" href="/icons/icon-192.png"><link rel="apple-touch-icon" href="/icons/icon-192.png"><link rel="manifest" href="/manifest.webmanifest">
<meta name="application-name" content="Viral Post"><meta name="apple-mobile-web-app-title" content="Viral Post"><meta name="theme-color" content="#7c3aed">
<style>${CSS}</style></head>
<body><main class="${wide ? 'wide' : ''}"><a class="logo" href="/"><img src="/icons/icon-192.png" alt="">Viral Post</a>${body}</main><script src="/install.js" defer></script></body></html>`;
}

const msg = (error, ok) => `${error ? `<p class="err">${esc(error)}</p>` : ''}${ok ? `<p class="ok">${esc(ok)}</p>` : ''}`;

// Only name the platforms customers can really connect (YouTube and TikTok stay off for
// customers until Google's and TikTok's reviews pass: SAAS_YOUTUBE / SAAS_TIKTOK).
function platformList(platforms = ['Facebook', 'Instagram', 'TikTok', 'YouTube']) {
  return platforms.length > 1 ? `${platforms.slice(0, -1).join(', ')} and ${platforms[platforms.length - 1]}` : platforms.join('');
}

function welcome({ priceLabel, trialDays, signupsOpen, beta, platforms }) {
  if (beta && !signupsOpen) {
    return layout('Beta test', `
<div class="hero">
  <h1>Viral Post beta</h1>
  <p class="muted">Schedule your posts, track what works, and keep your contacts in a simple CRM.</p>
  <p>This beta is <b>invite only</b>. If you got an invite link, open it to make your password. Already done that? Sign in.</p>
  <div class="row"><a class="btn primary" href="/login">Sign in</a></div>
</div>
<p class="muted small" style="text-align:center"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>`);
  }
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const install = '<button type="button" class="btn" data-install hidden>Install the app</button>';
  return layout('Schedule your social posts', `
<div class="hero">
  <h1>Post everywhere, without the work</h1>
  <p class="muted">Write a post once. Viral Post puts it on ${esc(platformList(platforms))} at the time you pick, even when you are busy.</p>
  <p><b>${esc(priceLabel)}</b>${trialDays ? ` · ${trialDays} days free` : ''}</p>
  <div class="row">${signupsOpen ? '<a class="btn primary big" href="/signup">Start free trial</a>' : ''}<a class="btn big" href="/login">Sign in</a></div>
  <div class="trust"><span>✓ No card needed to start</span><span>✓ Cancel any time</span><span>✓ Works on iPhone, Android, Mac and PC</span></div>
</div>
<div class="feats">
  <div class="feat"><div class="ico">${svg('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>')}</div><h3>Plan a month in one sitting</h3><p>Pick a day and time, or tap Tomorrow 9 AM. Drag posts around on the calendar.</p></div>
  <div class="feat"><div class="ico">${svg('<circle cx="6.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><path d="M8.6 8.3 20 18M8.6 15.7 20 6"/>')}</div><h3>Long video to short clips</h3><p>Viral Clips finds the best parts of a long video and adds captions, ready for Reels.</p></div>
  <div class="feat"><div class="ico">${svg('<path d="M5 20V12M10 20V6M15 20v-9M20 20V9"/>')}</div><h3>See what works</h3><p>Likes, comments, shares and views for every post, in one place.</p></div>
</div>
<div class="card">
  <h2>How it works</h2>
  <ol class="steps3"><li><span><b>Make your free account.</b> It takes a minute.</span></li><li><span><b>Connect your Facebook Page and Instagram.</b> Sign in with Facebook. Your password stays with Facebook.</span></li><li><span><b>Write a post and pick a time.</b> Viral Post does the rest.</span></li></ol>
  <div class="row" style="justify-content:flex-start">${signupsOpen ? '<a class="btn primary" href="/signup">Start free trial</a>' : ''}${install}</div>
</div>
<p class="muted small" style="text-align:center"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>`, { wide: true });
}

function signup({ error = '', values = {}, trialDays, signupsOpen, owner = false }) {
  if (!signupsOpen) return layout('Sign up', '<div class="card"><h1>Sign-ups are closed</h1><p class="muted">New accounts are not open right now. If you already have one, <a href="/login">sign in</a>.</p></div>');
  return layout('Create your account', `
<form class="card" method="post" action="/signup">
  <h1>${owner ? 'Make your owner account' : 'Create your account'}</h1>
  <p class="muted">${owner ? 'Use the owner email you gave Viral Post. Testers can\'t sign up here; you invite them from the Customers page.' : trialDays ? `Free for ${trialDays} days. No card needed to start.` : 'Takes less than a minute.'}</p>
  ${owner ? '<input type="hidden" name="owner" value="1">' : ''}
  ${msg(error)}
  <label for="name">Your name</label><input id="name" type="text" name="name" autocomplete="name" value="${esc(values.name)}" required maxlength="100">
  <label for="email">Email</label><input id="email" type="email" name="email" autocomplete="email" value="${esc(values.email)}" required maxlength="200">
  <label for="password">Password (8 or more characters)</label><input id="password" type="password" name="password" autocomplete="new-password" minlength="8" required>
  <label class="check"><input type="checkbox" name="terms" value="1" required> <span>I agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>
  <button class="btn primary full" type="submit">Create account</button>
  <p class="muted small" style="margin-top:14px">Already have an account? <a href="/login">Sign in</a></p>
</form>
${owner ? '' : '<div class="trust"><span>✓ No card needed to start</span><span>✓ Cancel any time</span></div>'}`);
}

function login({ error = '', ok = '', email = '', signupsOpen }) {
  return layout('Sign in', `
<form class="card" method="post" action="/login">
  <h1>Sign in</h1>
  ${msg(error, ok)}
  <label for="email">Email</label><input id="email" type="email" name="email" autocomplete="username" value="${esc(email)}" required autofocus>
  <label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" required>
  <button class="btn primary full" type="submit">Sign in</button>
  <p class="muted small" style="margin-top:14px"><a href="/forgot">Forgot your password?</a>${signupsOpen ? ' · <a href="/signup">Create an account</a>' : ''}</p>
</form>`);
}

function forgot({ error = '', ok = '', canEmail }) {
  return layout('Forgot password', `
<form class="card" method="post" action="/forgot">
  <h1>Forgot your password?</h1>
  ${msg(error, ok)}
  ${canEmail ? `<p class="muted">Type your email and we'll send you a link to pick a new password.</p>
  <label for="email">Email</label><input id="email" type="email" name="email" autocomplete="email" required>
  <button class="btn primary full" type="submit">Send reset link</button>` : '<p class="muted">Email the person who gave you Viral Post and they can send you a reset link.</p>'}
  <p class="muted small" style="margin-top:14px"><a href="/login">Back to sign in</a></p>
</form>`);
}

function reset({ token, error = '' }) {
  return layout('Pick a new password', `
<form class="card" method="post" action="/reset">
  <h1>Pick a new password</h1>
  ${msg(error)}
  <input type="hidden" name="token" value="${esc(token)}">
  <label for="password">New password (8 or more characters)</label><input id="password" type="password" name="password" autocomplete="new-password" minlength="8" required autofocus>
  <button class="btn primary full" type="submit">Save new password</button>
</form>`);
}

function invite({ token, user, beta, error = '' }) {
  if (!user) return layout('Invite', `<div class="card"><h1>Link expired</h1>${msg(error)}<p class="muted">Ask the person who invited you for a new link. Already have a password? <a href="/login">Sign in</a>.</p></div>`);
  return layout('Welcome', `
<form class="card" method="post" action="/invite">
  <h1>Welcome${user.name ? `, ${esc(user.name.split(' ')[0])}` : ''}!</h1>
  <p class="muted">${beta ? 'You\'re invited to test Viral Post. ' : ''}Pick a password and you're in. You'll sign in with <b>${esc(user.email)}</b>.</p>
  ${msg(error)}
  <input type="hidden" name="token" value="${esc(token)}">
  ${user.name ? '' : '<label for="name">Your name</label><input id="name" type="text" name="name" autocomplete="name" maxlength="100">'}
  <input type="email" name="email" value="${esc(user.email)}" autocomplete="username" hidden>
  <label for="password">Password (8 or more characters)</label><input id="password" type="password" name="password" autocomplete="new-password" minlength="8" required autofocus>
  ${user.accepted_terms_at ? '' : '<label class="check"><input type="checkbox" name="terms" value="1" required> <span>I agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>'}
  <button class="btn primary full" type="submit">Save password and open Viral Post</button>
</form>`);
}

// The message the owner sends a new tester (also emailed when email is set up).
function inviteText({ name, link }) {
  return `Hi${name ? ` ${name.split(' ')[0]}` : ''}! I'd love your help testing my social media scheduler, Viral Post.

1. Open this link and pick a password (the link works for 14 days):
${link}
2. Go to Accounts and connect your Facebook Page or Instagram. I have to add you as a tester in Facebook first, so tell me your Facebook name.
3. Schedule a post or two, and tell me anything that's confusing.

Thank you!`;
}

const STATUS = {
  trialing: ['Free trial', ''], active: ['Paid', 'good'], free: ['Free access', 'good'],
  past_due: ['Payment problem', 'bad'], canceled: ['Ended', 'bad'], disabled: ['Turned off', 'bad'],
};
const statusPill = (s) => { const [t, c] = STATUS[s] || [s, '']; return `<span class="pill ${c}">${esc(t)}</span>`; };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

function account({ user, access, billingEnabled, priceLabel, settings, error = '', ok = '', isAdmin, teammate, owner, team = [], teamInvite = null }) {
  if (teammate) {
    return layout('Your account', `
<div class="top"><h1>Your account</h1><div>${access.ok ? '<a class="btn primary" href="/">Open Viral Post</a> ' : ''}<a class="btn" href="/logout">Sign out</a></div></div>
${msg(error, ok)}
<div class="card"><h2>Team</h2><p>You're on <b>${esc((owner && (owner.name || owner.email)) || 'a')}</b>'s team. You use their apps and their plan.</p>
${access.ok ? '' : '<p class="err">Their plan needs attention. Ask them to open their Account page.</p>'}</div>
<form class="card" method="post" action="/account/password">
  <h2>Change password</h2>
  <label for="current">Current password</label><input id="current" type="password" name="current" autocomplete="current-password" required>
  <label for="password">New password</label><input id="password" type="password" name="password" autocomplete="new-password" minlength="8" required>
  <button class="btn full" type="submit">Change password</button>
</form>
<p class="muted small">Signed in as ${esc(user.email)} · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>`);
  }
  const trialLeft = user.trial_ends_at ? Math.ceil((Date.parse(user.trial_ends_at) - Date.now()) / 864e5) : 0;
  let plan = '';
  if (user.status === 'trialing') plan = trialLeft > 0 ? `<p>Your free trial has <b>${trialLeft} day${trialLeft === 1 ? '' : 's'}</b> left (until ${day(user.trial_ends_at)}).</p>` : '<p class="err">Your free trial has ended. Subscribe to keep posting.</p>';
  else if (user.status === 'active') plan = `<p>Thanks for being a customer!${user.current_period_end ? ` Next payment around ${day(user.current_period_end)}.` : ''}</p>`;
  else if (user.status === 'past_due') plan = '<p class="err">Your last payment didn\'t go through. Please update your card.</p>';
  else if (user.status === 'canceled') plan = '<p class="err">Your subscription has ended. Subscribe again to keep posting.</p>';
  else if (user.status === 'free') plan = '<p>You have free access.</p>';
  else if (user.status === 'disabled') plan = '<p class="err">This account has been turned off. Please contact support.</p>';

  let buttons = '';
  if (billingEnabled && user.status !== 'free' && user.status !== 'disabled') {
    if (user.stripe_customer_id && ['active', 'past_due'].includes(user.status)) buttons = '<form method="post" action="/billing/portal"><button class="btn" type="submit">Change card, receipts or cancel</button></form>';
    else buttons = `<form method="post" action="/billing/checkout"><button class="btn primary" type="submit">Subscribe · ${esc(priceLabel)}</button></form>${user.status === 'trialing' && trialLeft > 2 ? `<p class="muted small" style="margin-top:8px">You won't be charged until your free days end on ${day(user.trial_ends_at)}.</p>` : ''}`;
  } else if (!billingEnabled && !access.ok && user.status !== 'disabled') {
    buttons = '<p class="muted">Payments are not switched on yet. Please contact support to keep using Viral Post.</p>';
  }

  const s = settings || {};
  const field = (k, label, type = 'text', ph = '') => `<label for="${k}">${label}</label><input id="${k}" type="${type}" name="${k}" value="${type === 'password' ? '' : esc(s[k])}" placeholder="${esc(type === 'password' && s[k] ? '(saved, leave empty to keep)' : ph)}" autocomplete="off">`;

  return layout('Your account', `
<div class="top"><h1>Your account</h1><div>${access.ok ? '<a class="btn primary" href="/">Open Viral Post</a> ' : ''}${isAdmin ? '<a class="btn" href="/admin">Customers</a> ' : ''}<button type="button" class="btn" data-install hidden>Install the app</button> <a class="btn" href="/logout">Sign out</a></div></div>
${msg(error, ok)}
<div class="card"><h2>Plan ${statusPill(user.status)}</h2>${plan}${buttons}</div>
<form class="card" method="post" action="/account/email">
  <h2>Email sending (for CRM emails)</h2>
  <p class="muted small">Viral Post sends your CRM emails from <b>your own</b> mailbox (for example your Hostinger, Google Workspace or Outlook email). Your provider shows these settings under "SMTP" or "mail apps". Every email includes your mailing address and an unsubscribe line, as US law (CAN-SPAM) requires.</p>
  ${field('EMAIL_FROM', 'Your email address', 'email', 'you@yourbusiness.com')}
  ${field('EMAIL_FROM_NAME', 'Name people see', 'text', 'Your Business')}
  ${field('EMAIL_MAILING_ADDRESS', 'Mailing address (required by law, a PO box is fine)', 'text', 'PO Box 123, Town, ST 12345')}
  ${field('SMTP_HOST', 'Outgoing mail server (SMTP)', 'text', 'smtp.hostinger.com')}
  ${field('SMTP_PORT', 'SMTP port', 'number', '465')}
  ${field('SMTP_USER', 'Mailbox login (usually your email)', 'text')}
  ${field('SMTP_PASS', 'Mailbox password', 'password')}
  ${field('IMAP_HOST', 'Incoming mail server (IMAP, for Conversations and unsubscribe replies)', 'text', 'imap.hostinger.com')}
  ${field('BOOKING_TIMEZONE', 'Your time zone', 'text', 'America/New_York')}
  <button class="btn primary full" type="submit">Save email settings</button>
</form>
<div class="card"><h2>Your team</h2>
  <p class="muted small">Add the people who help you. Each one gets their own login and uses your apps, contacts and plan. They can't see this page's billing or email settings. Up to 10 people.</p>
  ${teamInvite ? `<p class="ok">${esc(teamInvite.user.email)} was added. ${teamInvite.emailed ? 'An invite email is on its way. You can also send them this link:' : 'Send them this link to pick their password (works for 14 days):'}</p>
  <textarea readonly rows="3" style="width:100%;font:inherit;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--text)" onclick="this.select()">${esc(teamInvite.link)}</textarea>` : ''}
  ${team.length ? `<table style="width:100%;margin:8px 0">${team.map((t) => `<tr><td><b>${esc(t.name || '-')}</b><br><span class="muted small">${esc(t.email)} · ${t.last_login_at ? `last in ${day(t.last_login_at)}` : 'not signed in yet'}</span></td>
    <td style="text-align:right"><form method="post" action="/account/team/${t.id}/remove" onsubmit="return confirm('Remove ${esc(t.email)} from your team?')"><button class="btn" type="submit">Remove</button></form></td></tr>`).join('')}</table>` : '<p class="muted">Nobody yet.</p>'}
  <form method="post" action="/account/team">
    <label for="tm-name">Their name</label><input id="tm-name" type="text" name="name" maxlength="100">
    <label for="tm-email">Their email</label><input id="tm-email" type="email" name="email" maxlength="200" required>
    <button class="btn primary full" type="submit">Add to my team</button>
  </form>
</div>
<form class="card" method="post" action="/account/password">
  <h2>Change password</h2>
  <label for="current">Current password</label><input id="current" type="password" name="current" autocomplete="current-password" required>
  <label for="password">New password</label><input id="password" type="password" name="password" autocomplete="new-password" minlength="8" required>
  <button class="btn full" type="submit">Change password</button>
</form>
<p class="muted small">Signed in as ${esc(user.email)} · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>`);
}

function admin({ users, running, billingEnabled, beta, notice = '', invite: inv = null, error = '', values = {} }) {
  const rows = users.map((u) => `<tr>
<td>${u.id}</td><td><b>${esc(u.name || '-')}</b><br><span class="muted">${esc(u.email)}</span></td>
<td>${statusPill(u.status)}${u.role === 'admin' ? ' <span class="pill">owner</span>' : ''}${u.status === 'trialing' ? `<br><span class="muted">until ${day(u.trial_ends_at)}</span>` : ''}</td>
<td>${day(u.created_at)}<br><span class="muted">${u.last_login_at ? `last in ${day(u.last_login_at)}` : 'never signed in'}</span></td>
<td>${running(u.id) ? '<span class="pill good">running</span>' : '<span class="pill">stopped</span>'}</td>
<td>${u.role === 'admin' ? '' : ['free:Give free access', 'trial:Add 14 trial days', 'disable:Turn off', 'enable:Turn back on', 'reset:Make reset link']
    .map((a) => { const [act, label] = a.split(':'); return `<form method="post" action="/admin/users/${u.id}"><input type="hidden" name="action" value="${act}"><button class="btn" type="submit">${label}</button></form>`; }).join(' ')}</td>
</tr>`).join('');
  return layout('Customers', `
<div class="top"><h1>${beta ? 'Beta testers' : 'Customers'} (${users.length})</h1><div><a class="btn primary" href="/">Open Viral Post</a> <a class="btn" href="/crm/">Open Viral Touch CRM</a> <a class="btn" href="/account">Your account</a></div></div>
${notice ? `<div class="card"><p class="ok">${notice}</p></div>` : ''}
${inv ? `<div class="card"><p class="ok">${esc(inv.user.email)} can now sign in.</p>
<p>${inv.emailed ? 'An invite email is on its way to them. You can also send them this message yourself:' : 'Copy this message and send it to them by text or email:'}</p>
<textarea readonly rows="9" style="width:100%;font:inherit;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--text)" onclick="this.select()">${esc(inviteText({ name: inv.user.name, link: inv.link }))}</textarea>
<p class="muted small">Then add them as a Tester in your Meta app (App roles, Roles, Add People) so they can connect Facebook and Instagram.</p></div>` : ''}
<form class="card" method="post" action="/admin/invite">
  <h2>${beta ? 'Add a beta tester' : 'Add a customer'}</h2>
  ${msg(error)}
  <p class="muted small">They get their own login and their own empty Viral Post. They never see your posts, accounts or contacts.${beta ? ' Testers use it free.' : ''}</p>
  <label for="inv-name">Their name</label><input id="inv-name" type="text" name="name" maxlength="100" value="${esc(values.name)}">
  <label for="inv-email">Their email</label><input id="inv-email" type="email" name="email" maxlength="200" required value="${esc(values.email)}">
  ${beta ? '' : '<label class="check"><input type="checkbox" name="free" value="1"> Give them free access (no trial end)</label>'}
  <button class="btn primary full" type="submit">Make their login</button>
</form>
<p class="muted">${beta ? 'Beta test. ' : ''}${billingEnabled ? 'Payments: Stripe is ON.' : 'Payments: OFF (new customers get the free trial; add your Stripe keys to switch payments on).'}</p>
<div class="card scroll"><table><tr><th>#</th><th>Customer</th><th>Plan</th><th>Joined</th><th>App</th><th></th></tr>${rows}</table></div>`, { wide: true });
}

module.exports = { layout, welcome, signup, login, forgot, reset, invite, inviteText, account, admin, esc };
