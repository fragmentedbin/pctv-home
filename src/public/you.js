// The theme follows the active profile's colour (see you.css). Remembered, so a page opens in the right one.
(() => {
  window.setSeed = c => {
    if (!/^#[0-9a-f]{6}$/i.test(c || '')) return;
    document.documentElement.style.setProperty('--seed', c);
    try { localStorage.setItem('seed', c); } catch {}
    const m = document.querySelector('meta[name=theme-color]');
    if (m && document.body) m.content = getComputedStyle(document.body).backgroundColor;
  };
  try { setSeed(localStorage.getItem('seed')); } catch {}
})();
