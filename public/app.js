const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Small platform logos shown next to accounts and posts.
const ICONS = {
  facebook: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path d="M13.4 19.5v-6.2h2.1l.3-2.4h-2.4V9.4c0-.7.2-1.2 1.2-1.2h1.3V6.1c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.2-3.2 3.3v1.8H8.7v2.4h2.1v6.2z" fill="#fff"/></svg>',
  instagram: '<svg viewBox="0 0 24 24"><defs><linearGradient id="igg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FEDA75"/><stop offset=".35" stop-color="#FA7E1E"/><stop offset=".6" stop-color="#D62976"/><stop offset=".8" stop-color="#962FBF"/><stop offset="1" stop-color="#4F5BD5"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#igg)"/><rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="16.1" cy="7.9" r="1" fill="#fff"/></svg>',
  youtube: '<svg viewBox="0 0 24 24"><rect y="4" width="24" height="16" rx="4.5" fill="#FF0000"/><path d="M9.8 8.4v7.2l6.2-3.6z" fill="#fff"/></svg>',
  tiktok: '<svg viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#000"/><path d="M15.6 5h-2.4v9.6a2.1 2.1 0 1 1-1.6-2v-2.5a4.5 4.5 0 1 0 4 4.5V9.6a5.6 5.6 0 0 0 3.2 1V8.2A3.2 3.2 0 0 1 15.6 5z" fill="#25F4EE" transform="translate(-.5 -.4)"/><path d="M15.6 5h-2.4v9.6a2.1 2.1 0 1 1-1.6-2v-2.5a4.5 4.5 0 1 0 4 4.5V9.6a5.6 5.6 0 0 0 3.2 1V8.2A3.2 3.2 0 0 1 15.6 5z" fill="#FE2C55" transform="translate(.5 .4)"/><path d="M15.6 5h-2.4v9.6a2.1 2.1 0 1 1-1.6-2v-2.5a4.5 4.5 0 1 0 4 4.5V9.6a5.6 5.6 0 0 0 3.2 1V8.2A3.2 3.2 0 0 1 15.6 5z" fill="#fff"/></svg>',
};
const NAMES = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok' };
let iconN = 0; // each Instagram logo needs its own gradient id, or hidden copies break it
const icon = (pl) => `<span class="picon" title="${NAMES[pl] || pl}">${(ICONS[pl] || '').replace(/igg/g, `igg${++iconN}`)}</span>`;

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, opts);
  if (res.status === 401) { const p = location.pathname; location.href = p.length > 1 ? `/login.html?next=${encodeURIComponent(p)}` : '/login.html'; throw new Error('Please sign in.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
  return data;
}

let accounts = [];
let calMonth = startOfMonth(new Date());

function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function dayKey(d) { return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function fmtTime(iso) { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function fmtDateTime(iso) { return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
function toLocalInput(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function overallStatus(post) {
  const s = post.targets.map((t) => t.status);
  if (s.includes('failed')) return 'failed';
  if (s.every((x) => x === 'published')) return 'published';
  return 'scheduled';
}

function banner(msg, isError = false) {
  const b = $('#banner');
  if (!msg) { b.hidden = true; return; }
  b.textContent = msg;
  b.className = `banner${isError ? ' error' : ''}`;
  b.hidden = false;
}

// ---------- Which app this is ----------
// Viral Post, Viral Touch CRM and Viral Clips are separate apps, each at its
// own address (/, /crm/, /clips/) with its own menu. The server says which one this is.
const VP = window.VP_APPS || { app: 'scheduler', apps: [{ key: 'scheduler', name: 'Viral Post', path: '/', home: 'calendar', views: ['calendar', 'compose', 'analytics', 'results', 'accounts'], icon: 'icon' }] };
const THIS_APP = VP.apps.find((a) => a.key === VP.app) || VP.apps[0];
const appForView = (view) => VP.apps.find((a) => a.views.includes(view));
const appIcon = (a) => `/icons/${a.icon}-192.png`;
// On the Mac each app is its own program on its own port (same computer, same address).
// Away from home (the public .ts.net address), Viral Post and Viral Clips are on the
// HTTPS ports 8443 and 10000 instead of 3000 and 3002.
const AWAY_PORTS = { 3000: 8443, 3002: 10000 };
const appHref = (a) => {
  if (!a.port) return a.path;
  if (location.hostname.endsWith('.ts.net') && AWAY_PORTS[a.port]) return `https://${location.hostname}:${AWAY_PORTS[a.port]}/`;
  return `${location.protocol}//${location.hostname}:${a.port}/`;
};

function buildAppMenu() {
  const nav = $('.sidebar nav');
  // The scheduler's menu is in the page. The other apps show their own sections instead.
  if (THIS_APP.key === 'crm') {
    // Like GoHighLevel: the business switcher on top, then the sections, with Settings at the bottom.
    nav.insertAdjacentHTML('beforebegin', '<div id="biz-slot" class="biz-slot"></div>');
    nav.innerHTML = [...document.querySelectorAll('#crm-tabs a')].map((a) => {
      const svgEl = a.querySelector('svg');
      const cls = [a.dataset.sep ? 'sep' : '', a.dataset.bottom ? 'bottom' : ''].filter(Boolean).join(' ');
      return `<a href="${a.getAttribute('href')}" data-tab="${a.dataset.tab}"${cls ? ` class="${cls}"` : ''}><span class="nav-ico">${svgEl ? svgEl.outerHTML : ''}</span><span>${esc(a.textContent.trim())}</span></a>`;
    }).join('');
  } else if (THIS_APP.key === 'clips') {
    nav.innerHTML = '<a href="#clips" data-view="clips"><span class="nav-ico"><svg viewBox="0 0 24 24"><circle cx="6.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><path d="M8.6 8.3 20 18M8.6 15.7 20 6"/></svg></span><span>Make clips</span></a>';
  }
  // Switching between apps: a list at the bottom of the menu (Mac) and a button at the top (iPhone).
  // Viral Touch CRM is kept apart: it isn't listed in the other apps and doesn't list them.
  if (THIS_APP.standalone) return;
  const linked = VP.apps.filter((a) => !a.standalone);
  if (linked.length < 2) return;
  const list = linked.map((a) => `<a href="${appHref(a)}#${a.home}" class="${a.key === THIS_APP.key ? 'on' : ''}"${a.key === THIS_APP.key ? ' aria-current="page"' : ''}><img src="${appIcon(a)}" alt=""><span>${esc(a.name)}</span></a>`).join('');
  const box = $('#app-switch');
  box.innerHTML = `<div class="app-switch-title">Your apps</div>${list}`;
  box.hidden = false;
  const pop = $('#app-switch-pop');
  pop.innerHTML = `<div class="app-switch-title">Your apps</div>${list}<button type="button" class="install-btn" data-install hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v11M7.5 10 12 14.5 16.5 10"/><path d="M4.5 15.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2"/></svg><span>Install the app</span></button>`;
  window.VPInstall?.draw();
  const btn = $('#app-switch-btn');
  btn.hidden = false;
  btn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; };
  document.addEventListener('click', (e) => { if (!pop.hidden && !e.target.closest('#app-switch-pop')) pop.hidden = true; });
}
document.body.dataset.app = THIS_APP.key;
buildAppMenu();

// ---------- Routing ----------
let lastView = '';
let nextBanner = ''; // a message to show on the next page (e.g. "Scheduled 12 posts")
async function route() {
  const [path, query] = (location.hash.slice(1) || THIS_APP.home).split('?');
  const [view, sub] = path.split('/');
  // A link to a page of another app (e.g. "Schedule this clip" goes to Viral Post) opens that app.
  const owner = appForView(view);
  if (!owner || owner.key !== THIS_APP.key) {
    if (owner) { location.href = `${appHref(owner)}#${location.hash.slice(1)}`; return; }
    history.replaceState(null, '', `#${THIS_APP.home}`);
    return route();
  }
  const params = new URLSearchParams(query);
  banner(params.get('error') ? `Couldn't connect: ${params.get('error')}` : params.get('connected') ? `Connected ${params.get('connected')} account(s).` : nextBanner, Boolean(params.get('error')));
  nextBanner = '';
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== `view-${view}`));
  const crmTab = window.crmTabFor ? window.crmTabFor(sub) : 'list';
  document.querySelectorAll('.sidebar nav a').forEach((a) => a.classList.toggle('active',
    a.dataset.tab ? a.dataset.tab === crmTab : a.dataset.view === view));
  // The CRM doesn't use the social accounts (and a CRM team login can't read them).
  const acctLoad = THIS_APP.key === 'crm' || view === 'contacts' ? Promise.resolve(accounts) : api('/accounts').then((a) => (accounts = a));
  if (view === 'calendar' && lastView && lastView !== 'calendar') goToToday(); // coming back to the Calendar tab
  lastView = view;
  if (view === 'calendar') { renderCalendar(); return; } // the calendar doesn't need the account list
  await acctLoad;
  if (view === 'compose') renderCompose(params.get('date'), params.get('clip'));
  if (view === 'clips') renderClips();
  if (view === 'analytics') renderAnalytics();
  if (view === 'results') window.renderResults?.();
  if (view === 'contacts') renderContacts(sub);
  if (view === 'accounts') renderAccounts();
}
window.addEventListener('hashchange', route);

// ---------- Calendar ----------
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const isPhone = () => matchMedia('(max-width: 800px)').matches;
let calMode = (() => { try { return localStorage.getItem('calMode') || 'month'; } catch { return 'month'; } })();
let calWeek = startOfWeek(new Date());
function startOfWeek(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const platformsOf = (p) => [...new Set(p.targets.map((t) => t.platform))];
// Made with AI label (Facebook/Instagram): a small tag on calendar posts. "AI" = the label will be
// sent; "AI!" (red) = this post will stop, because Facebook can't put the label on it.
function aiTag(p) {
  const l = (p.targets || []).map((t) => t.ai_label).filter((x) => x && x.state !== 'off');
  if (!l.length) return '';
  const stop = l.some((x) => x.state === 'stop');
  return `<span class="ai-tag${stop ? ' stop' : ''}" title="${esc(stop ? 'Will stop: Facebook can only add the Made with AI label to tall videos of 3 to 90 seconds' : 'Made with AI label will be sent')}">${stop ? 'AI!' : 'AI'}</span>`;
}
const aiLine = (t) => (t.ai_label && (t.ai_label.state !== 'off' || t.account_ai) ? `<small class="ai-line ${t.ai_label.state}">${t.ai_label.state === 'on' ? '✓ ' : t.ai_label.state === 'stop' ? '⚠ ' : ''}${esc(t.ai_label.text)}</small>` : '');
const label = (p) => p.title || p.caption || (p.media_type === 'video' ? 'Video' : 'Photo');
// Small preview picture. Uses the little /thumb/ version so the phone doesn't download whole videos.
const thumb = (p, cls) => {
  if (!p.media_type || !(p.thumb_url || p.media_url)) return `<span class="${cls} none">Aa</span>`;
  const vid = p.media_type === 'video';
  return `<span class="${cls}${vid ? ' vid' : ''}"><img src="${p.thumb_url || p.media_url}" alt="" loading="lazy" decoding="async" onerror="this.remove()"></span>`;
};
const STATUS_WORD = { scheduled: 'Scheduled', published: 'Posted', failed: 'Needs attention' };

$('#cal-weekdays').innerHTML = WEEKDAYS.map((d) => `<div>${d}</div>`).join('');
let calDay = startOfDay(new Date());
let calYear = new Date().getFullYear();
function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
// The arrows go back or forward one day, week, month or year, depending on the view.
function stepCalendar(dir) {
  const m = mode();
  if (m === 'day') calDay = addDays(calDay, dir);
  else if (m === 'week') calWeek = addDays(calWeek, 7 * dir);
  else if (m === 'year') calYear += dir;
  else calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + dir, 1);
  renderCalendar();
}
$('#cal-prev').onclick = () => stepCalendar(-1);
$('#cal-next').onclick = () => stepCalendar(1);
// Open one day in the Day view (from Month, Year, or a day's number).
function openDay(d) {
  calDay = startOfDay(d); calMode = 'day';
  try { localStorage.setItem('calMode', calMode); } catch { /* private mode */ }
  jumpToToday = true;
  renderCalendar();
}
$('#cal-today').onclick = () => { goToToday(); renderCalendar(); };
// Opening the app (or tapping Today) always lands on today's posts, no scrolling needed.
let jumpToToday = true;
function goToToday() { calMonth = startOfMonth(new Date()); calWeek = startOfWeek(new Date()); calDay = startOfDay(new Date()); calYear = new Date().getFullYear(); jumpToToday = true; }
// Coming back to the app later (e.g. reopening it on the iPhone the next morning) jumps to today again.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!hiddenAt || Date.now() - hiddenAt < 10 * 60 * 1000) return;
  goToToday();
  if (!$('#view-calendar').hidden) renderCalendar();
});
// Scrolls so today's day (or, if today has no posts, the next day that does) sits at the top.
// The Month/Week header stays at the top while you scroll (below the app bar on iPhone).
const stickyTop = () => (isPhone() ? ($('.appbar')?.offsetHeight || 0) : 0);
function updateStickyHead() {
  const head = $('#view-calendar > .view-head');
  if (!head || $('#view-calendar').hidden) return;
  const top = stickyTop();
  document.documentElement.style.setProperty('--sticky-top', `${top}px`);
  document.documentElement.style.setProperty('--cal-head-h', `${head.offsetHeight}px`);
  head.classList.toggle('stuck', scrollY > 4 && head.getBoundingClientRect().top <= top + 1);
}
let stickyQueued = false;
const queueSticky = () => { if (!stickyQueued) { stickyQueued = true; requestAnimationFrame(() => { stickyQueued = false; updateStickyHead(); }); } };
addEventListener('scroll', queueSticky, { passive: true });
addEventListener('resize', queueSticky);
if (window.ResizeObserver) new ResizeObserver(queueSticky).observe($('#view-calendar > .view-head'));

