// Outfit video maker (New post step 3). Pick photos or short clips of each outfit, type a
// label for each one and one line on top, and the Mac makes one tall TikTok-style video with
// quick cuts. The video then goes into New post like a file you picked yourself.
(function () {
  const dlg = document.getElementById('outfit-dialog');
  const openBtn = document.getElementById('outfit-open');
  if (!dlg || !openBtn) return;
  const form = document.getElementById('compose-form') || document.querySelector('form [name=media]')?.form;
  let picked = []; // [{ file, url, label }]

  const escH = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const aiPicked = () => (window.accounts || (typeof accounts !== 'undefined' ? accounts : []))
    .some((a) => a.ai && form?.querySelector(`[name=accountIds][value="${a.id}"]:checked`));

  function draw(msg = '') {
    dlg.innerHTML = `
      <h2>👗 Make an outfit video</h2>
      <p class="muted">Pick a photo or short clip for each outfit, in order. Each photo shows for a moment with a slow zoom. Clips keep their length (up to 15 seconds). Add a sound in the TikTok app before you post.</p>
      <label class="field"><span><b>1</b> Photos or clips of each outfit</span>
        <input type="file" id="of-files" class="big-file" multiple accept="image/jpeg,image/png,video/mp4,video/quicktime"></label>
      <div class="of-list" id="of-list">${picked.map((p, i) => `
        <div class="of-item">
          ${p.file.type.startsWith('video') ? `<video src="${p.url}" muted playsinline></video>` : `<img src="${p.url}" alt="">`}
          <div class="of-item-text">
            <small class="muted">Outfit ${i + 1}</small>
            <textarea rows="2" data-i="${i}" placeholder="Label, for example:&#10;Light Denim + Navy">${escH(p.label)}</textarea>
            <div class="of-item-btns">
              <button type="button" class="btn ghost" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button>
              <button type="button" class="btn ghost" data-down="${i}" ${i < picked.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button>
              <button type="button" class="btn ghost" data-del="${i}">Remove</button>
            </div>
          </div>
        </div>`).join('')}</div>
      <label class="field"><span><b>2</b> Words on top the whole time <small>(the hook)</small></span>
        <input type="text" id="of-top" maxlength="120" placeholder="finally found the coziest fall set" value="${escH(dlg.dataset.top || '')}"></label>
      <label class="field"><span><b>3</b> How long each photo shows</span>
        <select id="of-sec">${[1.5, 2, 2.5, 3, 4].map((s) => `<option value="${s}"${String(s) === (dlg.dataset.sec || '2') ? ' selected' : ''}>${s} seconds</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="of-ai"${dlg.dataset.ai !== '0' ? ' checked' : ''}> <span><b>Show "AI-generated" in the corner</b> <small class="muted">Keep this on for Trinity and other AI videos.</small></span></label>
      <p class="of-msg" id="of-msg" aria-live="polite">${escH(msg)}</p>
      <div class="row end">
        <button type="button" class="btn ghost" id="of-cancel">Cancel</button>
        <button type="button" class="btn primary" id="of-make" ${picked.length ? '' : 'disabled'}>Make my video</button>
      </div>`;
    dlg.querySelector('#of-files').onchange = (e) => {
      for (const file of e.target.files) picked.push({ file, url: URL.createObjectURL(file), label: '' });
      remember(); draw();
    };
    dlg.querySelector('#of-cancel').onclick = () => dlg.close();
    dlg.querySelector('#of-make').onclick = make;
    dlg.querySelector('#of-list').oninput = (e) => { const i = e.target.dataset.i; if (i !== undefined) picked[i].label = e.target.value; };
    dlg.querySelector('#of-list').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.del !== undefined) { URL.revokeObjectURL(picked[d.del].url); picked.splice(Number(d.del), 1); }
      if (d.up !== undefined) { const i = Number(d.up); [picked[i - 1], picked[i]] = [picked[i], picked[i - 1]]; }
      if (d.down !== undefined) { const i = Number(d.down); [picked[i + 1], picked[i]] = [picked[i], picked[i + 1]]; }
      remember(); draw();
    };
  }
  function remember() {
    const top = dlg.querySelector('#of-top'); if (top) dlg.dataset.top = top.value;
    const sec = dlg.querySelector('#of-sec'); if (sec) dlg.dataset.sec = sec.value;
    const ai = dlg.querySelector('#of-ai'); if (ai) dlg.dataset.ai = ai.checked ? '1' : '0';
  }

  async function make() {
    remember();
    const btn = dlg.querySelector('#of-make');
    btn.disabled = true; btn.textContent = 'Making your video…';
    dlg.querySelector('#of-msg').textContent = 'This takes about a minute on your Mac. Keep this window open.';
    const fd = new FormData();
    picked.forEach((p) => fd.append('files', p.file, p.file.name));
    fd.set('labels', JSON.stringify(picked.map((p) => p.label)));
    fd.set('top', dlg.dataset.top || '');
    fd.set('photoSec', dlg.dataset.sec || '2');
    fd.set('aiTag', dlg.dataset.ai === '0' ? '0' : '1');
    try {
      const res = await fetch('/api/outfit-video', { method: 'POST', body: fd });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The outfit video could not be made.');
      const blob = await (await fetch(out.url)).blob();
      const file = new File([blob], out.file, { type: 'video/mp4' });
      const dt = new DataTransfer();
      dt.items.add(file);
      form.media.files = dt.files;
      form.media.dispatchEvent(new Event('change', { bubbles: true }));
      form.dispatchEvent(new Event('input', { bubbles: true }));
      dlg.innerHTML = `<h2>Your outfit video is ready</h2>
        <video src="${out.url}" controls playsinline autoplay muted loop></video>
        <p>It is ${out.seconds} seconds long and is now in step 3 of New post. Pick a time and tap Schedule it.</p>
        <div class="row end"><a class="btn ghost" href="${out.url}" download="${escH(out.file)}">Save a copy</a><button type="button" class="btn primary" id="of-done">Done</button></div>`;
      dlg.querySelector('#of-done').onclick = () => dlg.close();
      picked = [];
    } catch (err) {
      draw(err.message);
    }
  }

  openBtn.onclick = () => {
    if (!('ai' in dlg.dataset) && aiPicked()) dlg.dataset.ai = '1';
    draw();
    dlg.showModal();
    dlg.scrollTop = 0;
  };
})();
