// Netflix's half of the rows on Home: while its browse page is open on the TV, note the titles it shows.
// "Continue watching" first, then the first rows. Runs inside the page and only looks: it asks Netflix for nothing.
const MAX = 20;

/** Titles on a Netflix browse page. Self-contained: its source is injected into the page. */
function pickTitles(doc, max) {
  const cont = [], rest = [], seen = new Set();
  // data-uia names are Netflix's own test labels: the same in every language, unlike the class names
  for (const a of doc.querySelectorAll('a[data-uia$="-card"][href*="jbv="]')) {
    const id = (/[?&]jbv=(\d+)/.exec(a.getAttribute('href')) || [])[1], title = a.getAttribute('aria-label');
    const img = a.querySelector('img'), pic = img && (img.currentSrc || img.src);
    if (!id || !title || !pic || !/^https:/.test(pic)) continue;
    const v = { id, title, pic };
    if (a.getAttribute('data-uia') === 'progress-card') {
      v.cont = true;
      const bar = a.parentElement && a.parentElement.querySelector('[role=presentation]');
      const w = bar && bar.getBoundingClientRect().width, full = bar && bar.parentElement.getBoundingClientRect().width;
      if (w > 0 && full > 0 && w <= full) v.pct = Math.round(100 * w / full);
      cont.push(v);
    } else rest.push(v);
  }
  return [...cont, ...rest].filter(v => !seen.has(v.id) && seen.add(v.id)).slice(0, max);
}

/** Page script: reports when the list changes. Rows load bit by bit, so it keeps looking while the page is open. */
const script = () => String.raw`(() => {
  if (!/(^|\.)netflix\.com$/.test(location.hostname) || window.top !== window || window.__pctvNf) return;
  window.__pctvNf = true;
  const pickTitles = ${pickTitles};
  let last = '';
  setInterval(() => {
    if (document.hidden || !/^(\/[a-z]{2}(-[a-z]{2})?)?\/browse\/?$/.test(location.pathname)) return;
    try {
      const now = JSON.stringify(pickTitles(document, ${MAX}));
      if (now === last || now === '[]') return;
      last = now; window.__tvFeed(now);
    } catch (e) {}
  }, 2500);
})();`;

module.exports = { pickTitles, script };