function scrollToToday(m) {
  if (!jumpToToday) return;
  jumpToToday = false;
  const box = { list: '#cal-agenda', week: '#cal-week', month: '#cal-days', day: '#cal-dayview', year: '#cal-year' }[m];
  // Day view (and the Week time grid): the first post of the day, or else 8 AM.
  let target = m === 'day' ? ($('#cal-dayview .slot.has') || $('#cal-dayview .slot[data-h="8"]'))
    : m === 'week' && !isPhone() ? ($('#cal-week .wg-row.has') || $('#cal-week .wg-row[data-h="8"]'))
    : $(`${box} .today`);
  if (m === 'list' && !target) {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    target = [...document.querySelectorAll('#cal-agenda .ag-day')].find((el) => new Date(el.dataset.day) >= now);
  }
  if (!target) { window.scrollTo(0, 0); return; }
  // Leave room for the header that stays at the top (and the app bar on iPhone).
  const bar = stickyTop() + $('#view-calendar > .view-head').offsetHeight + (m === 'month' ? $('#cal-weekdays').offsetHeight : 0);
  const r = target.getBoundingClientRect();
  // On the Mac, leave the page alone if today and its first posts are already on screen.
  if (!isPhone() && r.top >= bar && r.top + Math.min(r.height, 320) <= innerHeight) return;
  window.scrollTo({ top: Math.max(0, scrollY + r.top - bar - 10), behavior: 'auto' });
}
$('#cal-mode').onclick = (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  // Keep looking at the same time: the day, week, month or year you were on.
  const was = mode();
  const now = new Date();
  const at = was === 'day' ? calDay : was === 'week' ? calWeek : was === 'year' ? (calYear === now.getFullYear() ? now : new Date(calYear, 0, 1))
    : (calMonth.getMonth() === now.getMonth() && calMonth.getFullYear() === now.getFullYear() ? now : calMonth);
  calMode = b.dataset.mode;
  try { localStorage.setItem('calMode', calMode); } catch { /* private mode */ }
  const inWeek = was === 'week' && now >= calWeek && now < addDays(calWeek, 7) ? now : at;
  calDay = startOfDay(inWeek); calWeek = startOfWeek(at); calMonth = startOfMonth(at); calYear = at.getFullYear();
  jumpToToday = true;
  renderCalendar();
};
// On iPhone the month grid is too small to read, so it shows the list instead.
function mode() { return isPhone() && calMode === 'month' ? 'list' : calMode; }

async function renderOverview() {
  const now = new Date();
  const [upcoming, recent] = await Promise.all([
    api(`/posts?from=${now.toISOString()}&to=${addDays(now, 7).toISOString()}`),
    api(`/posts?from=${addDays(now, -30).toISOString()}&to=${now.toISOString()}`),
  ]);
  const next = upcoming.filter((p) => overallStatus(p) === 'scheduled').sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))[0];
  const failed = recent.filter((p) => overallStatus(p) === 'failed');
  const posted = recent.filter((p) => overallStatus(p) === 'published').length;
  const perPlatform = {};
  upcoming.forEach((p) => platformsOf(p).forEach((pl) => (perPlatform[pl] = (perPlatform[pl] || 0) + 1)));
  const until = (iso) => {
    const m = Math.round((new Date(iso) - now) / 60000);
    if (m < 60) return `in ${Math.max(m, 1)} min`;
    if (m < 24 * 60) return `in ${Math.round(m / 60)} h`;
    return new Date(iso).toLocaleDateString([], { weekday: 'long' });
  };
  $('#cal-overview').innerHTML = `
    ${next ? `<button class="ov-card ov-next" data-id="${next.id}">
      ${thumb(next, 'ov-thumb')}
      <span class="ov-body"><span class="ov-label">Up next · ${until(next.scheduled_at)}</span>
        <b class="ov-title">${esc(label(next))}</b>
        <span class="ov-meta">${fmtTime(next.scheduled_at)} <span class="ov-icons">${platformsOf(next).map(icon).join('')}</span></span></span>
    </button>` : `<div class="ov-card ov-next empty-next"><span class="ov-body"><span class="ov-label">Up next</span><b class="ov-title">Nothing scheduled this week</b><a href="#compose">+ New post</a></span></div>`}
    <div class="ov-card"><span class="ov-label">Next 7 days</span><b class="ov-num">${upcoming.length}</b>
      <span class="ov-icons wide">${Object.entries(perPlatform).map(([pl, n]) => `<span class="ov-pl">${icon(pl)}${n}</span>`).join('') || '<span class="muted">No posts</span>'}</span></div>
    <div class="ov-card"><span class="ov-label">Posted · last 30 days</span><b class="ov-num ok">${posted}</b><span class="muted small">Published everywhere</span></div>
    <button class="ov-card ${failed.length ? 'bad' : ''}" id="ov-failed" ${failed.length ? `data-id="${failed[0].id}"` : 'disabled'}>
      <span class="ov-label">Needs attention</span><b class="ov-num ${failed.length ? 'bad' : ''}">${failed.length}</b>
      <span class="muted small">${failed.length ? 'Tap to see why and fix them' : 'All good ✓'}</span></button>`;
  $('#cal-overview').onclick = (e) => {
    if (e.target.closest('#ov-failed')) return openFailed();
    const c = e.target.closest('[data-id]'); if (c) openPost(c.dataset.id);
  };
}

// A post can be dragged to a new time until it has started going out.
const canMove = (p) => p.targets.length > 0 && p.targets.every((t) => t.status === 'scheduled' || t.status === 'failed');
// Every post can be dragged: one that hasn't gone out moves, one that already went out makes a copy.
// The little Duplicate button (shows when you point at a post on the Mac) makes a copy right away.
const moveAttr = (p) => `${canMove(p) ? ' data-move="1"' : ''} data-at="${p.scheduled_at}"`;
const dupBtn = (p) => `<span class="dup" data-dup="${p.id}" role="button" tabindex="0" title="Duplicate: make a copy of this post">⧉<i> Duplicate</i></span>`;
function postCard(p) {
  const st = overallStatus(p);
  return `<button class="pcard ${st}" data-id="${p.id}"${moveAttr(p)}>
    ${dupBtn(p)}${thumb(p, 'pc-thumb')}
    <span class="pc-body">
      <span class="pc-top"><b>${fmtTime(p.scheduled_at)}</b><span class="pc-icons">${platformsOf(p).map(icon).join('')}${aiTag(p)}</span></span>
      <span class="pc-text">${esc(label(p))}</span>
      <span class="status ${st}">${STATUS_WORD[st]}</span>
    </span></button>`;
}

async function renderCalendar() {
  const m = mode();
  document.querySelectorAll('#cal-mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === (m === 'list' && isPhone() && calMode === 'month' ? 'month' : m)));
  $('#view-calendar').dataset.mode = m;
  queueSticky();
  const overview = renderOverview().catch(() => {});
  // Wait for the cards at the top so they don't push today down after we've scrolled to it.
  const jump = async () => { if (jumpToToday) { await overview; requestAnimationFrame(() => scrollToToday(m)); } };
  const today = dayKey(new Date());

  if (m === 'day') return renderDay(today, jump);
  if (m === 'week') return renderWeek(today, jump);
  if (m === 'year') return renderYear(today, jump);

  $('#cal-title').textContent = calMonth.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const first = new Date(calMonth);
  first.setDate(1 - ((first.getDay() + 6) % 7)); // back to Monday
  const last = addDays(first, 42);
  const posts = (await api(`/posts?from=${first.toISOString()}&to=${last.toISOString()}`)).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const byDay = {};
  posts.forEach((p) => (byDay[dayKey(new Date(p.scheduled_at))] ||= []).push(p));

  if (m === 'month') {
    const MAX = 6;
    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = addDays(first, i);
      const items = byDay[dayKey(d)] || [];
      html += `<div class="day ${d.getMonth() !== calMonth.getMonth() ? 'other' : ''} ${dayKey(d) === today ? 'today' : ''}" data-date="${d.toISOString()}" data-drop-day="${d.toISOString()}">
        <div class="day-head"><button type="button" class="num" data-open-day="${d.toISOString()}" title="Open this day">${d.getDate()}</button>${items.length ? `<span class="day-count">${items.length}</span>` : ''}</div>
        ${items.slice(0, MAX).map((p) => `<div class="chip ${overallStatus(p)}" data-id="${p.id}"${moveAttr(p)}>${dupBtn(p)}
          ${thumb(p, 'chip-thumb')}
          <span class="chip-body"><span class="chip-top"><b>${fmtTime(p.scheduled_at)}</b><span class="chip-icons">${platformsOf(p).map(icon).join('')}${aiTag(p)}</span></span>
          <span class="text">${esc(label(p))}</span></span>
        </div>`).join('')}
        ${items.length > MAX ? `<button class="more" data-day="${d.toISOString()}">+${items.length - MAX} more</button>` : ''}
      </div>`;
    }
    $('#cal-days').innerHTML = html;
    $('#cal-days').onclick = (e) => {
      if (dragJustEnded()) return;
      const open = e.target.closest('[data-open-day]');
      if (open) return openDay(new Date(open.dataset.openDay));
      const chip = e.target.closest('.chip');
      if (chip) return openPost(chip.dataset.id);
      const more = e.target.closest('.more');
      if (more) return openDay(new Date(more.dataset.day));
      const day = e.target.closest('.day');
      if (day) location.hash = `compose?date=${encodeURIComponent(day.dataset.date)}`;
    };
    attachHoverPreview(posts);
    jump();
    return;
  }

  // List: this month's days that have posts.
  const inMonth = posts.filter((p) => new Date(p.scheduled_at).getMonth() === calMonth.getMonth());
  const groups = {};
  inMonth.forEach((p) => (groups[dayKey(new Date(p.scheduled_at))] ||= []).push(p));
  $('#cal-agenda').innerHTML = Object.values(groups).map((list) => {
    const d = new Date(list[0].scheduled_at);
    return `<div class="ag-day${dayKey(d) === today ? ' today' : ''}" data-day="${new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString()}">
      <div class="ag-date"><span>${d.toLocaleDateString([], { weekday: 'short' })}</span><b>${d.getDate()}</b></div>
      <div class="ag-list">${list.map(postCard).join('')}</div></div>`;
  }).join('') || '<p class="empty">No posts this month yet.<br><a class="btn primary" href="#compose">+ New post</a></p>';
  $('#cal-agenda').onclick = (e) => { const it = e.target.closest('.pcard'); if (it) openPost(it.dataset.id); };
  jump();
}

const hourName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
const composeAt = (d) => `#compose?date=${encodeURIComponent(d.toISOString())}`;
const fetchPosts = async (from, to) => (await api(`/posts?from=${from.toISOString()}&to=${to.toISOString()}`)).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));

