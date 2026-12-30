// Programme guide for Live TV. Guides are XMLTV files (often tens of MB unpacked), so they are read as a
// stream and only the programmes of channels in the playlist, for the next day and a half, are kept.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');

const MAX_AGE = 12 * 3600 * 1000, RETRY_AFTER = 30 * 60 * 1000;
const PAST = 2 * 3600 * 1000, AHEAD = 36 * 3600 * 1000;
const MAX_BYTES = 400 * 1024 * 1024;   // unpacked; a guard against broken or hostile files

// epgshare01.online publishes one guide per country; the number is part of the file name
const GUIDES = Object.fromEntries(('ae1 ar1 at1 au1 be2 br1 ca2 ch1 cl1 co1 de1 dk1 es1 fi1 fr1 gr1 hk1 id1 ie1 il1 in1 it1 jp1 ke1 kr1 mx1 my1 ' +
  'ng1 nl1 no1 nz1 ph2 pl1 pt1 sa2 se1 sg1 th1 tr1 ua1 uk1 us2 vn1 za1').split(' ').map(x => [x.slice(0, 2), x.toUpperCase()]));
const countryGuide = code => GUIDES[code] ? `https://epgshare01.online/epgshare01/epg_ripper_${GUIDES[code]}.xml.gz` : '';

const unxml = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(+n); } catch { return ''; } })
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const attr = (tag, k) => (tag.match(new RegExp(`\\s${k}=["']([^"']*)["']`)) || [])[1] || '';

/** "20261230080002 +0700" -> epoch ms (UTC when there is no offset). */
function xmltvTime(s) {
  const m = String(s).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?:?(\d\d)?/);
  if (!m) return NaN;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  return m[7] ? t - (m[7] === '-' ? -1 : 1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) * 60000 : t;
}

/** Channel names differ between playlists and guides ("TVOne (1080p) [Not 24/7]" / "TV One HD"). */
const nameKey = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\b(f?u?hd|sd|4k)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
const idKey = s => String(s || '').toLowerCase().replace(/@.*$/, '');

/** Read XMLTV text chunks; returns { [channel url]: [{ s, e, t }] } sorted by start. */
async function readGuide(chunks, channels, now = Date.now()) {
  const byId = new Map(), byName = new Map();
  const add = (map, k, url) => { if (k) map.set(k, [...(map.get(k) || []), url]); };
  for (const c of channels) { add(byId, idKey(c.tvgId), c.url); add(byName, nameKey(c.name), c.url); }
  const wanted = new Map();             // guide channel id -> playlist urls
  const names = new Map(channels.map(c => [c.url, nameKey(c.name)]));
  const stations = new Map();           // guide channel id -> its own names (a title that only repeats them says nothing)
  const taken = new Map();              // playlist url -> guide channel id (the first match wins)
  const out = {};
  const channel = (tag, body) => {
    const id = attr(tag, 'id'); if (!id) return;
    const labels = [...body.matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)].map(m => nameKey(unxml(m[1])));
    const urls = [...(byId.get(idKey(id)) || []), ...labels.flatMap(n => byName.get(n) || [])]
      .filter(u => !taken.has(u) || taken.get(u) === id);
    if (!urls.length) return;
    urls.forEach(u => taken.set(u, id));
    stations.set(id, new Set(labels));
    wanted.set(id, [...new Set([...(wanted.get(id) || []), ...urls])]);
  };
  const programme = (tag, body) => {
    const id = attr(tag, 'channel'), urls = wanted.get(id); if (!urls) return;
    const s = xmltvTime(attr(tag, 'start')), e = xmltvTime(attr(tag, 'stop'));
    if (!(e > now - PAST) || !(s < now + AHEAD) || !(e > s)) return;
    const t = unxml((body.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '').slice(0, 120);
    if (!t || /schedule is not available|^no (information|program)/i.test(t)) return;
    for (const u of urls) if (nameKey(t) !== names.get(u) && !stations.get(id).has(nameKey(t))) (out[u] = out[u] || []).push({ s, e, t });
  };
  const RE = /<(channel|programme)(\s[^>]*)>([\s\S]*?)<\/\1>/g;
  let buf = '', bytes = 0;
  for await (const chunk of chunks) {
    bytes += chunk.length; if (bytes > MAX_BYTES) throw new Error('guide is too large');
    buf += chunk;
    let last = 0, m; RE.lastIndex = 0;
    while ((m = RE.exec(buf))) { (m[1] === 'channel' ? channel : programme)(m[2], m[3]); last = RE.lastIndex; }
    buf = buf.slice(last);
    if (buf.length > 4 * 1024 * 1024) throw new Error('not an XMLTV guide');
  }
  for (const u of Object.keys(out)) {
    out[u].sort((a, b) => a.s - b.s);
    out[u] = out[u].filter((p, i, a) => !i || p.s >= a[i - 1].e - 60000);  // overlapping duplicates
  }
  return out;
}

async function* unpack(body) {
  let src = Readable.fromWeb(body), first = null;
  // some servers unpack .gz on the way, so look at the bytes instead of the name
  const it = src[Symbol.asyncIterator]();
  first = (await it.next()).value; if (!first) return;
  const joined = Readable.from((async function* () { yield first; for (;;) { const n = await it.next(); if (n.done) return; yield n.value; } })());
  const text = first[0] === 0x1f && first[1] === 0x8b ? joined.pipe(zlib.createGunzip()) : joined;
  joined.on('error', e => text.destroy(e));
  const dec = new TextDecoder();
  for await (const c of text) yield dec.decode(c, { stream: true });
}

function createEpg({ dataDir, allowed, onUpdate, ua }) {
  const mem = new Map(), loading = new Map();
  const file = key => path.join(dataDir, `epg-${key}.json`);
  const load = key => { if (!mem.has(key)) { try { mem.set(key, JSON.parse(fs.readFileSync(file(key), 'utf8'))); } catch {} } return mem.get(key); };

  async function refresh(key, source, channels) {
    let guide = {}, error;
    try {
      if (!(await allowed(new URL(source).hostname))) throw new Error('address not allowed');
      const r = await fetch(source, { headers: { 'user-agent': ua }, signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      guide = await readGuide(unpack(r.body), channels);
    } catch (e) { error = String(e.message || e); }
    const old = load(key);
    if (error && old && old.source === source) guide = old.guide;   // keep the last good guide
    const entry = { source, at: error ? Date.now() - MAX_AGE + RETRY_AFTER : Date.now(), guide, ...(error && { error }) };
    mem.set(key, entry);
    try { fs.writeFileSync(file(key), JSON.stringify(entry)); } catch {}
    onUpdate?.(key);
  }

  /** The guide we have now (never waits); a missing or old one is fetched in the background. */
  function get(key, source, channels) {
    const m = load(key), same = m && m.source === source;
    if (source && channels.length && !loading.has(key) && !(same && Date.now() - m.at < MAX_AGE)) {
      loading.set(key, refresh(key, source, channels).finally(() => loading.delete(key)));
    }
    const now = Date.now(), out = {};
    if (same) for (const [u, list] of Object.entries(m.guide)) {
      const next = list.filter(p => p.e > now).slice(0, 12);
      if (next.length) out[u] = next;
    }
    return { guide: out, loading: loading.has(key) };
  }
  return { get };
}

module.exports = { createEpg, readGuide, unpack, xmltvTime, nameKey, countryGuide };
