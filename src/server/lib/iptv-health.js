// Which Live TV channels actually work. Free playlists contain many dead streams, so every channel is tried
// the way the player would (playlist -> sub-playlist -> first bytes of video), in the background and at most
// twice a day. What the player itself experiences counts too.
const fs = require('fs');
const path = require('path');

const RECHECK = 12 * 3600 * 1000, FORGET = 48 * 3600 * 1000;
const DIRECT = /\.(mp4|webm|mp3|aac|m4a|ogg)(\?|$)/i;

const firstUri = (text, base) => {
  const l = text.split(/\r?\n/).map(x => x.trim()).find(x => x && x[0] !== '#');
  return l ? new URL(l, base).href : null;
};

/** Try one channel; { ok, why }. */
async function checkChannel(c, { ua, timeout = 9000, allowed } = {}) {
  const get = async (url, extra = {}) => {
    if (allowed && !(await allowed(new URL(url).hostname))) throw new Error('address not allowed');
    const headers = { 'user-agent': c.ua || ua, ...extra };
    if (c.ref) { headers.referer = c.ref; try { headers.origin = new URL(c.ref).origin; } catch {} }
    return fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  };
  const drop = r => r.body?.cancel().catch(() => {});
  try {
    let r = await get(c.url, DIRECT.test(c.url) ? { range: 'bytes=0-1023' } : {});
    if (!r.ok) { drop(r); return { ok: false, why: 'HTTP ' + r.status }; }
    if (DIRECT.test(c.url)) { drop(r); return { ok: true }; }
    let text = await r.text(), base = r.url || c.url;
    if (!text.trimStart().startsWith('#EXTM3U')) return { ok: false, why: /^\s*<\?xml|<MPD/i.test(text) ? 'DASH (.mpd), not HLS' : /<html/i.test(text) ? 'web page, not a stream' : 'not an HLS playlist' };
    if (/#EXT-X-STREAM-INF/.test(text)) {                       // master playlist -> first quality
      const sub = firstUri(text.split('#EXT-X-STREAM-INF').slice(1).join('#EXT-X-STREAM-INF').replace(/^[^\n]*\n/, ''), base);
      if (!sub) return { ok: false, why: 'empty master playlist' };
      r = await get(sub);
      if (!r.ok) { drop(r); return { ok: false, why: 'sub-playlist HTTP ' + r.status }; }
      text = await r.text(); base = r.url || sub;
    }
    if (/#EXT-X-KEY:.*METHOD=SAMPLE-AES|KEYFORMAT="(com\.widevine|urn:uuid|com\.apple\.streamingkeydelivery)/i.test(text)) return { ok: false, why: 'DRM protected' };
    const seg = firstUri(text, base);
    if (!seg) return { ok: false, why: 'no video segments' };
    r = await get(seg, { range: 'bytes=0-1023' });
    drop(r);
    return r.ok ? { ok: true } : { ok: false, why: 'segment HTTP ' + r.status };
  } catch (e) { return { ok: false, why: e.name === 'TimeoutError' ? 'timed out' : (e.cause && e.cause.code) || e.message }; }
}

function createHealth({ dataDir, ua, allowed, onUpdate, check = checkChannel, parallel = 6 }) {
  const file = path.join(dataDir, 'iptv-health.json');
  let db = { runs: {}, ch: {} };        // ch: url -> { ok, at, fails }
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (d.runs && d.ch) db = d; } catch {}
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(db)); } catch {} };
  let running = null, stopped = false;

  const isDead = url => { const h = db.ch[url]; return !!h && !h.ok && Date.now() - h.at < FORGET; };

  /** Test a whole playlist in the background when the last test is old. */
  function refresh(key, channels) {
    if (running || stopped || !channels.length || Date.now() - (db.runs[key] || 0) < RECHECK) return running;
    running = (async () => {
      const results = new Map(), queue = [...channels];
      await Promise.all(Array.from({ length: parallel }, async () => {
        while (queue.length && !stopped) { const c = queue.shift(); results.set(c.url, await check(c, { ua, allowed })); }
      }));
      if (stopped) return;
      db.runs[key] = Date.now();
      const ok = [...results.values()].filter(r => r.ok).length;
      if (ok) {                          // nothing answered: the internet is down, not every channel
        for (const [u, r] of results) db.ch[u] = { ok: r.ok, at: Date.now(), fails: r.ok ? 0 : 2 };
        for (const u of Object.keys(db.ch)) if (Date.now() - db.ch[u].at > FORGET) delete db.ch[u];
      } else db.runs[key] = Date.now() - RECHECK + 15 * 60 * 1000;
      save(); onUpdate?.(key);
    })().catch(e => console.warn('[iptv] channel check failed:', e.message)).finally(() => { running = null; });
    return running;
  }

  /** The player reports: one failure can be a hiccup, the second in a row hides the channel. */
  function report(url, ok) {
    const h = db.ch[url] || { ok: true, fails: 0 };
    const fails = ok ? 0 : h.fails + 1;
    const next = { ok: ok || fails < 2, at: Date.now(), fails };
    const changed = next.ok !== h.ok;
    db.ch[url] = next; save();
    return changed;
  }
  return { isDead, refresh, report, checking: () => !!running, stop: () => { stopped = true; } };
}

module.exports = { createHealth, checkChannel };