// Day view: the day in half-hour rows. Drag a post onto a row to move it to that time.
async function renderDay(today, jump) {
  const from = calDay, to = addDays(calDay, 1);
  $('#cal-title').textContent = from.toLocaleDateString([], { weekday: isPhone() ? 'short' : 'long', month: isPhone() ? 'short' : 'long', day: 'numeric', ...(from.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  const posts = await fetchPosts(from, to);
  const bySlot = {};
  posts.forEach((p) => { const d = new Date(p.scheduled_at); (bySlot[d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0)] ||= []).push(p); });
  const nowSlot = dayKey(from) === today ? new Date().getHours() * 2 + (new Date().getMinutes() >= 30 ? 1 : 0) : -1;
  let html = `<div class="dv-head${dayKey(from) === today ? ' today' : ''}"><b>${posts.length ? `${posts.length} post${posts.length > 1 ? 's' : ''}` : 'No posts yet'}</b>
    <span class="muted small">Drag a post up or down to change its time. Hold it over ‹ or › to go to another day.</span></div>`;
  for (let i = 0; i < 48; i++) {
    const at = new Date(from.getFullYear(), from.getMonth(), from.getDate(), Math.floor(i / 2), (i % 2) * 30);
    const list = bySlot[i] || [];
    html += `<div class="slot${i % 2 ? ' half' : ''}${list.length ? ' has' : ''}${i === nowSlot ? ' now' : ''}" data-h="${i % 2 ? '' : i / 2}" data-slot="${at.toISOString()}">
      <span class="slot-time">${i % 2 ? '' : hourName(i / 2)}</span>
      <div class="slot-list">${list.map(postCard).join('')}</div></div>`;
  }
  $('#cal-dayview').innerHTML = html;
  $('#cal-dayview').onclick = (e) => {
    if (dragJustEnded()) return;
    const c = e.target.closest('.pcard');
    if (c) return openPost(c.dataset.id);
    const slot = e.target.closest('.slot');
    if (slot) location.hash = composeAt(new Date(slot.dataset.slot));
  };
  jump();
}

// Week view. Mac: a grid of days and hours, drag a post to any day and hour.
// iPhone: the days stacked, drag a post to another day (it keeps its time).
async function renderWeek(today, jump) {
  const from = calWeek, to = addDays(calWeek, 7);
  const sameMonth = from.getMonth() === addDays(to, -1).getMonth();
  $('#cal-title').textContent = `${from.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${addDays(to, -1).toLocaleDateString([], sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
  const posts = await fetchPosts(from, to);
  const byDay = {};
  posts.forEach((p) => (byDay[dayKey(new Date(p.scheduled_at))] ||= []).push(p));
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  const box = $('#cal-week');
  if (isPhone()) {
    box.className = 'week';
    box.innerHTML = days.map((d) => {
      const list = byDay[dayKey(d)] || [];
      return `<div class="wk-col ${dayKey(d) === today ? 'today' : ''}" data-drop-day="${d.toISOString()}">
        <div class="wk-head"><button type="button" class="wk-day" data-open-day="${d.toISOString()}"><span>${d.toLocaleDateString([], { weekday: 'short' })}</span><b>${d.getDate()}</b></button><small>${list.length ? `${list.length} post${list.length > 1 ? 's' : ''}` : ''}</small></div>
        <div class="wk-list">${list.map(postCard).join('')}
          <a class="wk-add" href="${composeAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10))}">+ Add</a></div>
      </div>`;
    }).join('');
  } else {
    box.className = 'week wgrid';
    const cell = {};
    posts.forEach((p) => { const d = new Date(p.scheduled_at); (cell[`${dayKey(d)}|${d.getHours()}`] ||= []).push(p); });
    let html = `<div class="wg-row wg-head"><span></span>${days.map((d) => {
      const n = (byDay[dayKey(d)] || []).length;
      return `<button type="button" class="wg-day${dayKey(d) === today ? ' today' : ''}" data-open-day="${d.toISOString()}" data-drop-day="${d.toISOString()}" title="Open this day">
        <span>${d.toLocaleDateString([], { weekday: 'short' })}</span><b>${d.getDate()}</b><small>${n ? `${n} post${n > 1 ? 's' : ''}` : ''}</small></button>`;
    }).join('')}</div>`;
    for (let h = 0; h < 24; h++) {
      const has = days.some((d) => cell[`${dayKey(d)}|${h}`]);
      html += `<div class="wg-row${has ? ' has' : ''}" data-h="${h}"><span class="wg-time">${hourName(h)}</span>${days.map((d) => {
        const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h);
        const list = cell[`${dayKey(d)}|${h}`] || [];
        return `<div class="wg-cell${dayKey(d) === today ? ' today' : ''}" data-slot="${at.toISOString()}">${list.map((p) => `<div class="chip ${overallStatus(p)}" data-id="${p.id}"${moveAttr(p)}>${dupBtn(p)}
          ${thumb(p, 'chip-thumb')}<span class="chip-body"><span class="chip-top"><b>${fmtTime(p.scheduled_at)}</b><span class="chip-icons">${platformsOf(p).map(icon).join('')}${aiTag(p)}</span></span>
          <span class="text">${esc(label(p))}</span></span></div>`).join('')}</div>`;
      }).join('')}</div>`;
    }
    box.innerHTML = html;
  }
  box.onclick = (e) => {
    if (dragJustEnded()) return;
    const c = e.target.closest('.pcard, .chip');
    if (c) return openPost(c.dataset.id);
    const open = e.target.closest('[data-open-day]');
    if (open) return openDay(new Date(open.dataset.openDay));
    const slot = e.target.closest('.wg-cell');
    if (slot) location.hash = composeAt(new Date(slot.dataset.slot));
  };
  jump();
}

// Year view: 12 small months with how many posts each day has. Tap a day to open it.
async function renderYear(today, jump) {
  $('#cal-title').textContent = String(calYear);
  const from = new Date(calYear, 0, 1), to = new Date(calYear + 1, 0, 1);
  const times = await api(`/posts/times?from=${from.toISOString()}&to=${to.toISOString()}`);
  const count = {};
  times.forEach((t) => { const k = dayKey(new Date(t)); count[k] = (count[k] || 0) + 1; });
  const max = Math.max(1, ...Object.values(count));
  let html = '';
  for (let mo = 0; mo < 12; mo++) {
    const first = new Date(calYear, mo, 1);
    const lead = (first.getDay() + 6) % 7;
    const len = new Date(calYear, mo + 1, 0).getDate();
    const total = [...Array(len)].reduce((n, _, i) => n + (count[dayKey(new Date(calYear, mo, i + 1))] || 0), 0);
    html += `<div class="yr-month"><button type="button" class="yr-name" data-month="${mo}">${first.toLocaleDateString([], { month: 'long' })}<small>${total ? `${total} post${total > 1 ? 's' : ''}` : ''}</small></button>
      <div class="yr-grid">${WEEKDAYS.map((w) => `<span class="yr-wd">${w[0]}</span>`).join('')}${'<span></span>'.repeat(lead)}${[...Array(len)].map((_, i) => {
        const d = new Date(calYear, mo, i + 1);
        const n = count[dayKey(d)] || 0;
        const lvl = n ? Math.min(4, Math.ceil((n / max) * 4)) : 0;
        return `<button type="button" class="yr-day lvl${lvl}${dayKey(d) === today ? ' today' : ''}" data-open-day="${d.toISOString()}" title="${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}: ${n} post${n === 1 ? '' : 's'}">${i + 1}</button>`;
      }).join('')}</div></div>`;
  }
  $('#cal-year').innerHTML = html;
  $('#cal-year').onclick = (e) => {
    const d = e.target.closest('[data-open-day]');
    if (d) return openDay(new Date(d.dataset.openDay));
    const m = e.target.closest('[data-month]');
    if (m) { calMonth = new Date(calYear, Number(m.dataset.month), 1); calMode = 'month'; try { localStorage.setItem('calMode', calMode); } catch { /* */ } jumpToToday = true; renderCalendar(); }
  };
  jump();
}

// ---------- Drag a post to a new day or time ----------
// Mac: press and drag. iPhone: press and hold for a moment, then drag.
// Drop on a time row (Day view, Week on the Mac) = that time. Drop on a day (Month, Week on the
// iPhone, a day's name) = that day, same time. Hold a post over ‹ or › to turn to the day, week,
// month or year before or after, then drop it there. Hold Option (Alt) while dragging to make a copy.
let drag = null;
let dragEndedAt = 0;
function dragJustEnded() { return Date.now() - dragEndedAt < 400; }
function dropTargetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const nav = el.closest('#cal-prev, #cal-next');
  if (nav) return nav;
  return el.closest('[data-slot], [data-drop-day]');
}
function newTimeFor(target, oldIso) {
  const old = new Date(oldIso);
  if (target.id === 'cal-prev' || target.id === 'cal-next') return null; // turns the page, doesn't drop
  if (target.dataset.slot) return new Date(target.dataset.slot);
  const d = new Date(target.dataset.dropDay);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), old.getHours(), old.getMinutes());
}
function startDrag(card, x, y) {
  const r = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.removeAttribute('data-move');
  ghost.querySelector('.dup')?.remove();
  Object.assign(ghost.style, { width: `${Math.min(r.width, 260)}px`, left: `${x}px`, top: `${y}px` });
  document.body.appendChild(ghost);
  if (!drag.copy) card.classList.add('drag-from');
  document.body.classList.add('dragging');
  $('#hover-card').hidden = true;
  drag.on = true; drag.ghost = ghost; drag.dx = Math.min(x - r.left, 120); drag.dy = y - r.top;
  if (navigator.vibrate) navigator.vibrate(15);
  moveDrag(x, y);
}
function moveDrag(x, y) {
  drag.x = x; drag.y = y;
  drag.ghost.style.transform = `translate(${-drag.dx}px, ${-drag.dy}px) rotate(-1.5deg)`;
  drag.ghost.style.left = `${x}px`; drag.ghost.style.top = `${y}px`;
  const t = dropTargetAt(x, y);
  if (t !== drag.target || drag.copy !== drag.shownCopy) {
    drag.target?.classList.remove('drop-here');
    drag.target = t;
    drag.shownCopy = drag.copy;
    t?.classList.add('drop-here');
    const tip = t ? newTimeFor(t, drag.at) : null;
    const isNav = t && (t.id === 'cal-prev' || t.id === 'cal-next');
    drag.ghost.dataset.when = isNav ? (t.id === 'cal-prev' ? '‹ Going back…' : 'Going forward… ›')
      : tip ? `${drag.copy ? 'Copy to ' : ''}${tip.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
    clearInterval(drag.flip);
    // Held over ‹ or ›: turn the page every moment, so a post can go to any date.
    if (isNav) drag.flip = setInterval(() => { if (drag?.on) { stepCalendar(t.id === 'cal-prev' ? -1 : 1); } }, 800);
  }
  // Near the top or bottom of the screen: scroll so you can reach other times.
  const edge = 70, bar = stickyTop() + ($('#view-calendar > .view-head')?.offsetHeight || 0);
  drag.scroll = y < bar + edge ? -12 : y > innerHeight - edge ? 12 : 0;
  if (drag.scroll && !drag.scrolling) {
    drag.scrolling = true;
    const tick = () => {
      if (!drag?.on || !drag.scroll) { if (drag) drag.scrolling = false; return; }
      scrollBy(0, drag.scroll); moveDrag(drag.x, drag.y); requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
async function endDrag(cancel) {
  const d = drag;
  drag = null;
  clearTimeout(d?.hold);
  clearInterval(d?.flip);
  if (!d?.on) return;
  dragEndedAt = Date.now();
  d.ghost.remove();
  d.card.classList.remove('drag-from');
  d.target?.classList.remove('drop-here');
  document.body.classList.remove('dragging');
  if (cancel || !d.target) return;
  const when = newTimeFor(d.target, d.at);
  if (!when) return;
  if (!d.copy && when.getTime() === new Date(d.at).getTime()) return;
  if (when < Date.now() + 60e3) { banner('That time has already passed. Drag it to a later time.', true); return; }
  if (d.copy) await duplicatePost(d.id, when);
  else await movePost(d.id, d.at, when);
}
async function movePost(id, fromIso, when, undo = false) {
  try {
    await api(`/posts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduledAt: when.toISOString() }) });
  } catch (e) { banner(e.message, true); renderCalendar(); return; }
  const b = $('#banner');
  b.className = 'banner'; b.hidden = false;
  b.innerHTML = undo ? 'Moved back.' : `Moved to ${esc(when.toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}. <button type="button" class="linkish" id="undo-move">Undo</button>`;
  if (!undo) $('#undo-move').onclick = () => movePost(id, when.toISOString(), new Date(fromIso), true);
  renderCalendar();
}
// Makes a copy of a post. With no time, the copy goes an hour after the original
// (for a post that already went out: the next day at that time).
async function duplicatePost(id, when) {
  let copy;
  try {
    copy = await api(`/posts/${id}/duplicate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(when ? { scheduledAt: when.toISOString() } : {}) });
  } catch (e) { banner(e.message, true); return null; }
  const b = $('#banner');
  b.className = 'banner'; b.hidden = false;
  b.innerHTML = `Copy made for ${esc(new Date(copy.scheduled_at).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}. Drag it to any day or time. <button type="button" class="linkish" id="undo-copy">Undo</button>`;
  $('#undo-copy').onclick = async () => { await api(`/posts/${copy.id}`, { method: 'DELETE' }).catch(() => {}); banner('Copy removed.'); renderCalendar(); };
  if (!when) { // show the copy: open the day or week it is on
    const at = new Date(copy.scheduled_at);
    calDay = startOfDay(at); calWeek = startOfWeek(at); calMonth = startOfMonth(at); calYear = at.getFullYear();
  }
  renderCalendar();
  return copy;
}
// The Duplicate button on a post (Mac: shows when you point at the post).
document.addEventListener('click', (e) => {
  const d = e.target.closest('[data-dup]');
  if (!d) return;
  e.preventDefault(); e.stopPropagation();
  duplicatePost(d.dataset.dup);
}, true);
function cardFor(e) {
  if ($('#view-calendar').hidden || e.target.closest('[data-dup]')) return null;
  return e.target.closest('#cal-days [data-at], #cal-week [data-at], #cal-dayview [data-at]');
}
const copyOnly = (card) => !card.dataset.move; // already went out: dragging makes a copy
// Mouse (Mac)
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  const card = cardFor(e);
  if (!card) return;
  drag = { card, id: card.dataset.id, at: card.dataset.at, sx: e.clientX, sy: e.clientY, on: false, copy: copyOnly(card) || e.altKey };
});
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerType === 'touch') return;
  if (!drag.on && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) { getSelection()?.removeAllRanges(); startDrag(drag.card, e.clientX, e.clientY); }
  if (drag.on) { e.preventDefault(); drag.copy = copyOnly(drag.card) || e.altKey; moveDrag(e.clientX, e.clientY); }
});
document.addEventListener('pointerup', (e) => { if (drag && e.pointerType !== 'touch') endDrag(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.on) endDrag(true); });
// Touch (iPhone): hold still for a moment to pick the post up, so normal scrolling still works.
document.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) { if (drag) endDrag(true); return; }
  const card = cardFor(e);
  if (!card) return;
  const t = e.touches[0];
  drag = { card, id: card.dataset.id, at: card.dataset.at, sx: t.clientX, sy: t.clientY, on: false, touch: true, copy: copyOnly(card) };
  drag.hold = setTimeout(() => { if (drag && !drag.on) startDrag(card, drag.sx, drag.sy); }, 380);
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!drag?.touch) return;
  const t = e.touches[0];
  if (!drag.on) {
    if (Math.hypot(t.clientX - drag.sx, t.clientY - drag.sy) > 10) { clearTimeout(drag.hold); drag = null; } // scrolling
    return;
  }
  e.preventDefault();
  moveDrag(t.clientX, t.clientY);
}, { passive: false });
document.addEventListener('touchend', () => { if (drag?.touch) endDrag(false); });
document.addEventListener('touchcancel', () => { if (drag?.touch) endDrag(true); });
document.addEventListener('contextmenu', (e) => { if (drag || cardFor(e)) e.preventDefault(); });

