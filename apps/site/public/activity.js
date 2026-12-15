(() => {
  if (!globalThis.crypto?.randomUUID) return;
  const nav = performance.getEntriesByType('navigation')[0];
  const page = nav?.serverTiming?.find((item) => item.name === 'portfolio')?.description;
  const elapsed = () => Math.max(0, Math.floor(performance.now() - (nav?.responseStart ?? 0)));
  let focus = document.hasFocus() ? elapsed() : null;
  const send = (data) => {
    const body = JSON.stringify({ id: crypto.randomUUID(), path: location.pathname, page, elapsed: elapsed(), ...data });
    if (data.kind === 'time' && navigator.sendBeacon?.('/api/activity', new Blob([body], { type: 'application/json' }))) return;
    void fetch('/api/activity', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => {});
  };
  send({ kind: 'confirm' });
  const action = (control, destination) => send({ kind: 'action', control, destination });
  function activate(e) {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const el = e.target.closest('a[href],button');
    if (!el) return;
    if (el.hasAttribute('data-copy-email')) return action('contact', 'email');
    if (!el.href) return;
    if (el.origin === location.origin && el.target !== '_blank' && e.type === 'click') flush();
    const control =
      el.dataset.activity ||
      (el.matches('.project-card-link')
        ? 'card'
        : el.pathname.endsWith('.pdf')
          ? 'pdf'
          : el.closest('footer')
            ? 'contact'
            : el.origin === location.origin
              ? 'navigation'
              : 'link');
    action(control, el.href);
  }
  document.addEventListener('click', activate, true);
  document.addEventListener('auxclick', activate, true);
  document.addEventListener('portfolio-command', (e) => action('command', e.detail));
  document.addEventListener('portfolio-language', (e) => action('language', e.detail));
  const panel = document.querySelector('[data-terminal-panel]');
  if (panel)
    new MutationObserver(() => {
      if (!panel.hidden) action('terminal');
    }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  let last = performance.now(),
    since = document.hidden ? null : last;
  function flush() {
    const now = performance.now();
    const ms = since === null ? 0 : Math.min(60000, Math.floor(Math.min(now, last + 300000) - since));
    if (ms > 0) send({ kind: 'time', ms, focus });
    since = document.hidden || now - last >= 300000 ? null : now;
  }
  function resume() {
    if (document.hidden) return;
    const now = performance.now();
    if (since === null || now - last >= 300000) since = now;
    last = now;
  }
  for (const type of ['pointermove', 'pointerdown', 'scroll', 'keydown', 'touchstart'])
    addEventListener(type, resume, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? flush() : resume()));
  addEventListener('pagehide', () => {
    flush();
    since = null;
  });
  addEventListener('pageshow', resume);
  addEventListener('focus', () => {
    flush();
    focus = elapsed();
    resume();
  });
  setInterval(flush, 30000);
})();
