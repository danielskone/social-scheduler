// "Install the app" button for Viral Post and Viral Clips, on the app itself and on the public
// sign-up pages. Any element with data-install becomes the button. It hides itself when the app
// is already opened from its own icon.
//   Chrome, Edge, Android: the browser's own install window.
//   iPhone and iPad: Share, then Add to Home Screen (Apple has no install window for websites).
//   Mac Safari: File, then Add to Dock.
(() => {
  const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const macSafari = !ios && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
  const appName = () => (typeof THIS_APP !== 'undefined' && THIS_APP.name) || document.querySelector('meta[name="application-name"]')?.content || 'Viral Post';
  let prompt = null;

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; draw(); });
  window.addEventListener('appinstalled', () => { prompt = null; draw(); });

  const SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" style="vertical-align:-3px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round"><path d="M12 14.5V3.5M8 7l4-4 4 4"/><path d="M8 10.5H6.5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H16"/></svg>';
  function steps() {
    if (ios) {
      return ['Open this page in <b>Safari</b>.', `Tap the Share button ${SHARE} at the bottom (on iPad, at the top).`, 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>. Now open it from its new icon.'];
    }
    if (macSafari) return ['At the top of the screen, click the <b>File</b> menu.', 'Click <b>Add to Dock</b>.', 'Click <b>Add</b>. Now open it from the Dock.'];
    return ['Open this page in <b>Google Chrome</b> or <b>Microsoft Edge</b>.', 'Click the install icon at the right end of the address bar. It looks like a little screen with an arrow.', 'Click <b>Install</b>. Now it opens from its own icon.'];
  }

  function help() {
    let dlg = document.getElementById('install-dlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'install-dlg';
      dlg.style.cssText = 'max-width:420px;width:calc(100vw - 32px);border:0;border-radius:18px;padding:22px;font:inherit;color:inherit;background:var(--panel,var(--card,#fff))';
      document.body.append(dlg);
    }
    dlg.innerHTML = `<h2 style="margin:0 0 10px;font-size:1.25rem">Install ${appName()}</h2>
      <p style="margin:0 0 10px">It gets its own icon and opens like any other app.</p>
      <ol style="margin:0 0 16px;padding-left:22px;line-height:1.6">${steps().map((s) => `<li>${s}</li>`).join('')}</ol>
      <div style="text-align:right"><button type="button" class="btn primary" data-close>Got it</button></div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.showModal();
  }

  async function run() {
    if (prompt) {
      const p = prompt; prompt = null;
      p.prompt();
      try { await p.userChoice; } catch { /* closed */ }
      draw();
      return;
    }
    help();
  }

  function draw() {
    document.querySelectorAll('[data-install]').forEach((b) => {
      b.hidden = standalone();
      if (!b.dataset.wired) { b.dataset.wired = '1'; b.addEventListener('click', (e) => { e.preventDefault(); run(); }); }
    });
  }
  window.VPInstall = { run, help, draw };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw); else draw();
})();