// Mac: hovering a post in the month view shows a bigger preview with the full caption.
function attachHoverPreview(posts) {
  const tip = $('#hover-card');
  const byId = Object.fromEntries(posts.map((p) => [p.id, p]));
  let timer;
  $('#cal-days').onmouseover = (e) => {
    const chip = e.target.closest('.chip');
    clearTimeout(timer);
    if (!chip) { tip.hidden = true; return; }
    if (drag) { tip.hidden = true; return; } // no preview while a post is picked up
    timer = setTimeout(() => {
      if (drag) return;
      const p = byId[chip.dataset.id];
      if (!p) return;
      const st = overallStatus(p);
      tip.innerHTML = `${p.thumb_url ? `<img src="${p.thumb_url}" alt="" onerror="this.remove()">` : ''}
        <div class="hc-body"><div class="hc-top"><b>${fmtDateTime(p.scheduled_at)}</b><span class="status ${st}">${STATUS_WORD[st]}</span></div>
        ${p.title ? `<b class="hc-title">${esc(p.title)}</b>` : ''}
        <p>${esc(p.caption || '')}</p>
        <div class="hc-targets">${p.targets.map((t) => `<span>${icon(t.platform)}${esc(t.account_name)}${t.ai_label?.state === 'on' ? ' · AI label' : t.ai_label?.state === 'stop' ? ' · will stop (AI label)' : ''}</span>`).join('')}</div></div>`;
      const r = chip.getBoundingClientRect();
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      let x = r.right + 10; if (x + w > innerWidth - 10) x = r.left - w - 10;
      let y = Math.min(Math.max(10, r.top - 20), innerHeight - h - 10);
      tip.style.left = `${Math.max(10, x)}px`; tip.style.top = `${y}px`;
    }, 250);
  };
  $('#cal-days').onmouseleave = () => { clearTimeout(timer); tip.hidden = true; };
}
addEventListener('scroll', () => { const t = $('#hover-card'); if (t) t.hidden = true; }, { passive: true });
let wasPhone = isPhone();
addEventListener('resize', () => { if (isPhone() !== wasPhone) { wasPhone = isPhone(); if (!$('#view-calendar').hidden) renderCalendar(); } });

// The look of a post, in its window: what it is, and whether the finished copy is ready.
function lookLine(p, editable) {
  const st = p.look_status;
  const state = !st ? '' : st.status === 'ready' ? `✅ Ready${st.url ? ` · <a href="${esc(st.url)}" target="_blank" rel="noopener">See it</a>` : ''}`
    : st.status === 'failed' ? `⚠️ Couldn't be made, the original will be posted${st.error ? ` (${esc(st.error)})` : ''}`
    : st.status === 'working' ? `⏳ Being made now${st.progress != null ? ` (${st.progress}%)` : ''}`
    : '⏳ Will be made before it posts';
  const note = st?.note ? ` <small class="muted">${esc(st.note)}</small>` : '';
  if (!editable) {
    if (!p.look && !p.remove_text) return '';
    return `<div class="dlg-look">🎬 ${p.look === 'light' ? 'Light look' : p.look ? 'Hollywood look' : 'No look'}${p.remove_text ? ' · words removed' : ''} ${state}${note}</div>`;
  }
  return `<div class="dlg-look"><label>🎬 Look <select id="dlg-look">
      ${[['off', 'Off'], ['light', 'Light'], ['hollywood', 'Hollywood']].map(([v, n]) => `<option value="${v}"${(p.look || 'off') === v ? ' selected' : ''}>${n}</option>`).join('')}
    </select></label>
    <label class="check"><input type="checkbox" id="dlg-notext"${p.remove_text ? ' checked' : ''}> Remove words on screen</label>
    <span>${state}${note}</span></div>`;
}

// Plain words for where a post is at.
const STATUS_WORDS = { scheduled: 'Scheduled', publishing: 'Going out now', published: 'Posted', failed: "Didn't work" };

// "Needs attention": every post that didn't go out, grouped by the reason, with what to do.
async function openFailed(platform = null) {
  const dlg = $('#post-dialog');
  const r = await api(`/posts/failed${platform ? `?platform=${encodeURIComponent(platform)}` : ''}`);
  const day = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  dlg.innerHTML = `<div class="nf-dlg">
    <h2 style="margin-top:0">${r.count ? `${r.count} post${r.count === 1 ? '' : 's'} did not go out${platform ? ` on ${NAMES[platform] || platform}` : ''}` : 'All good ✓'}</h2>
    ${r.count ? `<p class="muted">Here is why, in groups. Do what it says under each group, then tap <b>Try all again</b>.</p>` : '<p>Every post of the last 30 days went out.</p>'}
    ${r.groups.map((g, gi) => `<section class="nf-group">
      <div class="nf-head">${icon(g.platform)}<div class="grow"><b>${esc(g.why)}</b> <span class="muted">(${g.items.length})</span><p class="nf-fix">${esc(g.fix)}</p></div>
        <button class="btn" data-nf-retry="${gi}">Try these again</button></div>
      <ul class="nf-list">${g.items.map((it) => `<li><button class="nf-item" data-nf-open="${it.post_id}">
        ${it.thumb_url ? (it.media_type === 'video' && !it.media_file ? '<span class="nf-thumb"></span>' : `<img class="nf-thumb" src="${it.thumb_url}" alt="" loading="lazy">`) : '<span class="nf-thumb"></span>'}
        <span class="nf-body"><span><b>${day(it.scheduled_at)}</b> ${fmtTime(it.scheduled_at)} · ${esc(it.account_name)}</span>
        <span class="nf-cap">${esc((it.title || it.caption || '').slice(0, 90))}</span>
        <small class="muted">${esc(it.error || '')}</small></span></button></li>`).join('')}</ul>
    </section>`).join('')}
    <div class="row" style="margin-top:16px;gap:8px;flex-wrap:wrap">
      ${r.count ? '<button class="btn primary" id="nf-all">Try all again</button>' : ''}
      <button class="btn ghost" id="nf-close">Close</button><span class="muted" id="nf-msg" aria-live="polite"></span></div></div>`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  $('#nf-close').onclick = () => dlg.close();
  const retry = async (postIds) => {
    $('#nf-msg').textContent = 'Putting them back in line…';
    const out = await api('/posts/retry-failed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(postIds ? { postIds } : {}) });
    dlg.close();
    banner(`${out.retried} post${out.retried === 1 ? '' : 's'} will try again in the next few minutes, one minute apart.`);
    renderCalendar();
  };
  $('#nf-all')?.addEventListener('click', () => retry(null));
  dlg.querySelectorAll('[data-nf-retry]').forEach((b) => b.addEventListener('click', () => retry([...new Set(r.groups[Number(b.dataset.nfRetry)].items.map((x) => x.post_id))])));
  dlg.querySelectorAll('[data-nf-open]').forEach((b) => b.addEventListener('click', () => openPost(b.dataset.nfOpen)));
}

async function openPost(id) {
  const p = await api(`/posts/${id}`);
  const editable = p.targets.every((t) => t.status === 'scheduled' || t.status === 'failed') && !p.targets.some((t) => t.status === 'published');
  // Partly out: the caption can still be fixed for the accounts that failed, before "Retry failed".
  const wordsOnly = !editable && p.targets.some((t) => t.status === 'failed') && !p.targets.some((t) => t.status === 'publishing');
  const dlg = $('#post-dialog');
  dlg.innerHTML = `
    <h2 style="margin-top:0">${fmtDateTime(p.scheduled_at)}</h2>
    ${p.media_url ? (p.media_type === 'video' ? `<video src="${p.media_url}" ${p.thumb_url ? `poster="${p.thumb_url}"` : ''} controls playsinline preload="none"></video>` : `<img src="${p.media_url}" alt="">`) : ''}
    ${editable && p.targets.some((t) => t.platform === 'youtube') ? `<p><input type="text" id="dlg-title" maxlength="100" placeholder="YouTube title (optional)" value="${esc(p.title || '')}"></p>` : (p.title ? `<p><b>${esc(p.title)}</b></p>` : '')}
    ${editable ? `<label class="dlg-label" for="dlg-caption">Words</label><textarea id="dlg-caption" rows="5">${esc(p.caption)}</textarea>
      <label class="dlg-label" for="dlg-when">When it goes out</label><p style="margin-top:0"><input type="datetime-local" id="dlg-when" value="${toLocalInput(new Date(p.scheduled_at))}"></p>`
      : wordsOnly ? `<textarea id="dlg-caption" rows="5">${esc(p.caption)}</textarea>
      <p class="muted small">Fixing the words here changes them for the accounts that failed (sent when you tap Try again). Accounts it already went to keep the old words; fix those in the Facebook or Instagram app.</p>`
      : `<p style="white-space:pre-wrap">${esc(p.caption)}</p>`}
    ${p.media_type ? lookLine(p, editable) : ''}
    <p class="dlg-label">Goes to</p>
    ${p.targets.map((t) => `<div class="target">${icon(t.platform)}${esc(t.account_name)}
      <span class="status ${t.status}">${STATUS_WORDS[t.status] || t.status}</span>
      ${t.permalink ? `<a href="${esc(t.permalink)}" target="_blank" rel="noopener">View</a>` : ''}
      ${t.status === 'scheduled' || t.status === 'publishing' ? aiLine(t) : ''}
      ${t.error ? `<small class="muted">${esc(t.error)}</small>` : ''}</div>`).join('')}
    <div class="row" style="margin-top:16px">
      ${editable || wordsOnly ? '<button class="btn primary" id="dlg-save">Save changes</button>' : ''}
      ${p.targets.some((t) => t.status === 'failed') ? '<button class="btn" id="dlg-retry">Try again</button>' : ''}
      <button class="btn" id="dlg-dup">Make a copy</button>
      <button class="btn danger" id="dlg-delete">Delete</button>
      <button class="btn ghost" id="dlg-close">Close</button>
    </div>`;
  dlg.showModal(); dlg.scrollTop = 0; document.activeElement?.blur();
  $('#dlg-close').onclick = () => dlg.close();
  // Duplicate: pick when the copy goes out (any day, even next year), then make it.
  $('#dlg-dup').onclick = () => {
    if ($('#dlg-dup-row')) return;
    const orig = new Date(p.scheduled_at);
    let at = new Date(orig.getTime() + 3600e3);
    if (at.getDate() !== orig.getDate()) at = new Date(orig.getTime() - 3600e3);
    while (at < Date.now() + 5 * 60e3) at = new Date(at.getTime() + 864e5);
    $('#dlg-dup').closest('.row').insertAdjacentHTML('beforebegin', `<div class="dlg-dup-row" id="dlg-dup-row"><label>Copy goes out <input type="datetime-local" id="dlg-dup-when" value="${toLocalInput(at)}"></label>
      <button class="btn primary" id="dlg-dup-go">Make the copy</button></div>`);
    $('#dlg-dup-go').onclick = async () => {
      const when = new Date($('#dlg-dup-when').value);
      if (isNaN(when)) return alert('Pick a day and time for the copy.');
      if (await duplicatePost(id, when)) {
        dlg.close();
        calDay = startOfDay(when); calWeek = startOfWeek(when); calMonth = startOfMonth(when); calYear = when.getFullYear();
        renderCalendar();
      }
    };
  };
  $('#dlg-delete').onclick = async () => {
    const msg = p.targets.some((t) => t.status === 'published')
      ? 'Remove this from your calendar? (Anything already posted stays online.)' : 'Delete this scheduled post?';
    if (!confirm(msg)) return;
    await api(`/posts/${id}`, { method: 'DELETE' });
    dlg.close(); renderCalendar();
  };
  if ($('#dlg-save')) $('#dlg-save').onclick = async () => {
    try {
      await api(`/posts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wordsOnly ? { caption: $('#dlg-caption').value } : { caption: $('#dlg-caption').value, scheduledAt: new Date($('#dlg-when').value).toISOString(), ...($('#dlg-title') ? { title: $('#dlg-title').value } : {}),
          ...($('#dlg-look') ? { look: $('#dlg-look').value, removeText: $('#dlg-notext').checked } : {}) }) });
      dlg.close(); renderCalendar();
    } catch (e) { alert(e.message); }
  };
  if ($('#dlg-retry')) $('#dlg-retry').onclick = async () => {
    await api(`/posts/${id}/retry`, { method: 'POST' });
    dlg.close(); setTimeout(renderCalendar, 1500);
  };
}

// ---------- Compose ----------
const form = $('#compose-form');

let composeClip = null; // a clip from the Clips tab, used instead of an uploaded video

async function renderCompose(dateIso, clipId) {
  const box = $('#compose-accounts');
  box.innerHTML = accounts.length
    ? accounts.map((a) => `<label><input type="checkbox" name="accountIds" value="${a.id}" data-platform="${a.platform}"${accounts.length === 1 ? ' checked' : ''}>
        ${icon(a.platform)}${esc(a.username ? '@' + a.username : a.name)}</label>`).join('')
    : `<span class="muted">No accounts yet. <a href="#accounts">Connect one first.</a></span>`;
  $('#pick-all-accounts').textContent = 'Pick all';
  $('#pick-all-accounts').hidden = accounts.length < 2;
  updateAiNote();
  $('#quick-times').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
  let when = dateIso ? new Date(dateIso) : new Date(Date.now() + 3600e3);
  if (!dateIso) when.setMinutes(0, 0, 0); // the next whole hour
  if (dateIso && !when.getHours() && !when.getMinutes()) when.setHours(9, 0, 0, 0); // a whole day picked: 9 AM
  form.scheduledAt.value = toLocalInput(when);
  resetTimes();
  $('#compose-msg').textContent = '';
  composeClip = null;
  if (clipId) {
    try {
      composeClip = await api(`/clips/clip/${clipId}`);
      form.media.value = '';
      if (!form.caption.value.trim()) form.caption.value = composeClip.caption || composeClip.title || '';
      if (!form.title.value.trim()) form.title.value = (composeClip.title || '').slice(0, 100);
    } catch (e) { $('#compose-msg').textContent = e.message; }
  }
  showComposeClip();
  updatePreview();
  tt.acct = null; ttVideoLength(); updateTikTok();
  api('/look/settings').then((st) => { lookState = st; showLook(); }).catch(() => showLook());
}

// ---------- Hollywood look (New post) ----------
let lookState = { look: 'hollywood', removeText: false };
const LOOK_ABOUT = {
  off: 'Posted just as it is.',
  light: 'A little sharper and brighter, colors a touch richer.',
  hollywood: 'Sharper, brighter, more contrast and movie colors.',
};
function showLook() {
  const hasMedia = Boolean(form.media.files[0] || composeClip);
  $('#look-field').hidden = !hasMedia;
  $('#look-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === lookState.look));
  $('#look-notext').checked = Boolean(lookState.removeText);
  $('#look-about').textContent = LOOK_ABOUT[lookState.look] || '';
  if (hasMedia) refreshLookPreview();
}
function saveLook() { api('/look/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lookState) }).catch(() => {}); }
$('#look-seg').onclick = (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  lookState.look = b.dataset.v;
  saveLook(); showLook();
};
$('#look-notext').onchange = (e) => { lookState.removeText = e.target.checked; saveLook(); showLook(); };
$('#look-all').onclick = async () => {
  const name = { off: 'no look', light: 'the Light look', hollywood: 'the Hollywood look' }[lookState.look];
  if (!confirm(`Use ${name}${lookState.removeText ? ' and remove words on screen' : ''} on every photo and video post that hasn't gone out yet?`)) return;
  try {
    const r = await api('/look/apply-upcoming', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lookState) });
    $('#look-msg').textContent = `Done. ${r.updated} upcoming post${r.updated === 1 ? '' : 's'} will use it.`;
  } catch (err) { $('#look-msg').textContent = err.message; }
};

// One picture to show before and after: the photo itself, or one frame of the video.
async function lookSourcePicture() {
  const file = form.media.files[0];
  const toJpeg = (el, w, h) => {
    const s = Math.min(1, 1280 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
  };
  if (file && file.type.startsWith('image')) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      return await toJpeg(img, img.naturalWidth, img.naturalHeight);
    } finally { URL.revokeObjectURL(url); }
  }
  const src = file ? URL.createObjectURL(file) : composeClip?.url;
  if (!src) return null;
  try {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; setTimeout(rej, 15000); });
    v.currentTime = Math.min(v.duration / 3 || 0, 4);
    await new Promise((res, rej) => { v.onseeked = res; v.onerror = rej; setTimeout(rej, 15000); });
    return await toJpeg(v, v.videoWidth, v.videoHeight);
  } finally { if (file) URL.revokeObjectURL(src); }
}
let lookPreviewRun = 0;
async function refreshLookPreview() {
  const run = ++lookPreviewRun;
  const box = $('#look-preview'), msg = $('#look-msg');
  msg.textContent = '';
  if (lookState.look === 'off' && !lookState.removeText) { box.hidden = true; return; }
  let pic;
  try { pic = await lookSourcePicture(); } catch { pic = null; }
  if (run !== lookPreviewRun) return;
  if (!pic) { box.hidden = true; return; }
  const before = $('#look-before'), after = $('#look-after');
  if (before.dataset.url) URL.revokeObjectURL(before.dataset.url);
  before.dataset.url = URL.createObjectURL(pic);
  before.src = before.dataset.url;
  box.hidden = false;
  after.classList.add('busy');
  msg.textContent = 'Making the preview…';
  const fd = new FormData();
  fd.set('frame', pic, 'frame.jpg');
  fd.set('look', lookState.look);
  fd.set('removeText', lookState.removeText ? '1' : '0');
  try {
    const res = await fetch('/api/look/preview', { method: 'POST', body: fd });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The preview could not be made.');
    const blob = await res.blob();
    if (run !== lookPreviewRun) return;
    if (after.dataset.url) URL.revokeObjectURL(after.dataset.url);
    after.dataset.url = URL.createObjectURL(blob);
    after.src = after.dataset.url;
    msg.textContent = /^image\/(jpeg|png)$/.test(form.media.files[0]?.type || '') ? '' : 'One moment from the video. The whole video gets the same look before it posts.';
  } catch (err) {
    if (run === lookPreviewRun) msg.textContent = err.message;
  } finally {
    if (run === lookPreviewRun) after.classList.remove('busy');
  }
}

