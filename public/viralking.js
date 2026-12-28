// ViralKing AI picker. Shows the avatars, products and videos from Daniel's own ViralKing AI
// app, and hands the ones he taps to New post or to Make an outfit video, just like files
// picked from the Mac. The first time, it asks for the ViralKing email and password once.
(function () {
  const dlg = document.getElementById('vk-dialog');
  if (!dlg) return;
  const escH = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let status = null;
  let groups = null;
  let tab = '';
  let search = '';
  let chosen = new Set();
  let job = null; // { multiple, only, resolve }

  async function loadStatus() {
    try { status = await (await fetch('/api/viralking/status')).json(); } catch { status = { available: false }; }
    return status;
  }

  function connectForm(msg = '') {
    dlg.innerHTML = `
      <h2>👑 Connect ViralKing AI</h2>
      <p>Type the email and password you use to sign in to ViralKing AI. You only do this once. They stay on your Mac.</p>
      <form id="vk-form" class="vk-form">
        <label class="field"><span>ViralKing AI email</span><input type="email" name="email" autocomplete="username" required value="${escH(status?.email || '')}"></label>
        <label class="field"><span>ViralKing AI password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <p class="vk-msg" id="vk-msg" aria-live="polite">${escH(msg)}</p>
        <div class="row end">
          <button type="button" class="btn ghost" id="vk-cancel">Cancel</button>
          <button type="submit" class="btn primary" id="vk-go">Connect</button>
        </div>
      </form>`;
    dlg.querySelector('#vk-cancel').onclick = () => finish([]);
    dlg.querySelector('#vk-form').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = dlg.querySelector('#vk-go');
      btn.disabled = true; btn.textContent = 'Connecting…';
      const res = await fetch('/api/viralking/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: f.email.value, password: f.password.value }) }).catch(() => null);
      const out = res ? await res.json().catch(() => ({})) : {};
      if (!res || !res.ok) return connectForm(out.error || 'Viral Post could not reach your Mac. Try again.');
      await loadStatus();
      groups = null;
      showMedia();
    };
    setTimeout(() => dlg.querySelector('[name=email]')?.focus(), 50);
  }

  async function showMedia(msg = '') {
    if (!groups) {
      dlg.innerHTML = '<h2>👑 ViralKing AI</h2><p class="muted">Getting your pictures and videos from ViralKing AI…</p>';
      const res = await fetch('/api/viralking/media').catch(() => null);
      const out = res ? await res.json().catch(() => ({})) : {};
      if (res && res.status === 401) return connectForm(out.error);
      if (!res || !res.ok) {
        dlg.innerHTML = `<h2>👑 ViralKing AI</h2><p>${escH(out.error || 'ViralKing AI did not answer. Try again in a minute.')}</p>
          <div class="row end"><button type="button" class="btn ghost" id="vk-close">Close</button><button type="button" class="btn primary" id="vk-retry">Try again</button></div>`;
        dlg.querySelector('#vk-close').onclick = () => finish([]);
        dlg.querySelector('#vk-retry').onclick = () => showMedia();
        return;
      }
      groups = out.groups || [];
    }
    const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => (!job.only || i.type === job.only) && (!search || i.name.toLowerCase().includes(search.toLowerCase()))) }))
      .filter((g) => g.items.length);
    if (!shown.some((g) => g.kind === tab)) tab = shown[0]?.kind || '';
    const g = shown.find((x) => x.kind === tab);
    dlg.innerHTML = `
      <div class="vk-head"><h2>👑 Pick from ViralKing AI</h2><button type="button" class="btn ghost" id="vk-x" aria-label="Close">✕</button></div>
      <input type="search" id="vk-search" class="vk-search" placeholder="Search by name, for example Trinity" value="${escH(search)}">
      <div class="vk-tabs" role="tablist">${shown.map((x) => `<button type="button" role="tab" class="vk-tab${x.kind === tab ? ' on' : ''}" data-tab="${x.kind}">${escH(x.label)} <small>${x.items.length}</small></button>`).join('')}</div>
      <div class="vk-grid">${g ? g.items.map((i) => `
        <button type="button" class="vk-item${chosen.has(i.id) ? ' on' : ''}" data-id="${i.id}" title="${escH(i.name)}">
          <span class="vk-novid">${i.type === 'video' ? '▶' : ''}</span>
          ${i.thumb || i.type === 'image' ? `<img loading="lazy" src="/api/viralking/thumb/${i.id}" alt="" onerror="this.remove()">` : ''}
          ${i.type === 'video' ? '<span class="vk-badge">▶ Video</span>' : ''}${i.liked ? '<span class="vk-heart">♥</span>' : ''}
          <span class="vk-check">✓</span>
          <span class="vk-name">${escH(i.name)}</span>
        </button>`).join('') : `<p class="muted">${search ? 'Nothing with that name.' : 'Nothing here yet. Make something in ViralKing AI first.'}</p>`}</div>
      <p class="vk-msg" id="vk-msg" aria-live="polite">${escH(msg)}</p>
      <div class="row end vk-foot">
        <button type="button" class="btn ghost vk-out" id="vk-out">Sign out of ViralKing AI</button>
        <button type="button" class="btn ghost" id="vk-cancel">Cancel</button>
        <button type="button" class="btn primary" id="vk-use" ${chosen.size ? '' : 'disabled'}>${chosen.size > 1 ? `Use these ${chosen.size}` : 'Use this'}</button>
      </div>`;
    dlg.querySelector('#vk-x').onclick = () => finish([]);
    dlg.querySelector('#vk-cancel').onclick = () => finish([]);
    dlg.querySelector('#vk-use').onclick = use;
    dlg.querySelector('#vk-out').onclick = async () => {
      if (!confirm('Sign out of ViralKing AI in Viral Post? You can connect again any time.')) return;
      await fetch('/api/viralking/disconnect', { method: 'POST' });
      groups = null; chosen = new Set(); await loadStatus(); connectForm();
    };
    const s = dlg.querySelector('#vk-search');
    s.oninput = () => { search = s.value; const pos = s.selectionStart; showMedia(); const n = dlg.querySelector('#vk-search'); n.focus(); n.setSelectionRange(pos, pos); };
    dlg.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; showMedia(); }; });
    dlg.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => {
      const id = b.dataset.id;
      if (!job.multiple) chosen = new Set(chosen.has(id) ? [] : [id]);
      else if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
      showMedia();
    }; });
  }

  async function use() {
    const btn = dlg.querySelector('#vk-use');
    btn.disabled = true;
    const all = groups.flatMap((g) => g.items);
    const ids = [...chosen];
    const files = [];
    try {
      for (const [n, id] of ids.entries()) {
        btn.textContent = ids.length > 1 ? `Getting ${n + 1} of ${ids.length}…` : 'Getting it…';
        const res = await fetch(`/api/viralking/file/${id}`);
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'ViralKing AI did not send that file.');
        const item = all.find((i) => i.id === id) || {};
        const name = decodeURIComponent(res.headers.get('X-File-Name') || '') || `${item.name || 'viralking'}.${item.type === 'video' ? 'mp4' : 'png'}`;
        files.push(new File([await res.blob()], name, { type: res.headers.get('Content-Type') || item.mime }));
      }
    } catch (err) {
      return showMedia(err.message);
    }
    finish(files);
  }

  function finish(files) {
    const j = job;
    job = null;
    chosen = new Set();
    dlg.close();
    if (j) j.resolve(files);
  }
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish([]); });

  // Opens the picker. Gives back the picked files (an empty list if closed).
  window.viralKingPick = async ({ multiple = false, only = '' } = {}) => {
    if (job) finish([]);
    await loadStatus();
    if (!status.available) return [];
    return new Promise((resolve) => {
      job = { multiple, only, resolve };
      if (status.connected) showMedia(); else connectForm();
      dlg.showModal();
      dlg.scrollTop = 0;
    });
  };

  // Show the ViralKing buttons only on Daniel's own copy.
  loadStatus().then((s) => {
    if (!s.available) return;
    document.body.classList.add('vk-on');
    const btn = document.getElementById('vk-open');
    const form = document.getElementById('compose-form') || document.querySelector('form [name=media]')?.form;
    if (!btn || !form) return;
    btn.onclick = async () => {
      const [file] = await window.viralKingPick({ multiple: false });
      if (!file) return;
      const dt = new DataTransfer();
      dt.items.add(file);
      form.media.files = dt.files;
      form.media.dispatchEvent(new Event('change', { bubbles: true }));
      form.dispatchEvent(new Event('input', { bubbles: true }));
    };
  });
})();
