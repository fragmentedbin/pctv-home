// Tests every channel of a playlist the way the app plays it: playlist -> sub-playlist -> first video segment.
//   node scripts/check-iptv.js                 (the default playlist)
//   node scripts/check-iptv.js <url|file.m3u>  (another playlist)
// Writes iptv-report.json (why each channel failed) and iptv-working.m3u (only the channels that answered).
const fs = require('fs');
const { parseM3U, DEFAULT_SOURCE, UA } = require('../src/server/lib/iptv');

const src = process.argv[2] || DEFAULT_SOURCE;
const TIMEOUT = 9000, PARALLEL = 12;

const get = async (url, c, extra = {}) => {
  const headers = { 'user-agent': c.ua || UA, ...extra };
  if (c.ref) { headers.referer = c.ref; try { headers.origin = new URL(c.ref).origin; } catch {} }
  return fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT) });
};
const firstUri = (text, base) => {
  const l = text.split(/\r?\n/).map(x => x.trim()).find(x => x && x[0] !== '#');
  return l ? new URL(l, base).href : null;
};

async function check(c) {
  try {
    let r = await get(c.url, c);
    if (!r.ok) return { ok: false, why: 'HTTP ' + r.status };
    let text = await r.text(), base = r.url || c.url;
    if (!text.trimStart().startsWith('#EXTM3U')) return { ok: false, why: /^\s*<\?xml|<MPD/i.test(text) ? 'DASH (.mpd), not HLS' : /<html/i.test(text) ? 'web page, not a stream' : 'not an HLS playlist' };
    if (/#EXT-X-STREAM-INF/.test(text)) {                       // master playlist -> first quality
      const sub = firstUri(text.split('#EXT-X-STREAM-INF').slice(1).join('#EXT-X-STREAM-INF').replace(/^[^\n]*\n/, ''), base);
      if (!sub) return { ok: false, why: 'empty master playlist' };
      r = await get(sub, c);
      if (!r.ok) return { ok: false, why: 'quality list HTTP ' + r.status };
      text = await r.text(); base = r.url || sub;
    }
    if (/#EXT-X-KEY:.*METHOD=SAMPLE-AES|KEYFORMAT="(com\.widevine|urn:uuid|com\.apple\.streamingkeydelivery)/i.test(text)) return { ok: false, why: 'DRM protected' };
    const seg = firstUri(text, base);
    if (!seg) return { ok: false, why: 'no video segments' };
    const s = await get(seg, c, { range: 'bytes=0-2047' });
    if (!s.ok && s.status !== 206) return { ok: false, why: 'segment HTTP ' + s.status };
    const buf = Buffer.from(await s.arrayBuffer());
    return buf.length ? { ok: true } : { ok: false, why: 'empty segment' };
  } catch (e) {
    return { ok: false, why: e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : 'cannot connect (' + (e.cause?.code || e.message) + ')' };
  }
}

(async () => {
  const text = /^https?:\/\//i.test(src) ? await (await fetch(src, { headers: { 'user-agent': UA } })).text() : fs.readFileSync(src, 'utf8');
  const channels = parseM3U(text);
  console.log(`${channels.length} channels from ${src}\nchecking…`);
  const results = new Array(channels.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < channels.length) {
      const i = next++;
      results[i] = { ...channels[i], ...(await check(channels[i])) };
      if (++done % 20 === 0) process.stdout.write(`  ${done}/${channels.length}\r`);
    }
  }));
  const ok = results.filter(r => r.ok);
  const why = {};
  for (const r of results.filter(r => !r.ok)) why[r.why] = (why[r.why] || 0) + 1;
  console.log(`\nworking: ${ok.length} / ${channels.length}`);
  for (const [k, n] of Object.entries(why).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
  fs.writeFileSync('iptv-report.json', JSON.stringify(results.map(({ name, group, url, ok, why }) => ({ name, group, url, ok, why })), null, 2));
  fs.writeFileSync('iptv-working.m3u', '#EXTM3U\n' + ok.map(c => `#EXTINF:-1 tvg-logo="${c.logo}" group-title="${c.group}",${c.name}\n` +
    (c.ref ? `#EXTVLCOPT:http-referrer=${c.ref}\n` : '') + (c.ua ? `#EXTVLCOPT:http-user-agent=${c.ua}\n` : '') + c.url).join('\n') + '\n');
  console.log('wrote iptv-report.json and iptv-working.m3u');
})();