function showComposeClip() {
  const box = $('#compose-clip');
  box.hidden = !composeClip;
  $('#media-field').hidden = Boolean(composeClip);
  if (!composeClip) return;
  box.querySelector('img').src = composeClip.poster_url || '';
  box.querySelector('b').textContent = composeClip.title;
  box.querySelector('small').textContent = `Clip · ${Math.round(composeClip.length)} seconds · vertical 9:16`;
}
form.media.addEventListener('change', () => { if (form.media.files[0] && composeClip) { composeClip = null; showComposeClip(); } $('#gif-note').hidden = form.media.files[0]?.type !== 'image/gif'; showLook(); });
$('#compose-clip-remove').onclick = () => { composeClip = null; showComposeClip(); updatePreview(); showLook(); };

function updatePreview() {
  const caption = form.caption.value;
  $('#preview-caption').textContent = caption || 'Your caption will appear here.';
  const checked = [...form.querySelectorAll('[name=accountIds]:checked')];
  const hasIg = checked.some((c) => c.dataset.platform === 'instagram');
  $('#title-field').hidden = !checked.some((c) => c.dataset.platform === 'youtube');
  $('#caption-count').textContent = caption.length ? `${caption.length}${hasIg ? ' of 2,200' : ''} letters` : '';
  const first = accounts.find((a) => form.querySelector(`[name=accountIds][value="${a.id}"]:checked`));
  $('#preview-name').textContent = first ? (first.username ? '@' + first.username : first.name) : 'Your account';
  const av = $('.preview-head .vp-avatar, .preview-head .acct-av');
  if (av) av.outerHTML = first ? acctAvatar(first) : '<span class="vp-avatar"></span>';
  const file = form.media.files[0];
  const media = $('#preview-media');
  const clipKey = composeClip ? String(composeClip.id) : '';
  if (!file && composeClip && media.dataset.clip === clipKey) return; // keep the clip playing while typing
  media.dataset.clip = '';
  if (media.dataset.url) URL.revokeObjectURL(media.dataset.url);
  media.dataset.url = '';
  media.innerHTML = '';
  if (file) {
    const url = URL.createObjectURL(file);
    media.dataset.url = url;
    media.innerHTML = file.type.startsWith('video') ? `<video src="${url}" muted controls></video>` : `<img src="${url}" alt="">`;
  } else if (composeClip) {
    media.dataset.clip = clipKey;
    media.innerHTML = `<video src="${esc(composeClip.url)}" poster="${esc(composeClip.poster_url || '')}" controls playsinline></video>`;
  }
  window.drawFit?.(); // Fit each app previews (fill.js)
}
form.addEventListener('input', updatePreview);
form.addEventListener('change', () => updateTikTok());
form.addEventListener('input', () => updateAiNote());
form.addEventListener('change', () => updateAiNote());

// ---------- AI videos (accounts marked "made with AI" on the Accounts page) ----------
// Shows how the AI label is added and warns about words TikTok does not allow on AI videos.
function updateAiNote() {
  const box = $('#ai-note');
  const picked = accounts.filter((a) => a.ai && form.querySelector(`[name=accountIds][value="${a.id}"]:checked`));
  box.hidden = !picked.length;
  if (!picked.length) { box.innerHTML = ''; return; }
  const tiktokPicked = picked.some((a) => a.platform === 'tiktok');
  const direct = tt.mode === 'direct';
  const metaPicked = picked.filter((a) => a.platform === 'facebook' || a.platform === 'instagram');
  const label = [tiktokPicked
    ? direct ? 'TikTok will show the label "Creator labeled as AI-generated" on this video.'
      : 'TikTok sends it to your TikTok inbox first. Before you tap Post there, tap More options and turn on AI-generated content. Your phone alert will remind you.'
    : metaPicked.length ? '' : 'Turn on the AI label in the app when it asks.',
  metaPicked.length ? `Facebook and Instagram get Meta's Made with AI label.${metaPicked.some((a) => a.platform === 'facebook') ? ' On Facebook only tall videos of 3 to 90 seconds can carry it; anything else stops instead of posting.' : ''}` : '']
    .filter(Boolean).join(' ');
  const warn = (window.checkAiCaption ? window.checkAiCaption(form.caption.value) : [])
    .map((w) => `<li><b>${esc(w.why)}</b> ${esc(w.fix)}</li>`).join('');
  box.innerHTML = `<b>AI video</b> <span class="muted">(${esc(picked.map((a) => a.name).join(', '))})</span>
    <p>${esc(label)}</p>${warn ? `<p class="ai-warn-head">Change these words so TikTok does not remove it:</p><ul class="ai-warn">${warn}</ul>` : '<p class="muted">The words look fine for an AI video.</p>'}`;
}

// ---------- TikTok choices (only when TikTok posts by itself) ----------
// TikTok's rules: show who is posting, let the person pick who can see it (no default),
// comments/duet/stitch start off, a promotion disclosure, and the consent line before posting.
const tt = { mode: null, acct: null, info: null, error: '', loading: false, videoSec: null };
const TT_PRIVACY = { PUBLIC_TO_EVERYONE: 'Everyone', MUTUAL_FOLLOW_FRIENDS: 'Friends', FOLLOWER_OF_CREATOR: 'Followers', SELF_ONLY: 'Only me' };
const TT_MUSIC = '<a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>';
const TT_BC = '<a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a>';
const ttOn = () => !$('#tt-field').hidden;
async function updateTikTok() {
  if (tt.mode === null) { tt.mode = 'loading'; try { tt.mode = (await api('/status')).tiktokMode; } catch { tt.mode = 'draft'; } }
  if (tt.mode === 'loading') return;
  const box = form.querySelector('[name=accountIds][data-platform=tiktok]:checked');
  const show = tt.mode === 'direct' && Boolean(box);
  $('#tt-field').hidden = !show;
  // Only ask for TikTok's "who can see it" when TikTok is picked: a hidden required box blocked Schedule.
  $('#tt-privacy').required = show;
  if (show && String(box.value) !== String(tt.acct)) {
    tt.acct = box.value; tt.info = null; tt.error = ''; tt.loading = true;
    $('#tt-creator').innerHTML = '<span class="muted">Checking your TikTok account…</span>';
    try { tt.info = await api(`/tiktok/creator/${tt.acct}`); } catch (e) { tt.error = e.message; }
    tt.loading = false;
    drawTikTokChoices();
  }
  if (!show) tt.acct = null;
  checkTikTok();
}
function drawTikTokChoices() {
  const i = tt.info;
  $('#tt-creator').innerHTML = i
    ? `${i.avatar ? `<img src="${esc(i.avatar)}" alt="">` : ''}<span>Posting to <b>${esc(i.nickname || i.username || 'your TikTok')}</b>${i.username ? ` <span class="muted">@${esc(i.username)}</span>` : ''}</span>`
    : `<span class="tt-bad">${esc(tt.error || 'Could not reach TikTok.')}</span>`;
  const sel = $('#tt-privacy');
  sel.innerHTML = '<option value="" selected disabled>Choose…</option>' + (i ? i.privacy.map((v) => `<option value="${v}">${TT_PRIVACY[v] || v}</option>`).join('') : '');
  for (const [id, off] of [['#tt-comment', i?.commentOff], ['#tt-duet', i?.duetOff], ['#tt-stitch', i?.stitchOff]]) {
    const c = $(id);
    c.checked = false;
    c.disabled = Boolean(off) || !i;
    c.closest('label').title = off ? 'Turned off in your TikTok settings' : '';
  }
  // AI accounts (Accounts page): the AI label is always on and can't be turned off here.
  const aiAcct = accounts.find((a) => String(a.id) === String(tt.acct))?.ai;
  $('#tt-ai').checked = Boolean(aiAcct);
  $('#tt-ai').disabled = Boolean(aiAcct);
  $('#tt-ai-help').textContent = aiAcct
    ? 'Always on: you marked this account as AI videos on the Accounts page. TikTok adds the label "Creator labeled as AI-generated".'
    : 'Turn on if this video was made or changed a lot with AI. TikTok adds the label "Creator labeled as AI-generated".';
}
// Length of the chosen video, to check it against what TikTok allows this account.
function ttVideoLength() {
  const file = form.media.files[0];
  if (composeClip) { tt.videoSec = composeClip.length; return; }
  tt.videoSec = null;
  if (!file || !file.type.startsWith('video')) return;
  const v = document.createElement('video');
  const url = URL.createObjectURL(file);
  v.preload = 'metadata';
  v.onloadedmetadata = () => { tt.videoSec = v.duration; URL.revokeObjectURL(url); checkTikTok(); };
  v.src = url;
}
form.media.addEventListener('change', ttVideoLength);
function ttChoices() {
  return {
    privacy: $('#tt-privacy').value, comment: $('#tt-comment').checked, duet: $('#tt-duet').checked, stitch: $('#tt-stitch').checked,
    disclose: $('#tt-disclose').checked, brand: $('#tt-brand').checked, branded: $('#tt-branded').checked,
    ai: $('#tt-ai').checked,
  };
}
function checkTikTok() {
  const buttons = [form.querySelector('button[type=submit]'), $('#post-now')];
  const say = (msg) => { $('#tt-msg').textContent = msg; buttons.forEach((b) => { b.disabled = Boolean(msg); b.title = msg; }); };
  if (!ttOn()) { $('#tt-msg').textContent = ''; buttons.forEach((b) => { b.disabled = false; b.title = ''; }); return; }
  const c = ttChoices();
  $('#tt-cc').hidden = !c.disclose;
  // Branded content can't be private: lock out "Only me" while it is on, and the other way round.
  const only = $('#tt-privacy').querySelector('option[value=SELF_ONLY]');
  if (only) { only.disabled = c.disclose && c.branded; only.title = only.disabled ? 'Branded content visibility cannot be set to private.' : ''; }
  const bc = $('#tt-branded');
  bc.disabled = c.privacy === 'SELF_ONLY';
  bc.closest('label').title = bc.disabled ? 'Branded content visibility cannot be set to private.' : '';
  if (bc.disabled && bc.checked) bc.checked = false;
  const brandedOn = c.disclose && $('#tt-branded').checked;
  $('#tt-label').textContent = !c.disclose ? '' : brandedOn ? "Your photo/video will be labeled as 'Paid partnership'"
    : c.brand ? "Your photo/video will be labeled as 'Promotional content'" : '';
  $('#tt-consent').innerHTML = brandedOn
    ? `By posting, you agree to TikTok's ${TT_BC} and ${TT_MUSIC}.`
    : `By posting, you agree to TikTok's ${TT_MUSIC}.`;
  if (tt.loading) return say('Checking your TikTok account…');
  if (!tt.info) return say(tt.error || 'Could not reach TikTok. Try again in a moment.');
  if (tt.info.maxSec && tt.videoSec && tt.videoSec > tt.info.maxSec + 0.5) return say(`TikTok lets this account post videos up to ${Math.floor(tt.info.maxSec)} seconds. This one is ${Math.round(tt.videoSec)} seconds.`);
  if (!c.privacy) return say('Choose who can see the TikTok video.');
  if (c.disclose && !c.brand && !c.branded) return say('You need to indicate if your content promotes yourself, a third party, or both.');
  say('');
}

