// Live TV (IPTV): playlist loading + a small stream proxy.
// The playlist is a standard M3U file. The default one is downloaded on first run, cached on disk
// and refreshed every few hours; a custom playlist URL can replace it (config.iptvUrl).
// Streams go through /api/iptv/stream (localhost only) because most IPTV servers send no CORS
// headers, so the kiosk page could not play them directly.
const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns').promises;
const { Readable } = require('stream');

const countrySource = code => `https://iptv-org.github.io/iptv/countries/${code}.m3u`;
const DEFAULT_SOURCE = countrySource('id');

// iptv-org publishes one playlist per country (lower-case two-letter code; 'uk' for the United Kingdom)
const COUNTRIES = [['id', 'Indonesia'], ['my', 'Malaysia'], ['sg', 'Singapore'], ['th', 'Thailand'], ['ph', 'Philippines'], ['vn', 'Vietnam'],
  ['bn', 'Brunei'], ['kh', 'Cambodia'], ['in', 'India'], ['pk', 'Pakistan'], ['bd', 'Bangladesh'], ['lk', 'Sri Lanka'], ['jp', 'Japan'],
  ['kr', 'South Korea'], ['cn', 'China'], ['hk', 'Hong Kong'], ['tw', 'Taiwan'], ['au', 'Australia'], ['nz', 'New Zealand'],
  ['us', 'United States'], ['ca', 'Canada'], ['mx', 'Mexico'], ['br', 'Brazil'], ['ar', 'Argentina'], ['co', 'Colombia'], ['cl', 'Chile'],
  ['uk', 'United Kingdom'], ['ie', 'Ireland'], ['fr', 'France'], ['de', 'Germany'], ['it', 'Italy'], ['es', 'Spain'], ['pt', 'Portugal'],
  ['nl', 'Netherlands'], ['be', 'Belgium'], ['ch', 'Switzerland'], ['at', 'Austria'], ['se', 'Sweden'], ['no', 'Norway'], ['dk', 'Denmark'],
  ['fi', 'Finland'], ['pl', 'Poland'], ['ru', 'Russia'], ['ua', 'Ukraine'], ['tr', 'Türkiye'], ['gr', 'Greece'], ['il', 'Israel'],
  ['ir', 'Iran'], ['iq', 'Iraq'], ['sa', 'Saudi Arabia'], ['ae', 'United Arab Emirates'], ['qa', 'Qatar'], ['eg', 'Egypt'], ['ma', 'Morocco'],
  ['ng', 'Nigeria'], ['za', 'South Africa'], ['ke', 'Kenya']].map(([code, name]) => ({ code, name }));
const isCountry = c => COUNTRIES.some(x => x.code === c);
const MAX_AGE = 6 * 3600 * 1000;
const MAX_CHANNELS = 2000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

/** The programme guide address a playlist names in its first line, if any. */
const guideOf = text => ((String(text || '').split(/\r?\n/, 1)[0].match(/(?:x-tvg-url|url-tvg)="([^"]+)"/i) || [])[1] || '').split(',')[0].trim();

/** Parse M3U text into [{ id, name, group, logo, url }]. Only http(s) streams are kept. */
function parseM3U(text) {
  const out = [];
  const seen = new Set();
  let meta = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const attr = k => (line.match(new RegExp(k + '="([^"]*)"', 'i')) || [])[1] || '';
      const comma = line.lastIndexOf(',');
      const name = (comma >= 0 ? line.slice(comma + 1) : '').trim() || attr('tvg-name');
      meta = { name, group: attr('group-title'), logo: attr('tvg-logo'), tvgId: attr('tvg-id') };
    } else if (meta && /^#EXTVLCOPT:/i.test(line)) {
      // some streams only answer when the request carries their own Referer / User-Agent
      const eq = line.indexOf('='), key = line.slice(11, eq).toLowerCase(), val = line.slice(eq + 1).trim();
      if (eq > 0 && /^http-refer(r)?er$/.test(key)) meta.ref = val;
      else if (eq > 0 && key === 'http-user-agent') meta.ua = val;
    } else if (line[0] !== '#') {
      if (/^https?:\/\//i.test(line) && meta && meta.name && !seen.has(line)) {
        seen.add(line);
        out.push({ id: String(out.length), name: meta.name.slice(0, 80), group: (meta.group || 'Other').slice(0, 40),
          logo: /^https?:\/\//i.test(meta.logo) ? meta.logo : '', url: line,
          ...(/^https?:\/\//i.test(meta.ref || '') && { ref: meta.ref.slice(0, 500) }), ...(meta.tvgId && { tvgId: meta.tvgId.slice(0, 80) }), ...(meta.ua && { ua: meta.ua.slice(0, 300) }) });
        if (out.length >= MAX_CHANNELS) break;
      }
      meta = null;
    }
  }
  return out;
}

const isPrivateIp = ip => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('::ffff:');
  }
  return true;
};

const hostOk = new Map(); // hostname -> expiry; only public hosts get proxied
async function publicHost(host) {
  const hit = hostOk.get(host);
  if (hit && hit > Date.now()) return true;
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) return false;
  hostOk.set(host, Date.now() + 60000);
  return true;
}