// ---------- Several times (New post) ----------
// One post can go out at several times a day, and repeat every day or every week.
// Each time becomes its own post on the calendar (same photo or video, same words).
function addTimeRow(value) {
  const row = document.createElement('div');
  row.className = 'time-row';
  row.innerHTML = '<input type="time" required aria-label="Another time"><button type="button" class="btn ghost" aria-label="Remove this time">✕</button>';
  const base = form.scheduledAt.value ? new Date(form.scheduledAt.value) : new Date();
  const last = [...document.querySelectorAll('#more-times input')].pop()?.value || (form.scheduledAt.value || '').slice(11, 16);
  if (!value && last) { const [h, m] = last.split(':').map(Number); value = `${String(Math.min(23, h + 3)).padStart(2, '0')}:${String(m).padStart(2, '0')}`; }
  row.querySelector('input').value = value || toLocalInput(base).slice(11, 16);
  row.querySelector('button').onclick = () => { row.remove(); showTimes(); };
  row.querySelector('input').oninput = showTimes;
  $('#more-times').appendChild(row);
  showTimes();
}
// Every time picked, oldest first, as Date objects.
function pickedTimes() {
  if (!form.scheduledAt.value) return [];
  const first = new Date(form.scheduledAt.value);
  const clock = [[first.getHours(), first.getMinutes()]];
  document.querySelectorAll('#more-times input').forEach((i) => { if (i.value) clock.push(i.value.split(':').map(Number)); });
  const rep = $('#repeat').value;
  const n = rep === '1' ? 1 : Number(rep.slice(1));
  const step = rep[0] === 'w' ? 7 : 1;
  const out = new Map();
  for (let k = 0; k < n; k++) {
    for (const [h, m] of clock) {
      const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + k * step, h, m);
      out.set(d.getTime(), d);
    }
  }
  return [...out.values()].sort((a, b) => a - b);
}
function showTimes() {
  const list = pickedTimes();
  const extra = document.querySelectorAll('#more-times input').length;
  const btn = $('#compose-form button[type="submit"]');
  if (list.length <= 1) { $('#times-summary').textContent = ''; btn.textContent = 'Schedule it'; return; }
  const clocks = [...new Set(list.map((d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })))];
  const days = new Set(list.map((d) => dayKey(d))).size;
  const fmtD = (d) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  $('#times-summary').textContent = `This makes ${list.length} posts: ${clocks.join(', ')}${days > 1 ? `, on ${days} days, ${fmtD(list[0])} to ${fmtD(list[list.length - 1])}` : `, on ${fmtD(list[0])}`}.${list.length > 100 ? ' That is too many. The most is 100.' : ''}`;
  btn.textContent = `Schedule ${list.length} posts`;
  $('#add-time').textContent = extra ? '+ Add another time' : '+ Add another time that day';
}
function resetTimes() { $('#more-times').innerHTML = ''; $('#repeat').value = '1'; showTimes(); }
$('#add-time').onclick = () => addTimeRow();
// Quick times, so most posts need no date picker at all.
$('#quick-times').addEventListener('click', (e) => {
  const b = e.target.closest('[data-quick]');
  if (!b) return;
  const d = new Date();
  if (b.dataset.quick === '1h') { d.setTime(d.getTime() + 3600e3); d.setSeconds(0, 0); }
  else if (b.dataset.quick === 'tonight') { d.setHours(19, 0, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); }
  else { d.setDate(d.getDate() + 1); d.setHours(b.dataset.quick === 'am' ? 9 : 18, 0, 0, 0); }
  form.scheduledAt.value = toLocalInput(d);
  $('#quick-times').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  showTimes();
});
form.scheduledAt.addEventListener('input', () => $('#quick-times').querySelectorAll('button').forEach((x) => x.classList.remove('on')));
$('#pick-all-accounts').onclick = () => {
  const boxes = [...form.querySelectorAll('input[name=accountIds]')];
  const all = boxes.every((x) => x.checked);
  boxes.forEach((x) => { x.checked = !all; x.dispatchEvent(new Event('change', { bubbles: true })); });
  $('#pick-all-accounts').textContent = all ? 'Pick all' : 'Unpick all';
};
$('#repeat').onchange = showTimes;
form.scheduledAt.addEventListener('input', showTimes);

async function submitPost(now) {
  const fd = new FormData(form);
  const times = now ? [new Date()] : pickedTimes();
  const when = times[0] || new Date(NaN);
  fd.set('scheduledAt', isNaN(when) ? '' : when.toISOString());
  if (!now && times.length > 1) {
    if (times.length > 100) { $('#compose-msg').textContent = 'That is more than 100 posts. Pick fewer times or days.'; return; }
    if (times[0] < Date.now() - 60e3) { $('#compose-msg').textContent = 'The first time has already passed. Pick a later time.'; return; }
    fd.set('scheduledAts', JSON.stringify(times.map((d) => d.toISOString())));
  }
  if (!form.media.files[0]) fd.delete('media');
  if (!form.media.files[0] && composeClip) fd.set('clipId', composeClip.id);
  fd.set('look', lookState.look);
  fd.set('removeText', lookState.removeText ? '1' : '0');
  fd.set('fit', $('#fit-each').checked ? '1' : '0');
  if (ttOn()) fd.set('tiktok', JSON.stringify(ttChoices()));
  const msg = $('#compose-msg');
  msg.textContent = 'Saving…';
  form.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try {
    let made;
    try {
      made = await api('/posts', { method: 'POST', body: fd });
    } catch (e) {
      // No duplicates: the same video is already on one of these accounts within 21 days.
      if (!e.data?.repeat) throw e;
      const list = e.data.repeats.slice(0, 6).map((r) => `• ${NAMES[r.platform] || r.platform} ${r.account}: ${r.status === 'published' ? 'posted' : 'scheduled'} ${fmtDateTime(r.when)}`).join('\n');
      if (!confirm(`${e.data.error}\n\n${list}\n\nSchedule it anyway?`)) { msg.textContent = 'Not scheduled. Pick another video, or another account or date.'; return; }
      fd.set('allowRepeat', '1');
      msg.textContent = 'Saving…';
      made = await api('/posts', { method: 'POST', body: fd });
    }
    form.reset(); $('#gif-note').hidden = true;
    resetTimes();
    if (made.created > 1) nextBanner = `Scheduled ${made.created} posts. Drag any of them on the calendar to change its day or time.`;
    composeClip = null;
    showComposeClip();
    showLook();
    tt.acct = null; updateTikTok();
    calMonth = startOfMonth(when);
    location.hash = 'calendar';
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    form.querySelectorAll('button').forEach((b) => (b.disabled = false));
  }
}
form.addEventListener('submit', (e) => { e.preventDefault(); submitPost(false); });
$('#post-now').onclick = () => submitPost(true);

// The More menu closes after a choice, or a tap anywhere else.
document.addEventListener('click', (e) => {
  const m = $('#cal-more');
  if (m?.open && (!m.contains(e.target) || e.target.closest('.more-item'))) setTimeout(() => { m.open = false; }, 0);
});

// ---------- Import ----------
$('#import-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  banner(`Importing ${file.name}…`);
  const fd = new FormData();
  fd.set('bundle', file);
  try {
    const r = await api('/import', { method: 'POST', body: fd });
    banner(`${r.removed ? `Removed ${r.removed} old post(s). ` : ''}${r.updated ? `Updated ${r.updated} post(s). ` : ''}Imported ${r.imported} post(s)${r.skipped ? `, skipped ${r.skipped} already on the calendar` : ''}.`);
    if (r.first) calMonth = startOfMonth(new Date(r.first));
    renderCalendar();
  } catch (err) {
    banner(err.message, true);
  }
};

// ---------- Delete all (start fresh) ----------
$('#delete-all').onclick = async () => {
  try {
    const { count } = await api('/posts/unsent/count');
    if (!count) return banner('There are no scheduled posts to delete.');
    if (!confirm(`Delete all ${count} scheduled post${count === 1 ? '' : 's'} and start fresh?\n\nPosts that already went out stay. This can't be undone.`)) return;
    const r = await api('/posts/unsent', { method: 'DELETE' });
    banner(`Deleted ${r.deleted} scheduled post${r.deleted === 1 ? '' : 's'}. Your calendar is empty and ready for new posts.`);
    renderCalendar();
  } catch (err) {
    banner(err.message, true);
  }
};

// ---------- Analytics ----------
const PL_COLOR = { facebook: '#1877F2', instagram: '#D6249F', youtube: '#FF0000', tiktok: 'var(--tiktok)' };
let anDays = (() => { try { return Number(localStorage.getItem('anDays')) || 30; } catch { return 30; } })();
let anPlatform = 'all';
let anSort = { key: 'published_at', dir: -1 };
let anData = null;
let anShowAll = false;
// Which accounts Analytics shows: '' = all, 'a:<id>' = one account, 'g:<word>' = every account
// whose name starts with that word (e.g. all 4 Trinity accounts).
let anAcct = (() => { try { return localStorage.getItem('anAcct') || ''; } catch { return ''; } })();
const brandKey = (name) => (String(name || '').toLowerCase().match(/[\p{L}\p{N}]+/u) || [''])[0];
function anGroups() {
  const by = {};
  accounts.forEach((a) => { const k = brandKey(a.name); if (k.length >= 3) (by[k] ||= []).push(a); });
  return Object.entries(by).filter(([, l]) => l.length > 1).map(([k, l]) => ({ key: k, list: l, label: l.map((a) => a.name).sort((x, y) => x.length - y.length)[0].split(/[\s|,-]+/)[0] }));
}
// The account ids picked right now (null = all accounts), and a short name for them.
function anPicked() {
  if (anAcct.startsWith('a:')) {
    const a = accounts.find((x) => String(x.id) === anAcct.slice(2));
    if (a) return { ids: new Set([a.id]), who: a.name, platform: a.platform };
  }
  if (anAcct.startsWith('g:')) {
    const g = anGroups().find((x) => x.key === anAcct.slice(2));
    if (g) return { ids: new Set(g.list.map((a) => a.id)), who: g.label, group: true };
  }
  return null;
}
function setAnAcct(v) {
  anAcct = v;
  try { localStorage.setItem('anAcct', v); } catch { /* private mode */ }
  drawAnalytics();
  $('#view-analytics').scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}
$('#an-acct').addEventListener('change', (e) => { if (e.target.id === 'an-acct-pick') setAnAcct(e.target.value); });
$('#an-acct').addEventListener('click', (e) => { if (e.target.closest('#an-acct-all')) setAnAcct(''); });
$('#an-followers').addEventListener('click', (e) => { const t = e.target.closest('[data-acct]'); if (t) setAnAcct(`a:${t.dataset.acct}`); });
let anTopBy = (() => { try { return localStorage.getItem('anTopBy') || 'views'; } catch { return 'views'; } })();

$('#an-range').onclick = (e) => {
  const b = e.target.closest('button[data-days]');
  if (!b) return;
  anDays = Number(b.dataset.days);
  try { localStorage.setItem('anDays', anDays); } catch { /* private mode */ }
  renderAnalytics();
};
$('#an-filter').onclick = (e) => { const b = e.target.closest('button[data-pl]'); if (b) { anPlatform = b.dataset.pl; drawAnalytics(); } };
$('#an-top-by').onclick = (e) => {
  const b = e.target.closest('button[data-by]');
  if (!b) return;
  anTopBy = b.dataset.by;
  try { localStorage.setItem('anTopBy', anTopBy); } catch { /* private mode */ }
  drawAnalytics();
};
// Tapping a post (top list or table) opens its numbers and the comments.
$('#an-top').onclick = (e) => { const r = e.target.closest('[data-tid]'); if (r) { e.preventDefault(); openPostStats(r.dataset.tid); } };
$('#an-table tbody').onclick = (e) => { const r = e.target.closest('tr[data-tid]'); if (r && !e.target.closest('a')) openPostStats(r.dataset.tid); };
// Tapping the Engagement or Comments tile shows the posts behind that number.
$('#an-tiles').onclick = (e) => {
  const t = e.target.closest('[data-tile]');
  if (!t) return;
  anTopBy = t.dataset.tile === 'views' ? 'views' : 'eng';
  drawAnalytics();
  $('#an-top-head').scrollIntoView({ behavior: 'smooth', block: 'center' });
};
$('#an-table thead').onclick = (e) => {
  const th = e.target.closest('th[data-sort]');
  if (!th) return;
  anSort = { key: th.dataset.sort, dir: anSort.key === th.dataset.sort ? -anSort.dir : (['caption', 'account_name'].includes(th.dataset.sort) ? 1 : -1) };
  drawAnalytics();
};
$('#an-refresh').onclick = async (e) => {
  e.target.disabled = true; e.target.textContent = 'Updating…';
  try { await api('/analytics/refresh', { method: 'POST' }); await renderAnalytics(); }
  finally { e.target.disabled = false; e.target.textContent = 'Update the numbers'; }
};

function sparkline(values) {
  if (values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${46 - ((v - min) / span) * 40}`).join(' ');
  return `<svg viewBox="0 0 100 50" preserveAspectRatio="none"><defs><linearGradient id="spk" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".25"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,50 ${pts} 100,50" fill="url(#spk)"/><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}

const eng = (p) => (p.likes || 0) + (p.comments || 0) + (p.shares || 0);
const fmtN = (n) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : Math.round(n).toLocaleString());
function change(now, before) {
  if (!before && !now) return '';
  if (!before) return '<span class="chg up">new</span>';
  const pct = Math.round(((now - before) / before) * 100);
  return `<span class="chg ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}">${pct > 0 ? '▲' : pct < 0 ? '▼' : ''} ${Math.abs(pct)}%</span>`;
}

async function renderAnalytics() {
  document.querySelectorAll('#an-range button').forEach((b) => b.classList.toggle('on', Number(b.dataset.days) === anDays));
  anData = await api(`/analytics?days=${anDays}`);
  drawAnalytics();
}

function drawAnalytics() {
  const picked = anPicked();
  if (!picked && anAcct) anAcct = ''; // that account was removed
  const inAcct = (p) => !picked || picked.ids.has(p.account_id);
  const acctPosts = anData.posts.filter(inAcct), acctPrev = anData.previous.filter(inAcct);
  // The big views counter (fill.js): only the picked accounts when some are picked.
  let heroData = anData;
  if (picked) {
    const t = { views: 0, posts: 0, viewsBefore: 0, perPlatform: {}, sendingNow: anData.total?.sendingNow };
    picked.ids.forEach((id) => { const x = anData.byAccount?.[id]; if (x) { t.views += x.views; t.posts += x.posts; t.viewsBefore += x.viewsBefore; const pl = accounts.find((a) => a.id === id)?.platform; if (pl && x.posts) t.perPlatform[pl] = (t.perPlatform[pl] || 0) + x.posts; } });
    heroData = { ...anData, posts: acctPosts, total: t, who: picked.who };
  }
  window.drawViewsHero?.(heroData);
  const { followers: allFollowers, days } = anData;
  const allPosts = acctPosts, allPrev = acctPrev;
  const followers = allFollowers.filter(inAcct);
  const failed = picked ? [...picked.ids].reduce((n, id) => n + (anData.failedByAccount?.[id] || 0), 0) : anData.failed;
  // Account picker: All accounts, groups like "All Trinity accounts", then each account.
  const groups = anGroups();
  const plName = (a) => NAMES[a.platform] || a.platform;
  const opts = [`<option value="">All accounts</option>`]
    .concat(groups.length ? [`<optgroup label="Groups">${groups.map((g) => `<option value="g:${esc(g.key)}" ${anAcct === `g:${g.key}` ? 'selected' : ''}>All ${esc(g.label)} accounts (${g.list.length})</option>`).join('')}</optgroup>`] : [])
    .concat([`<optgroup label="One account">${[...accounts].sort((x, y) => String(x.name).localeCompare(String(y.name))).map((a) => `<option value="a:${a.id}" ${anAcct === `a:${a.id}` ? 'selected' : ''}>${esc(a.name)} · ${esc(plName(a))}</option>`).join('')}</optgroup>`]);
  $('#an-acct').innerHTML = `<label class="an-acct-row"><span>Show</span><select id="an-acct-pick" aria-label="Which accounts to show">${opts.join('')}</select></label>
    ${picked ? `<div class="an-acct-on"><b>Showing only ${esc(picked.who)}${picked.group ? ` (${picked.ids.size} accounts)` : ` on ${esc(NAMES[picked.platform] || '')}`}</b><button type="button" class="btn ghost" id="an-acct-all">Show all accounts</button></div>` : ''}`;
  const platforms = [...new Set([...allPosts.map((p) => p.platform), ...accounts.filter(inAcct).map((a) => a.platform)])];
  if (anPlatform !== 'all' && !platforms.includes(anPlatform)) anPlatform = 'all';
  $('#an-filter').innerHTML = ['all', ...platforms].map((pl) => `<button type="button" data-pl="${pl}" class="${anPlatform === pl ? 'on' : ''}">${pl === 'all' ? 'All platforms' : `${icon(pl)}${NAMES[pl]}`}</button>`).join('');
  const pick = (list) => (anPlatform === 'all' ? list : list.filter((p) => p.platform === anPlatform));
  const posts = pick(allPosts), prev = pick(allPrev);
  const sum = (list, k) => list.reduce((n, p) => n + (k === 'eng' ? eng(p) : (p[k] || 0)), 0);

  // Tiles
  const tiles = [
    ['Posts', posts.length, prev.length, '📣'],
    ['Likes, comments and shares', sum(posts, 'eng'), sum(prev, 'eng'), '🔥'],
    ['Likes', sum(posts, 'likes'), sum(prev, 'likes'), '❤️'],
    ['Comments', sum(posts, 'comments'), sum(prev, 'comments'), '💬'],
    ['Shares', sum(posts, 'shares'), sum(prev, 'shares'), '🔁'],
    ['Views', sum(posts, 'views'), sum(prev, 'views'), '👀'],
    ['Average per post', posts.length ? sum(posts, 'eng') / posts.length : 0, prev.length ? sum(prev, 'eng') / prev.length : 0, '⭐'],
  ];
  const tapTile = { 'Likes, comments and shares': 'eng', Comments: 'eng', Views: 'views' };
  $('#an-tiles').innerHTML = tiles.map(([l, v, b, e]) => `<div class="tile${tapTile[l] ? ' tap' : ''}" ${tapTile[l] ? `data-tile="${tapTile[l]}" role="button" tabindex="0" title="See the posts behind this number"` : ''}><div class="label"><span class="emo">${e}</span>${l}</div>
    <div class="value">${fmtN(v)}</div><div class="sub">${change(v, b)} <span class="muted">vs last ${days} days</span></div></div>`).join('')
    + (failed ? `<button type="button" class="tile bad tap" id="an-failed"><div class="label"><span class="emo">⚠️</span>Failed posts</div><div class="value">${failed}</div><div class="sub muted">Tap to see why and fix them</div></button>` : '');
  $('#an-failed')?.addEventListener('click', () => openFailed(anPlatform === 'all' ? null : anPlatform));

  // Engagement by day, stacked by platform
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days + 1);
  const buckets = [...Array(days)].map(() => ({}));
  const postsPerDay = Array(days).fill(0);
  posts.forEach((p) => {
    const i = Math.floor((new Date(p.published_at) - start) / 864e5);
    if (i < 0 || i >= days) return;
    buckets[i][p.platform] = (buckets[i][p.platform] || 0) + eng(p);
    postsPerDay[i]++;
  });
  const totals = buckets.map((b) => Object.values(b).reduce((a, c) => a + c, 0));
  const max = Math.max(1, ...totals);
  const W = 100 / days;
  const bars = buckets.map((b, i) => {
    let y = 100;
    const d = new Date(start); d.setDate(start.getDate() + i);
    const tip = `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}: ${totals[i]} engagement, ${postsPerDay[i]} post(s)`;
    const segs = Object.entries(b).map(([pl, v]) => { const h = (v / max) * 92; y -= h; return `<rect x="${i * W + W * 0.15}" y="${y}" width="${W * 0.7}" height="${h}" fill="${PL_COLOR[pl]}" rx="${Math.min(W * 0.2, 1)}"/>`; }).join('');
    const dot = postsPerDay[i] && !totals[i] ? `<rect x="${i * W + W * 0.15}" y="98" width="${W * 0.7}" height="2" fill="var(--line)"/>` : '';
    return `<g><title>${tip}</title><rect x="${i * W}" y="0" width="${W}" height="100" fill="transparent"/>${segs}${dot}</g>`;
  }).join('');
  const lbl = (i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  $('#an-chart').innerHTML = posts.length
    ? `<div class="chart"><div class="chart-max">${fmtN(max)}</div><svg viewBox="0 0 100 100" preserveAspectRatio="none">${bars}</svg></div>
       <div class="chart-x"><span>${lbl(0)}</span><span>${lbl(Math.floor(days / 2))}</span><span>Today</span></div>
       <div class="legend">${[...new Set(posts.map((p) => p.platform))].map((pl) => `<span><i style="background:${PL_COLOR[pl]}"></i>${NAMES[pl]}</span>`).join('')}</div>`
    : '<p class="empty small">No published posts in this period yet.</p>';
  $('#an-chart-note').textContent = posts.length ? `Best day: ${lbl(totals.indexOf(Math.max(...totals)))}` : '';

  // By platform
  const byPl = {};
  allPosts.forEach((p) => { const x = (byPl[p.platform] ||= { posts: 0, likes: 0, comments: 0, shares: 0, views: 0, eng: 0 }); x.posts++; ['likes', 'comments', 'shares', 'views'].forEach((k) => (x[k] += p[k] || 0)); x.eng += eng(p); });
  const maxEng = Math.max(1, ...Object.values(byPl).map((x) => x.eng));
  $('#an-platforms').innerHTML = Object.entries(byPl).sort((a, b) => b[1].eng - a[1].eng).map(([pl, x]) => `
    <div class="plrow ${anPlatform !== 'all' && anPlatform !== pl ? 'dim' : ''}">
      <div class="plrow-head">${icon(pl)}<b>${NAMES[pl]}</b><span class="muted small">${x.posts} post${x.posts === 1 ? '' : 's'}</span><b class="plrow-eng">${fmtN(x.eng)}</b></div>
      <div class="bar"><i style="width:${(x.eng / maxEng) * 100}%;background:${PL_COLOR[pl]}"></i></div>
      <div class="plrow-stats"><span>❤️ ${fmtN(x.likes)}</span><span>💬 ${fmtN(x.comments)}</span><span>🔁 ${fmtN(x.shares)}</span>${x.views ? `<span>👀 ${fmtN(x.views)}</span>` : ''}<span class="muted">avg ${fmtN(x.eng / x.posts)}/post</span></div>
    </div>`).join('') || '<p class="empty small">Nothing published yet.</p>';

  // Top posts: most views (falls back to engagement when a platform gives no view count)
  document.querySelectorAll('#an-top-by button').forEach((b) => b.classList.toggle('on', b.dataset.by === anTopBy));
  const score = (p) => (anTopBy === 'views' ? (p.views || 0) : eng(p));
  const top = [...posts].sort((a, b) => score(b) - score(a) || eng(b) - eng(a)).slice(0, 5);
  $('#an-top').innerHTML = top.map((p, i) => `<button type="button" class="top-post" data-tid="${p.id}">
    <span class="rank">${i + 1}</span>${thumb(p, 'tp-thumb')}
    <span class="tp-body"><span class="tp-text">${esc(p.title || p.caption || '(no caption)')}</span>
      <span class="tp-meta">${icon(p.platform)} ${esc(p.account_name)} · ${new Date(p.published_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
      <span class="tp-chips"><span>👀 ${p.views == null ? '–' : fmtN(p.views)}</span><span>❤️ ${fmtN(p.likes || 0)}</span><span class="tp-com">💬 ${fmtN(p.comments || 0)}</span></span></span>
    <span class="tp-nums"><b>${anTopBy === 'views' ? (p.views == null ? '–' : fmtN(p.views)) : fmtN(eng(p))}</b><span class="muted small">${anTopBy === 'views' ? 'views' : 'engagement'}</span></span>
    <span class="tp-go" aria-hidden="true">›</span></button>`).join('') || '<p class="empty small">No published posts in this period yet.</p>';

  // Best weekday + best hours
  const wd = [...Array(7)].map(() => ({ n: 0, e: 0 })), hr = {};
  posts.forEach((p) => {
    const d = new Date(p.published_at);
    const w = (d.getDay() + 6) % 7; wd[w].n++; wd[w].e += eng(p);
    const h = d.getHours(); (hr[h] ||= { n: 0, e: 0 }); hr[h].n++; hr[h].e += eng(p);
  });
  const avg = wd.map((x) => (x.n ? x.e / x.n : 0));
  const maxAvg = Math.max(1, ...avg), best = avg.indexOf(Math.max(...avg));
  $('#an-days-chart').innerHTML = posts.length ? `<div class="wd">${WEEKDAYS.map((d, i) => `<div class="wd-col ${i === best && avg[i] ? 'best' : ''}" title="${wd[i].n} post(s), avg ${fmtN(avg[i])}">
      <span class="wd-val">${avg[i] ? fmtN(avg[i]) : ''}</span><div class="wd-bar"><i style="height:${(avg[i] / maxAvg) * 100}%"></i></div><span>${d}</span></div>`).join('')}</div>` : '<p class="empty small">Post a few times and this fills in.</p>';
  const hours = Object.entries(hr).map(([h, x]) => ({ h: Number(h), avg: x.e / x.n, n: x.n })).sort((a, b) => b.avg - a.avg).slice(0, 3);
  const hName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
  $('#an-hours').innerHTML = hours.map((x, i) => `<div class="hour"><span class="medal">${['🥇', '🥈', '🥉'][i]}</span><b>${hName(x.h)}</b><span class="muted small">${x.n} post${x.n === 1 ? '' : 's'}</span><b class="hour-avg">${fmtN(x.avg)} avg</b></div>`).join('') || '<p class="muted small">Not enough posts yet.</p>';

  // Followers
  const since = anData.since.slice(0, 10);
  const byAcct = {};
  followers.filter((f) => anPlatform === 'all' || f.platform === anPlatform)
    .forEach((f) => (byAcct[f.account_id] ||= { ...f, series: [], prior: null }).series.push(f));
  const lastOf = (a) => a.series[a.series.length - 1].followers;
  $('#an-followers').innerHTML = Object.values(byAcct).sort((x, y) => lastOf(y) - lastOf(x)).map((a) => {
    const inRange = a.series.filter((f) => f.taken_on >= since).map((f) => f.followers);
    const all = a.series.map((f) => f.followers);
    const last = all[all.length - 1], first = inRange[0] ?? last, diff = last - first;
    const series = inRange.length > 1 ? inRange : all;
    const flat = Math.min(...series) === Math.max(...series);
    const pic = acctAvatar(a);
    return `<div class="tile follower tap${picked && picked.ids.size === 1 && picked.ids.has(a.account_id) ? ' on' : ''}" data-acct="${a.account_id}" role="button" tabindex="0" title="Show only ${esc(a.name)}'s posts"><div class="label"><span class="f-avatar">${pic}${icon(a.platform)}</span><span class="f-name">${esc(a.name)}</span></div>
      <div class="value">${last.toLocaleString()} <span class="chg ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '+' : ''}${diff ? diff.toLocaleString() : 'no change'}</span></div>
      ${flat ? '<div class="f-flat">Steady this period</div>' : sparkline(series)}</div>`;
  }).join('') || '<p class="muted">No follower data yet. Tap "Update the numbers", and it will also update automatically every few hours.</p>';

  // Table
  const k = anSort.key;
  const rows = [...posts].sort((a, b) => {
    const va = k === 'eng' ? eng(a) : a[k] ?? -1, vb = k === 'eng' ? eng(b) : b[k] ?? -1;
    return (va > vb ? 1 : va < vb ? -1 : 0) * anSort.dir;
  });
  document.querySelectorAll('#an-table th').forEach((th) => { th.classList.toggle('sorted', th.dataset.sort === k); th.dataset.dir = anSort.dir > 0 ? '▲' : '▼'; });
  $('#an-count').textContent = `(${posts.length})`;
  const LIMIT = 20;
  $('#an-more').innerHTML = rows.length > LIMIT ? `<button class="btn ghost show-all" type="button">${anShowAll ? 'Show fewer' : `Show all ${rows.length} posts`}</button>` : '';
  $('#an-more').onclick = () => { anShowAll = !anShowAll; drawAnalytics(); };
  $('#an-table tbody').innerHTML = (anShowAll ? rows : rows.slice(0, LIMIT)).map((p) => `<tr data-tid="${p.id}" title="Tap to see the comments">
    <td><div class="t-post">${thumb(p, 't-thumb')}${p.permalink ? `<a href="${esc(p.permalink)}" target="_blank" rel="noopener">${esc(p.title || p.caption || '(no caption)')}</a>` : `<span>${esc(p.title || p.caption || '(no caption)')}</span>`}${p.outside ? '<span class="t-outside" title="Posted in the TikTok app, not by Viral Post">in TikTok app</span>' : ''}</div></td>
    <td><span class="t-acct">${icon(p.platform)} ${esc(p.account_name)}</span></td>
    <td>${new Date(p.published_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
    <td>${p.likes ?? '–'}</td><td>${p.comments ?? '–'}</td><td>${p.shares ?? '–'}</td><td>${p.views ?? '–'}</td><td><b>${eng(p)}</b></td></tr>`).join('')
    || '<tr><td colspan="8" class="muted">Nothing published in this period yet.</td></tr>';
}

// One post's numbers plus its comments: who wrote them and what they said.
const ago = (iso) => {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (!(s >= 0)) return '';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
};
function commentHtml(c, reply = false) {
  const who = c.name || 'Someone';
  const initials = who.replace(/^@/, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  const pic = `<span>${esc(initials)}</span>${c.picture ? `<img src="${esc(c.picture)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}`;
  const name = c.profile ? `<a href="${esc(c.profile)}" target="_blank" rel="noopener">${esc(who)}</a>` : esc(who);
  return `<div class="cmt${reply ? ' reply' : ''}"><span class="cmt-pic">${pic}</span>
    <div class="cmt-body"><div class="cmt-bubble"><b>${name}</b><p>${esc(c.text)}</p></div>
      <div class="cmt-meta">${ago(c.time)}${c.likes ? ` · ❤️ ${c.likes}` : ''}${c.replies?.length ? ` · ${c.replies.length} repl${c.replies.length === 1 ? 'y' : 'ies'}` : ''}</div>
      ${(c.replies || []).map((r) => commentHtml(r, true)).join('')}</div></div>`;
}
async function openPostStats(tid) {
  const p = anData.posts.find((x) => String(x.id) === String(tid));
  if (!p) return;
  const dlg = $('#an-dialog');
  const media = p.media_url ? (p.media_type === 'video'
    ? `<video src="${esc(p.media_url)}" ${p.thumb_url ? `poster="${esc(p.thumb_url)}"` : ''} controls playsinline preload="none"></video>`
    : `<img src="${esc(p.media_url)}" alt="">`) : '';
  dlg.innerHTML = `<div class="and-head">${icon(p.platform)}<div><b>${esc(p.account_name)}</b><small>${fmtDateTime(p.published_at)}</small></div>
      <button class="btn ghost and-x" type="button" aria-label="Close">✕</button></div>
    <div class="and-post">${media}<p>${esc(p.title || p.caption || '(no caption)')}</p></div>
    <div class="and-stats">
      <div><b>${p.views == null ? '–' : fmtN(p.views)}</b><span>👀 Views</span></div>
      <div><b>${fmtN(p.likes || 0)}</b><span>❤️ Likes</span></div>
      <div><b>${fmtN(p.comments || 0)}</b><span>💬 Comments</span></div>
      <div><b>${p.shares == null ? '–' : fmtN(p.shares)}</b><span>🔁 Shares</span></div>
    </div>
    <h3 class="and-h">Comments</h3>
    <div class="and-comments" id="and-comments"><p class="muted">Loading comments…</p></div>
    <div class="row and-actions">${p.permalink ? `<a class="btn primary" href="${esc(p.permalink)}" target="_blank" rel="noopener">Open post on ${NAMES[p.platform]}</a>` : ''}<button class="btn ghost and-close" type="button">Close</button></div>`;
  dlg.showModal(); dlg.scrollTop = 0; document.activeElement?.blur();
  dlg.querySelectorAll('.and-x, .and-close').forEach((b) => (b.onclick = () => dlg.close()));
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
  let r;
  if (p.outside) r = { comments: [], note: 'This video was posted in the TikTok app, not by Viral Post. TikTok doesn\'t let apps read comments. Tap "Open post" to see them in TikTok.' };
  else try { r = await api(`/analytics/comments/${tid}`); } catch (e) { r = { comments: [], note: e.message }; }
  if (!dlg.open) return;
  const box = $('#and-comments');
  const list = r.comments || [];
  box.innerHTML = (r.note ? `<p class="and-note">${esc(r.note)}</p>` : '')
    + (list.length
      ? `<p class="muted small and-count">${list.length}${r.more ? '+' : ''} comment${list.length === 1 ? '' : 's'} · newest first</p>${list.map((c) => commentHtml(c)).join('')}`
      : (r.note ? '' : '<p class="muted and-empty">No comments on this post yet.</p>'));
}

// ---------- Accounts ----------
// A round picture for an account: its photo if it has one that loads, otherwise its initials
// on the platform's color (Facebook Page photos often can't be loaded).
function acctAvatar(a) {
  const initials = String(a.name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return `<span class="acct-av ${esc(a.platform)}"><span>${esc(initials)}</span>${a.picture_url ? `<img src="${esc(a.picture_url)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
}

async function renderAccounts() {
  const status = await api('/status');
  const notes = [];
  if (status.saas) {
    // A customer of the sellable version: no technical setup, just their plan and sign out.
    if (!$('#saas-links')) $('#view-accounts .view-head .row').insertAdjacentHTML('beforeend', '<span id="saas-links"><a class="btn" href="/account">Plan &amp; settings</a> <a class="btn" href="/logout">Sign out</a></span>');
    // YouTube and TikTok are only offered once the owner switches them on for customers.
    $('#view-accounts a[href="/auth/youtube"]').style.display = status.youtubeConfigured ? '' : 'none';
    $('#view-accounts a[href="/auth/tiktok"]').style.display = status.tiktokConfigured ? '' : 'none';
    const names = ['Facebook', status.youtubeConfigured && 'Google', status.tiktokConfigured && 'TikTok'].filter(Boolean);
    notes.push(`Click a Connect button and sign in to ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : 'Facebook'}. You choose which Pages, profiles and channels Viral Post may post to, and you can remove them here any time.`);
    if (status.metaTestersOnly) notes.push('<b>Facebook and Instagram during the beta:</b> Facebook only lets you connect after we add you as a Tester. Reply to your welcome message with the name on your Facebook profile. You will get an invite. Accept it at <a href="https://developers.facebook.com/requests/" target="_blank" rel="noopener">developers.facebook.com/requests</a>, then come back here and click Connect. Instagram must be a Business or Creator account linked to your Facebook Page.');
    if (!status.youtubeConfigured || !status.tiktokConfigured) notes.push(`${[!status.youtubeConfigured && 'YouTube', !status.tiktokConfigured && 'TikTok'].filter(Boolean).join(' and ')} will be added after the beta.`);
    if (status.tiktokConfigured && status.tiktokMode !== 'direct') notes.push('TikTok videos go to your TikTok inbox at the scheduled time; open TikTok and tap Post to finish.');
  }
  if (status.saas) { $('#setup-notes').innerHTML = `<div class="note">${notes.map((n) => `<div>${n}</div>`).join('')}</div>`; }
  else {
  if (!status.metaConfigured) notes.push('Add your <code>META_APP_ID</code> and <code>META_APP_SECRET</code> to the <code>.env</code> file, then restart the app.');
  notes.push(`In your Meta app, add <code>${esc(status.redirectUri)}</code> as a Valid OAuth Redirect URI (Facebook Login → Settings).`);
  if (!status.youtubeConfigured) notes.push('To add YouTube: in Terminal run <code>npm run youtube-keys</code>, then <code>npm run background:on</code>.');
  else notes.push(`In Google Cloud, your OAuth client's Authorized redirect URI must be <code>${esc(status.youtubeRedirectUri)}</code>.`);
  if (!status.tiktokConfigured) notes.push('To add TikTok: in Terminal run <code>npm run tiktok-keys</code>, then <code>npm run background:on</code>.');
  else notes.push(`TikTok mode: <b>${status.tiktokMode === 'direct' ? 'posts by itself' : 'sends to your TikTok inbox, then you tap Post'}</b>. TikTok redirect URI: <code>${esc(status.tiktokRedirectUri)}</code>.`);
  if (!status.instagramReady) notes.push('Instagram posting needs <code>PUBLIC_BASE_URL</code> to be a public https address. Facebook posts work without it.');
  // Technical setup lines are folded away so the page stays clean; open them only when needed.
  $('#setup-notes').innerHTML = `<details class="note setup-help"><summary>Setup help</summary>${notes.map((n) => `<div>${n}</div>`).join('')}</details>`;
  }

  $('#account-list').innerHTML = accounts.map((a) => `<div class="account">
      ${acctAvatar(a)}
      <div class="grow"><b>${esc(a.name)}</b><div class="muted">${icon(a.platform)} ${a.platform === 'facebook' ? 'Facebook Page' : ({ youtube: 'YouTube channel', tiktok: 'TikTok' }[a.platform] || 'Instagram') + (a.username ? ' · @' + esc(a.username) : '')}</div>
      ${a.platform === 'tiktok' ? `<label class="check ai-acct" title="TikTok requires a label on realistic AI videos"><input type="checkbox" data-ai="${a.id}"${a.ai ? ' checked' : ''}> <span>All videos here are made with AI</span></label>` : ''}
      ${a.platform === 'facebook' || a.platform === 'instagram' ? `<label class="check ai-acct" title="Sends Meta's AI label (is_ai_generated) with every post to this account"><input type="checkbox" data-ai="${a.id}"${a.ai ? ' checked' : ''}> <span>Made with AI</span></label>
        ${a.ai ? `<div class="muted small">${a.platform === 'facebook' ? 'Every Reel gets Meta\'s AI label. Photos, text and wide videos can\'t carry it, so they stop instead of posting.' : 'Every post gets Meta\'s AI label.'}</div>` : ''}` : ''}</div>
      <button class="btn danger" data-remove="${a.id}">Remove</button></div>`).join('')
    || '<p class="muted">No accounts connected yet.</p>';
  window.drawAccountHealth?.(); // green / yellow / red light on each account (safeguards.js)
  $('#account-list').onchange = async (e) => {
    const id = e.target.dataset.ai;
    if (!id) return;
    try {
      await api(`/accounts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ai: e.target.checked }) });
      const a = accounts.find((x) => String(x.id) === id);
      if (a) a.ai = e.target.checked;
      const meta = a && (a.platform === 'facebook' || a.platform === 'instagram');
      banner(!e.target.checked ? 'AI label turned off for this account.'
        : meta ? `Done. Every post to ${a.name} will be sent to ${a.platform === 'facebook' ? 'Facebook' : 'Instagram'} with the Made with AI label.`
        : 'Done. Every TikTok video on this account will be labeled AI-generated.');
      if (meta) route();
    } catch (err) { e.target.checked = !e.target.checked; alert(err.message); }
  };
  $('#account-list').onclick = async (e) => {
    const id = e.target.dataset.remove;
    if (id && confirm('Remove this account? Its scheduled posts to it will be cancelled.')) {
      await api(`/accounts/${id}`, { method: 'DELETE' });
      route();
    }
  };
}

route();

// Keep the app's files on the phone so it opens instantly.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