const proxied = (u, o) => '/api/iptv/stream?u=' + encodeURIComponent(u) +
  (o && o.r ? '&r=' + encodeURIComponent(o.r) : '') + (o && o.a ? '&a=' + encodeURIComponent(o.a) : '');

/** Rewrite every URL inside an HLS playlist so segments and sub-playlists come back through the proxy. */
function rewriteHls(text, base, o) {
  const abs = u => { try { return new URL(u, base).href; } catch { return null; } };
  return text.split(/\r?\n/).map(line => {
    const t = line.trim();
    if (!t) return line;
    if (t[0] === '#') return line.replace(/URI="([^"]+)"/g, (m, u) => { const a = abs(u); return a ? `URI="${proxied(a, o)}"` : m; });
    const a = abs(t);
    return a ? proxied(a, o) : line;
  }).join('\n');
}

function createIptv({ dataDir, getSource }) {
  const fallbackFile = path.join(__dirname, '..', 'data', 'default-channels.m3u');
  const mem = new Map();       // cache key -> { source, fetchedAt, channels }
  const loading = new Map();

  const cacheFile = key => path.join(dataDir, `iptv-${key}.json`);
  const readCache = key => { try { return JSON.parse(fs.readFileSync(cacheFile(key), 'utf8')); } catch { return null; } };

  async function download(source) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(source, { signal: ctl.signal, headers: { 'user-agent': UA }, redirect: 'follow' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text(), g = guideOf(text);
      return { channels: parseM3U(text), guide: /^https?:\/\//i.test(g) ? g : '' };
    } finally { clearTimeout(timer); }
  }

  /** Channels of a country (or of the custom playlist, which replaces the country lists). */
  async function load(code, force) {
    const custom = getSource();
    const key = custom ? 'custom' : code;
    const source = custom || countrySource(code);
    let m = mem.get(key) || readCache(key);
    if (m) mem.set(key, m);
    if (m && m.source === source && Date.now() - m.fetchedAt < MAX_AGE && !force) return m;
    try {
      const { channels, guide } = await download(source);
      if (!channels.length) throw new Error('empty playlist');
      m = { source, fetchedAt: Date.now(), channels, ...(guide && { guide }) };
      mem.set(key, m);
      try { fs.writeFileSync(cacheFile(key), JSON.stringify(m)); } catch {}
      return m;
    } catch (e) {
      if (m && m.source === source) return { ...m, stale: true };   // offline: keep what we had
      let channels = [];
      if (key === 'id') { try { channels = parseM3U(fs.readFileSync(fallbackFile, 'utf8')); } catch {} }
      return { source, fetchedAt: 0, channels, error: String(e.message || e) };
    }
  }

  const channels = (force, code) => {
    const key = (getSource() ? 'custom' : code) + (force ? ':f' : '');
    if (!loading.has(key)) loading.set(key, load(code, force).finally(() => loading.delete(key)));
    return loading.get(key);
  };

  /** express handler: GET /api/iptv/stream?u=<absolute url> */
  async function stream(req, res) {
    let target;
    try { target = new URL(String(req.query.u || '')); } catch { return res.status(400).end(); }
    if (!/^https?:$/.test(target.protocol)) return res.status(400).end();
    try { if (!(await publicHost(target.hostname))) return res.status(403).end(); } catch { return res.status(502).end(); }
    const ctl = new AbortController();
    res.on('close', () => ctl.abort());
    try {
      const headers = { 'user-agent': String(req.query.a || '').slice(0, 300) || UA };
      const ref = String(req.query.r || '');
      if (/^https?:\/\//i.test(ref)) { headers.referer = ref; try { headers.origin = new URL(ref).origin; } catch {} }
      if (req.headers.range) headers.range = req.headers.range;
      const timer = setTimeout(() => ctl.abort(), 20000); // time to first byte only
      const r = await fetch(target.href, { signal: ctl.signal, headers, redirect: 'follow' });
      clearTimeout(timer);
      if (!r.ok && r.status !== 206) return res.set('X-Reason', 'HTTP ' + r.status).status(r.status === 404 ? 404 : 502).end();
      const type = r.headers.get('content-type') || '';
      if (/mpegurl/i.test(type) || /\.m3u8?(\?|$)/i.test(target.pathname + target.search)) {
        const body = await r.text();
        if (body.trimStart().startsWith('#EXTM3U')) {
          return res.set('Content-Type', 'application/vnd.apple.mpegurl').send(rewriteHls(body, r.url || target.href, { r: ref, a: String(req.query.a || '') }));
        }
        return res.set('X-Reason', 'not an HLS playlist').status(502).end();
      }
      res.status(r.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = r.headers.get(h); if (v) res.set(h, v);
      }
      if (!r.body) return res.end();
      Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
    } catch (e) { if (!res.headersSent) res.set('X-Reason', e && e.name === 'AbortError' ? 'timed out' : 'cannot connect').status(502).end(); else res.destroy(); }
  }

  return { channels, stream, parseM3U, DEFAULT_SOURCE };
}

module.exports = { publicHost, guideOf, createIptv, parseM3U, rewriteHls, DEFAULT_SOURCE, COUNTRIES, isCountry, isPrivateIp, UA };
