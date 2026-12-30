// PCTV Home server: TV home screen + phone remote over HTTP/WebSocket.
// Hosted by the desktop app (src/main) or run headless for development (src/server/cli.js).
const { resolveAddress } = require('./lib/address');
const { createSupporter } = require('./lib/supporter');
const express = require('express');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const input = require('./lib/input');
const browser = require('./lib/browser');
const { noDpad } = require('./lib/dpad-sites');
const { createSession } = require('./lib/session');
const { createLock, lockKey } = require('./lib/lock');
const { createFeed } = require('./lib/feed');
const { createMdns } = require('./lib/mdns');
const { createIptv, COUNTRIES, isCountry, publicHost, UA: IPTV_UA } = require('./lib/iptv');
const { createEpg, countryGuide } = require('./lib/epg');
const { createHealth } = require('./lib/iptv-health');
const createIcons = require('./lib/icons');
const stats = require('./lib/stats');
const power = require('./lib/power');
const pkg = require('../../package.json');

const PUB = path.join(__dirname, '..', 'public');

const DEFAULT_TILES = [
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/tv?env_enableMediaStreams=true', color: '#1c1c1f', accent: '#ff0033', tv: true, builtin: true },
  { id: 'netflix', name: 'Netflix', url: 'https://www.netflix.com/browse', color: '#0b0b0b', accent: '#e50914', builtin: true },
  { id: 'disney', name: 'Disney+', url: 'https://www.disneyplus.com/', color: '#0a1446', accent: '#1f80e0', builtin: true },
  { id: 'iptv', name: 'Live TV', url: '/iptv', color: '#06222a', accent: '#14b8a6', icon: '/brand/livetv.svg', builtin: true },
  { id: 'vidio', name: 'Vidio', url: 'https://www.vidio.com/', color: '#1d0a0d', accent: '#ee2b3b', builtin: true },
];

/**
 * @param {object} opts
 * @param {string} opts.dataDir      where config, tiles, icons and the kiosk profile live
 * @param {number} [opts.port=3000]
 * @param {string} [opts.host='0.0.0.0']
 * @param {boolean} [opts.kiosk]     open the kiosk browser on start
 * @param {string} [opts.browserPath] force a browser executable
 * @param {() => void} [opts.onRestart] how to restart the whole app
 * @param {string} [opts.watchDir]   dev only: restart/reload on code changes
 * @param {object} [opts.app]        desktop-app hooks for the control panel
 */
// "1", "true", "yes"; trimmed, because cmd's `set X=1 && …` stores "1 " with a space
const envFlag = name => /^(1|true|yes|on)$/i.test(String(process.env[name] || '').trim());

function createServer(opts) {
  const PORT = Number(opts.port || 3000);
  const HOST = opts.host || '0.0.0.0';
  const DATA = opts.dataDir;
  const BOOT_ID = crypto.randomBytes(4).toString('hex'); // pages reload when this changes
  const events = new EventEmitter();
  fs.mkdirSync(DATA, { recursive: true });
  const icons = createIcons(path.join(DATA, 'icons'));
  // "pay what you want": signed unlock codes, verified only here in the main process
  const supporter = opts.supporter === false ? null : createSupporter({ dataDir: DATA });

  // ---------- persistent config + tiles ----------
  const readJSON = (f, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return fallback; } };
  const writeJSON = (f, v) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(v, null, 2));

  const config = readJSON('config.json', {});
  if (!config.token) { config.token = crypto.randomBytes(9).toString('base64url'); writeJSON('config.json', config); }

  // built-in apps that live on this server get the real port in their address
  const local = u => (u && u[0] === '/') ? `http://localhost:${PORT}${u}` : u;
  const defaults = () => structuredClone(DEFAULT_TILES).map(t => ({ ...t, url: local(t.url), ...(t.icon && { icon: local(t.icon) }) }));

  // ---------- profiles ----------
  // Everyone watching can have their own apps, logins, Live TV favourites and history. The first profile
  // ("main") uses the files that were always there; the others live in profiles/<id>/.
  const PROFILE_COLORS = ['#14b8a6', '#6d5dfc', '#f59e0b', '#ec4899', '#3b82f6', '#22c55e', '#ef4444', '#a78bfa'];
  const PROFILES_MAX = 8;
  if (!Array.isArray(config.profiles) || !config.profiles.length) config.profiles = [{ id: 'main', name: 'Home', color: PROFILE_COLORS[0] }];
  if (!config.profiles.some(p => p.id === config.profile)) config.profile = 'main';
  const profileFile = (id, f) => id === 'main' ? f : path.join('profiles', id, f);
  const browserDir = id => path.join(DATA, profileFile(id, 'browser-profile'));
  let tiles, prefs, session, feeds;   // of the active profile; prefs = Live TV country, last channel, favourites, history, locks
  const savePrefs = () => prefs === config ? writeJSON('config.json', config) : writeJSON(profileFile(config.profile, 'prefs.json'), prefs);
  const saveTiles = () => writeJSON(profileFile(config.profile, 'tiles.json'), tiles);
  // built-in apps added in a newer version show up once for existing users (and stay gone if removed)
  const NEWEST = ['iptv']; // apps added in this version; older ones the user may have removed on purpose
  // "for you" rows on Home: the setting that turns each off, and the page a video opens on
  const FEEDS = {
    youtube: { pref: 'ytRow', tv: true, page: (tile, v) => tile.url + '#/watch?v=' + v.id },
    netflix: { pref: 'nfRow', tv: false, page: (tile, v) => `https://www.netflix.com/${v.cont ? 'watch' : 'title'}/${v.id}` },
  };
  function loadProfile() {
    const id = config.profile;
    fs.mkdirSync(path.join(DATA, profileFile(id, '.')), { recursive: true });
    prefs = id === 'main' ? config : readJSON(profileFile(id, 'prefs.json'), {});
    session = createSession(path.join(DATA, profileFile(id, '.')));
    feeds = Object.fromEntries(Object.keys(FEEDS).map(s => [s, createFeed(path.join(DATA, profileFile(id, s + '.json')), s)]));
    const saved = readJSON(profileFile(id, 'tiles.json'), null);
    tiles = (saved || defaults()).map(t => t.builtin ? { ...t, ...(defaults().find(d => d.id === t.id) || {}) } : t);
    const seen = new Set(prefs.knownBuiltins || DEFAULT_TILES.map(d => d.id).filter(x => !NEWEST.includes(x)));
    const fresh = defaults().filter(d => !seen.has(d.id) && !tiles.some(t => t.id === d.id));
    if (fresh.length) {
      const at = tiles.findIndex(t => t.id === 'netflix');
      tiles.splice(at >= 0 ? at + 1 : tiles.length, 0, ...fresh);
      saveTiles(); // saved now: the app restarts on code changes in dev, and "seen" must never get ahead of the file
    }
    prefs.knownBuiltins = DEFAULT_TILES.map(d => d.id);
    savePrefs();
  }
  loadProfile();
  // pop-ups and forced redirects are stopped unless this profile turned that off
  const guardIsOn = () => prefs.guard !== false;
  const applyGuard = () => browser.setGuard({ on: guardIsOn(), sites: () => tiles.map(t => t.url) });
  applyGuard();
  config.host ||= `pctv-${100 + Math.floor(Math.random() * 900)}.local`; // this PC's name on the home network
  writeJSON('config.json', config);

  // ---------- parental lock ----------
  const lock = createLock({ load: () => config.pin, save: v => { if (v) config.pin = v; else delete config.pin; writeJSON('config.json', config); } });
  const keyOf = url => lockKey(url);
  const lockedKey = url => { const k = keyOf(url); return k && lock.enabled() && (prefs.locks || []).includes(k) ? k : ''; };
  const refusePin = (res, r) => res.status(r === 'wait' ? 429 : 423).json({ ok: false, pin: true, wrong: r === 'wrong-pin',
    error: r === 'wait' ? 'Too many tries. Wait a minute' : r === 'wrong-pin' ? 'Wrong PIN' : 'Enter the PIN' });
  /** True when the request may go on; otherwise the answer (423 "enter the PIN") has been sent. */
  function pinOk(req, res) {
    const pin = req.body?.pin, r = lock.check(pin);
    if (r === 'ok') return true;
    refusePin(res, r === 'wrong' && pin ? 'wrong-pin' : r); return false;
  }
  function mayOpen(url, req, res) {
    const k = lockedKey(url);
    if (!k || lock.isOpen(k)) return true;
    if (!pinOk(req, res)) return false;
    lock.unlock(k); return true;
  }

  // ---------- network helpers ----------
  function lanIp() {
    if (process.env.PUBLIC_HOST) return process.env.PUBLIC_HOST;
    const skip = /(vEthernet|VirtualBox|VMware|WSL|Hyper-V|docker|br-|veth|Loopback|tailscale|ZeroTier|utun|awdl|llw|bridge)/i;
    const cands = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family !== 'IPv4' || a.internal || skip.test(name)) continue;
        const score = /^192\.168\./.test(a.address) ? 3 : /^10\./.test(a.address) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 1 : 0;
        cands.push({ ip: a.address, score, wifi: /wi-?fi|wlan|wireless|^en0$/i.test(name) });
      }
    }
    cands.sort((a, b) => (b.wifi - a.wifi) || (b.score - a.score));
    return cands[0]?.ip || '127.0.0.1';
  }
  const remoteUrl = () => `http://${lanIp()}:${PORT}/remote?k=${config.token}`;
  // the phone's saved link keeps working when the router gives this PC another address
  const mdns = opts.announce ? createMdns({ name: config.host }) : null;
  const hosts = () => mdns ? [`${config.host}:${PORT}`, `${lanIp()}:${PORT}`] : [];
  let knownIp = '';
  function watchAddress() {
    const ip = lanIp();
    mdns?.setIp(ip);
    if (knownIp && ip !== knownIp) { console.log('[net] new address', ip); broadcast({ t: 'address' }); }
    knownIp = ip;
  }
  const addressTimer = setInterval(watchAddress, 15000);
  const isLocal = addr => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr);
  const authed = req => isLocal(req.socket.remoteAddress) ||
    req.query.k === config.token || req.get('x-remote-key') === config.token;

  // ---------- http ----------
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use((req, res, next) => { if (!req.path.startsWith('/api/icon/') && !req.path.startsWith('/brand/')) res.set('Cache-Control', 'no-store'); next(); });

  const localOnly = (req, res, next) => isLocal(req.socket.remoteAddress) ? next() : res.status(403).end();
  const auth = (req, res, next) => authed(req) ? next() : res.status(401).json({ error: 'bad key' });

  app.get('/', (req, res) => res.sendFile(path.join(PUB, 'launcher', 'index.html')));
  app.get('/remote', (req, res) => res.sendFile(path.join(PUB, 'remote', 'index.html')));
  app.get('/panel', localOnly, (req, res) => res.sendFile(path.join(PUB, 'panel', 'index.html')));
  // ---------- Live TV ----------
  const iptv = createIptv({ dataDir: DATA, getSource: () => config.iptvUrl || '' });
  const iptvChanged = () => broadcast({ t: 'iptv' });      // open Live TV screens and phones reload their state
  const epg = createEpg({ dataDir: DATA, allowed: publicHost, ua: IPTV_UA, onUpdate: iptvChanged });
  const health = createHealth({ dataDir: DATA, allowed: publicHost, ua: IPTV_UA, onUpdate: iptvChanged });
  const FAVS_MAX = 200, RECENTS_MAX = 20;
  app.get('/iptv', localOnly, (req, res) => res.sendFile(path.join(PUB, 'iptv', 'index.html')));
  app.use('/iptv', localOnly, express.static(path.join(PUB, 'iptv')));
  const countryOf = q => { const c = String(q || prefs.iptvCountry || 'id').toLowerCase(); return isCountry(c) ? c : 'id'; };
  const listKey = code => config.iptvUrl ? 'custom' : code;
  const favs = () => prefs.iptvFavs || [], recents = () => prefs.iptvRecents || [];
  const iptvState = channels => ({ favs: favs(), recents: recents(), checking: health.checking(),
    dead: [...new Set([...channels, ...favs(), ...recents()].map(c => c.url))].filter(health.isDead) });
  /** A channel by its address: from a playlist, or one already saved (favourites can be from any country). */
  async function findChannel(url, code) {
    const saved = [...favs(), ...recents()].find(c => c.url === url);
    if (saved) return saved;
    const c = (await iptv.channels(false, code)).channels.find(x => x.url === url);
    if (!c) return null;
    const { id, ...rest } = c;
    return { ...rest, ...(!config.iptvUrl && { country: code }) };
  }
  app.get('/api/iptv/countries', auth, (req, res) => res.json(COUNTRIES));
  app.get('/api/iptv/channels', auth, async (req, res) => {
    const code = countryOf(req.query.country);
    const r = await iptv.channels(req.query.refresh === '1', code);
    if (!r.error && !opts.noChannelCheck) health.refresh(listKey(code), r.channels);
    res.json({ ...r, ...iptvState(r.channels), last: prefs.iptvLast || '', country: code,
      countryName: COUNTRIES.find(c => c.code === code).name, custom: !!config.iptvUrl });
  });
  app.get('/api/iptv/state', auth, async (req, res) => res.json(iptvState((await iptv.channels(false, countryOf(req.query.country))).channels)));
  app.get('/api/iptv/guide', auth, async (req, res) => {
    const code = countryOf(req.query.country);
    const r = await iptv.channels(false, code);
    res.json(epg.get(listKey(code), config.iptvUrl ? r.guide || '' : countryGuide(code), r.channels));
  });
  app.post('/api/iptv/country', localOnly, (req, res) => {
    const c = String(req.body?.code || '').toLowerCase();
    if (!isCountry(c)) return res.status(400).json({ error: 'unknown country' });
    prefs.iptvCountry = c; savePrefs();
    res.json({ ok: true });
  });
  app.post('/api/iptv/fav', auth, async (req, res) => {
    const url = String(req.body?.url || ''), on = !!req.body?.on;
    const rest = favs().filter(c => c.url !== url);
    if (on) {
      const c = await findChannel(url, countryOf(req.body?.country));
      if (!c) return res.status(404).json({ error: 'unknown channel' });
      if (rest.length >= FAVS_MAX) return res.status(400).json({ error: 'Too many favourites' });
      rest.push(c);
    }
    prefs.iptvFavs = rest; savePrefs(); iptvChanged();
    res.json({ ok: true, favs: rest });
  });
  // the channel being watched (and its country), so Live TV reopens on it next time
  app.post('/api/iptv/last', localOnly, async (req, res) => {
    const u = String(req.body?.url || '');
    if (!/^https?:\/\/\S{1,2000}$/i.test(u)) return res.status(400).json({ error: 'bad url' });
    const c = String(req.body?.country || '').toLowerCase();
    prefs.iptvLast = u; if (isCountry(c)) prefs.iptvCountry = c;
    savePrefs();
    const known = await findChannel(u, countryOf(c));
    if (known && !browser.isIncognito()) { prefs.iptvRecents = [known, ...recents().filter(x => x.url !== u)].slice(0, RECENTS_MAX); savePrefs(); }
    iptvChanged();
    res.json({ ok: true });
  });
  // the player reports whether a channel started, so dead ones move out of the way
  app.post('/api/iptv/result', localOnly, async (req, res) => {
    const u = String(req.body?.url || '');
    if (!(await findChannel(u, countryOf(req.body?.country)))) return res.status(404).json({ error: 'unknown channel' });
    if (health.report(u, !!req.body?.ok)) iptvChanged();
    res.json({ ok: true });
  });
  // the phone picked a channel: tell the open Live TV screen, or open Live TV on it
  app.post('/api/iptv/play', auth, async (req, res) => {
    const code = countryOf(req.body?.country), c = await findChannel(String(req.body?.url || ''), code);
    if (!c) return res.status(404).json({ error: 'unknown channel' });
    if (!mayOpen(local('/iptv'), req, res)) return;
    if (displayIsOff) wakeDisplay();
    let at = ''; try { at = new URL(await browser.currentUrl()).pathname; } catch {}
    if (at === '/iptv') broadcast({ t: 'iptv-tune', channel: c });
    else {
      prefs.iptvLast = c.url; if (c.country) prefs.iptvCountry = c.country;
      savePrefs();
      try { await browser.open(local('/iptv')); } catch { return res.status(503).json({ error: 'TV Home is not open' }); }
    }
    res.json({ ok: true, name: c.name });
  });
  app.get('/api/iptv/stream', localOnly, iptv.stream);
  // a custom playlist (M3U address); an empty value goes back to the built-in default
  app.post('/api/iptv/source', auth, async (req, res) => {
    const u = String(req.body?.url || '').trim();
    if (u && !/^https?:\/\/\S+$/i.test(u)) return res.status(400).json({ error: 'Type a full http(s) address to an .m3u file' });
    if (u) config.iptvUrl = u; else delete config.iptvUrl;
    writeJSON('config.json', config);
    const r = await iptv.channels(true, countryOf());
    res.json({ ok: true, count: r.channels.length, error: r.error });
  });
  for (const f of ['you.css', 'you.js', 'pattern.js']) app.get('/' + f, (req, res) => res.sendFile(path.join(PUB, f)));
  app.use('/launcher', express.static(path.join(PUB, 'launcher')));
  app.use('/remote', express.static(path.join(PUB, 'remote')));
  app.use('/panel', localOnly, express.static(path.join(PUB, 'panel')));
  app.use('/brand', express.static(path.join(PUB, 'brand'), { maxAge: '7d' }));
  app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').sendFile(path.join(PUB, 'remote', 'manifest.webmanifest')));
  app.get('/health', (req, res) => res.json({ ok: true, devtools: browser.connected(), version: pkg.version }));

  app.get('/api/info', localOnly, (req, res) => res.json({
    name: pkg.productName, version: pkg.version, remoteUrl: remoteUrl(), ip: lanIp(), port: PORT,
    platform: process.platform, browser: browser.findBrowser(), devtools: browser.connected(),
    input: input.status(), remotes: remoteCount(), incognito: browser.isIncognito(),
  }));
  app.get('/api/supporter', localOnly, (req, res) => res.json(supporter ? supporter.status() : { enabled: false }));
  app.get('/api/qr.svg', localOnly, async (req, res) => {
    const svg = await QRCode.toString(remoteUrl(), { type: 'svg', margin: req.query.wide ? 3 : 1, color: { dark: '#000000', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  });

  // desktop-app settings for the control panel (start at login etc.)
  // screensaver timings (minutes, 0 = never) chosen in the settings panel
  app.get('/api/saver', localOnly, (req, res) => {
    const st = opts.app?.getState?.() || {};
    if (displayIsOff) { displayIsOff = false; keepAwake(); } // Home asks this when someone is back
    res.json({ after: st.screensaver ?? 5, off: st.screenOff ?? 30 });
  });
  app.get('/api/app', localOnly, (req, res) => res.json(opts.app?.getState?.() || {}));
  app.post('/api/app', localOnly, async (req, res) => {
    try { res.json(await opts.app?.update?.(req.body || {}) || {}); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/app/new-key', localOnly, (req, res) => {
    config.token = crypto.randomBytes(9).toString('base64url'); writeJSON('config.json', config);
    for (const c of wss.clients) if (c.isRemote) c.close(4001, 'key changed');
    res.json({ ok: true });
  });

  // screens the kiosk can be shown on (desktop app only)
  app.get('/api/displays', auth, (req, res) => res.json(opts.app?.listDisplays?.() || []));
  app.post('/api/displays', auth, async (req, res) => {
    try {
      if (!opts.app?.setDisplay) throw new Error('Not available');
      res.json(await opts.app.setDisplay(String(req.body?.id || '')));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.get('/api/tiles', auth, (req, res) => res.json(tiles.map(t => ({ ...t, ...(lockedKey(t.url) && { locked: true }) }))));
  app.post('/api/tiles', auth, (req, res) => {
    let { name, url, color, tv, icon } = req.body || {};
    name = String(name || '').trim().slice(0, 40);
    const typed = String(url || '').trim();
    url = resolveAddress(typed, { shortcut: true });
    if (!url) return res.status(400).json({ error: 'Type a web address or a name' });
    if (!name) name = /^https:\/\/www\.google\.com\/search\?/.test(url) ? typed : new URL(url).hostname.replace(/^www\./, '');
    if (!/^#[0-9a-f]{6}$/i.test(color || '')) color = '#2b2f3a';
    icon = String(icon || '').trim();
    if (icon && !/^https?:\/\//i.test(icon)) icon = '';
    const tile = { id: crypto.randomBytes(4).toString('hex'), name, url, color, tv: !!tv, ...(icon && { icon }) };
    tiles.push(tile); saveTiles(); broadcast({ t: 'tiles' });
    res.json(tile);
  });
  app.delete('/api/tiles/:id', auth, (req, res) => {
    const before = tiles.length;
    tiles = tiles.filter(t => t.id !== req.params.id); // built-in apps too; "Reset apps" brings them back
    if (tiles.length !== before) { icons.remove(req.params.id); saveTiles(); broadcast({ t: 'tiles' }); }
    res.json({ ok: true });
  });
  // reorder: { to: newIndex } or { by: -1 | 1 }
  app.post('/api/tiles/:id/move', auth, (req, res) => {
    const from = tiles.findIndex(t => t.id === req.params.id);
    if (from < 0) return res.status(404).json({ error: 'no tile' });
    const to = Math.max(0, Math.min(tiles.length - 1,
      Number.isInteger(req.body?.to) ? req.body.to : from + (Number(req.body?.by) || 0)));
    if (to !== from) { const [t] = tiles.splice(from, 1); tiles.splice(to, 0, t); saveTiles(); broadcast({ t: 'tiles' }); }
    res.json({ ok: true, index: to });
  });
  // put back built-in apps that were removed (keeps your own apps and order)
  app.post('/api/tiles/restore', auth, (req, res) => {
    const missing = defaults().filter(d => !tiles.some(t => t.id === d.id));
    if (missing.length) { tiles.push(...structuredClone(missing)); saveTiles(); broadcast({ t: 'tiles' }); }
    res.json({ ok: true, restored: missing.map(t => t.name) });
  });
  app.post('/api/tiles/reset', auth, (req, res) => { tiles = defaults(); saveTiles(); broadcast({ t: 'tiles' }); res.json({ ok: true }); });

  app.get('/api/icon/:id', auth, async (req, res) => {
    const tile = tiles.find(t => t.id === req.params.id);
    const ic = tile && await icons.get(tile);
    if (!ic) return res.status(404).end();
    res.set('Cache-Control', 'max-age=86400').type(ic.type).sendFile(ic.file);
  });
  app.post('/api/icon/:id/refresh', auth, (req, res) => { icons.remove(req.params.id); broadcast({ t: 'tiles' }); res.json({ ok: true }); });

  app.get('/api/stats', auth, (req, res) => res.json(stats.get() || {}));
  app.post('/api/sys', localOnly, (req, res) => {
    system(req.body?.a).then(msg => res.json({ ok: true, msg }), e => res.status(400).json({ ok: false, msg: e.message }));
  });

  app.post('/api/open', auth, async (req, res) => {
    const tile = tiles.find(t => t.id === req.body?.id);
    if (!tile) return res.status(404).json({ error: 'no tile' });
    if (!mayOpen(tile.url, req, res)) return;
    try { await browser.open(tile.url, tile.tv); res.json({ ok: true, via: 'cdp' }); }
    catch (e) { res.json({ ok: false, url: tile.url }); } // launcher falls back to location.href
  });

  // "For you" rows on Home: what this profile's own YouTube and Netflix recommend. Hidden while the app is
  // locked, removed from Home or in incognito, so titles can't leak around those.
  const feedTile = site => tiles.find(t => t.id === site);
  const feedOn = site => prefs[FEEDS[site].pref] !== false;
  const feedVideos = site => feedOn(site) && feedTile(site) && !lockedKey(feedTile(site).url) && !browser.isIncognito() ? feeds[site].load() : [];
  const onFeed = (site, videos, dir) => {
    if (!FEEDS[site] || !feedOn(site) || dir !== browserDir(config.profile)) return;
    try { if (feeds[site].save(videos)) broadcast({ t: 'feed' }); } catch (e) { console.warn('[feed]', e.message); }
  };
  browser.events.on('feed', onFeed);
  const siteOk = (req, res, next) => Object.hasOwn(FEEDS, req.body?.site) ? next() : res.status(400).json({ error: 'no such row' });
  app.get('/api/feed', auth, (req, res) => {
    const tv = isLocal(req.socket.remoteAddress);   // the phone only needs to know what is on
    res.json(Object.fromEntries(Object.keys(FEEDS).map(s => [s, { on: feedOn(s), videos: tv ? feedVideos(s) : [] }])));
  });
  app.post('/api/feed', auth, siteOk, (req, res) => {
    const { site, on } = req.body;
    prefs[FEEDS[site].pref] = !!on; savePrefs();
    if (!on) feeds[site].clear();
    broadcast({ t: 'feed' }); res.json({ ok: true, on: !!on });
  });
  app.post('/api/feed/open', localOnly, siteOk, async (req, res) => {
    const { site, id } = req.body, v = feedVideos(site).find(x => x.id === id);
    if (!v) return res.status(404).json({ error: 'That is no longer in the list' });
    const url = FEEDS[site].page(feedTile(site), v);
    try { await browser.open(url, FEEDS[site].tv, true); res.json({ ok: true }); }
    catch { res.json({ ok: false, url }); }
  });

  app.get('/api/guard', auth, (req, res) => res.json({ on: guardIsOn() }));
  app.post('/api/guard', auth, (req, res) => {
    prefs.guard = !!req.body?.on; savePrefs(); applyGuard();
    broadcast({ t: 'guard', on: guardIsOn() }); res.json({ ok: true, on: guardIsOn() });
  });
  const onBlocked = b => broadcast({ t: 'blocked', ...b });
  browser.events.on('blocked', onBlocked);

  // open any web address without making a shortcut
  app.post('/api/open-url', auth, async (req, res) => {
    const url = resolveAddress(req.body?.url); // a web address, or a Google search for anything else
    if (!url) return res.status(400).json({ error: 'Type a web address or something to search' });
    if (!mayOpen(url, req, res)) return;
    try { await browser.open(url, !!req.body?.tv); res.json({ ok: true, via: 'cdp' }); }
    catch { res.json({ ok: false, url }); }
  });

  // ---------- websocket (remote control) ----------
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  wss.on('error', () => {}); // listen errors are reported by start()

  function broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const c of wss.clients) if (c.readyState === 1) c.send(s);
  }
  function remoteCount() {
    let n = 0;
    for (const c of wss.clients) if (c.isRemote && c.readyState === 1) n++;
    return n;
  }
  const broadcastRemotes = () => { broadcast({ t: 'remotes', n: remoteCount() }); events.emit('remotes', remoteCount()); };

  // After touchpad use, the next D-pad key parks the pointer first so TV web apps
  // leave pointer mode; 3 s after the last touchpad use the pointer is parked too.
  const DPAD = new Set(['up', 'down', 'left', 'right', 'enter']);
  let pointerDirty = false, idlePark = null;
  function pointerUsed() {
    pointerDirty = true;
    clearTimeout(idlePark);
    idlePark = setTimeout(() => input.park(), 3000);
  }
  function navKey(k) {
    if (DPAD.has(k) && pointerDirty) {
      pointerDirty = false; clearTimeout(idlePark);
      input.park();
      setTimeout(() => input.key(k), 40);
    } else input.key(k);
  }
  const NAV_KEYS = new Set(['up', 'down', 'left', 'right', 'enter', 'escape', 'backspace', 'space', 'tab',
    'volup', 'voldown', 'mute', 'next', 'prev', 'f', 'f11']);

  async function doBack() {
    try {
      const r = await browser.back();
      if (r === 'launcher') input.key('escape'); // the launcher handles its own back
      else if (r === 'tvapp') await browser.tvAppBack(() => input.key('escape')); // YouTube steps back itself; at its top screen we leave
    } catch { input.browserBack(); }
  }
  async function doHome() { if (!(await browser.home())) input.browserHome(); }
  // skip ±N seconds in the playing video; Netflix blocks scripted seeking, so it gets its own arrow keys
  async function doSeek(seconds) {
    const r = await browser.seek(seconds);
    if (r === 'keys') input.key(seconds < 0 ? 'left' : 'right');
  }
  async function doPlayPause() { if (!(await browser.togglePlayback())) input.key('playpause'); }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://x');
    if (!isLocal(req.socket.remoteAddress) && url.searchParams.get('k') !== config.token) {
      ws.close(4001, 'bad key'); return;
    }
    ws.isRemote = !isLocal(req.socket.remoteAddress);
    ws.send(JSON.stringify({ t: 'hello', input: input.status(), boot: BOOT_ID, name: pkg.productName, version: pkg.version, incognito: browser.isIncognito(), hosts: hosts() }));
    broadcastRemotes();
    ws.on('close', () => { broadcastRemotes(); setMirror(ws, false); });
    ws.send(JSON.stringify({ t: 'focus', ...browser.focusState() }));
    ws.send(JSON.stringify({ t: 'media', on: mediaOn }));
    ws.send(JSON.stringify({ t: 'nowplaying', np: JSON.parse(npJson) }));
    ws.send(JSON.stringify({ t: 'padmode', touch: touchOnly }));
    { const u = opts.app?.getUpdate?.(); if (u) ws.send(JSON.stringify({ t: 'update', ...u })); }
    ws.send(JSON.stringify(timerState()));
    ws.send(JSON.stringify({ t: 'profiles', ...profileInfo() }));
    if (stats.get()) ws.send(JSON.stringify({ t: 'stats', ...stats.get() }));
    if (supporter?.enabled) {
      // phones may get the support prompt (never the TV); at most every few days
      const prompt = ws.isRemote && supporter.takePrompt({ force: envFlag('PCTV_FORCE_NAG') });
      ws.send(JSON.stringify({ t: 'supporter', ...supporter.status(), prompt }));
    }
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (['key', 'back', 'hold', 'home', 'move', 'click', 'wheel', 'text', 'bs', 'seek-back', 'seek-fwd', 'sys'].includes(m.t) || (m.t === 'mirror' && !['on', 'off'].includes(m.a))) onPress();
      switch (m.t) {
        case 'key':
          if (m.k === 'playpause') doPlayPause();
          else if (NAV_KEYS.has(m.k)) navKey(m.k);
          break;
        case 'back': doBack(); break;
        case 'hold': // long-press OK: options menu on TV Home, a normal OK anywhere else
          browser.currentUrl().then(u => {
            const at = u && new URL(u).origin === `http://localhost:${PORT}` ? new URL(u).pathname : '';
            if (at === '/') broadcast({ t: 'hold' });
            else if (at === '/iptv') broadcast({ t: 'iptv-hold' });   // Live TV: add to / remove from favourites
            else navKey('enter');
          }, () => navKey('enter'));
          break;
        case 'voice': browser.startVoiceSearch().then(
          ok => ws.send(JSON.stringify({ t: 'voice-ack', ok })),
          () => ws.send(JSON.stringify({ t: 'voice-ack', ok: false })));
          break;
        case 'home': doHome(); break;
        case 'seek-back': doSeek(-10); break;
        case 'seek-fwd': doSeek(10); break;
        case 'move': pointerUsed(); input.move(m.dx, m.dy); break;
        case 'click': pointerUsed(); input.click(m.b); break;
        case 'wheel': pointerUsed(); input.wheel(m.d); break;
        case 'text': {
          const str = String(m.s || '').slice(0, 500);
          browser.typeText(str).then(ok => { if (!ok) input.text(str); }, () => input.text(str));
          break;
        }
        case 'bs': for (let i = 0; i < Math.min(Number(m.n) || 0, 200); i++) input.key('backspace'); break;
        case 'mirror': // see the TV's page on the phone and touch it there
          if (m.a === 'on' || m.a === 'off') setMirror(ws, m.a === 'on');
          else if (['tap', 'hover', 'scroll', 'swipe'].includes(m.a)) browser.mirrorInput(m.a, m.x, m.y, m.d).catch(() => {});
          break;
        case 'timer': // sleep timer: minutes from now (0 = off), or add minutes to the running one
          if (m.add && sleepTimer) setSleepTimer((sleepTimer.endsAt - Date.now()) / 60000 + Number(m.add), sleepTimer.action);
          else if (!m.add) setSleepTimer(Number(m.min), m.action);
          break;
        case 'ping': ws.send('{"t":"pong"}'); break;
        case 'supporter:status':
          if (supporter) ws.send(JSON.stringify({ t: 'supporter', ...supporter.status(), prompt: false }));
          break;
        case 'supporter:redeem': {
          if (!supporter) { ws.send(JSON.stringify({ t: 'supporter:redeem', ok: false, reason: 'disabled' })); break; }
          if (!redeemAllowed()) { ws.send(JSON.stringify({ t: 'supporter:redeem', ok: false, reason: 'slow-down' })); break; }
          supporter.redeem(String(m.code || '').slice(0, 4096)).then(r => {
            ws.send(JSON.stringify({ t: 'supporter:redeem', ...r }));
            if (r.ok) broadcast({ t: 'supporter', ...supporter.status(), prompt: false });
          });
          break;
        }
        case 'supporter:thanked': supporter?.markThanked(); break;
        case 'sys': system(m.a).then(
          msg => ws.send(JSON.stringify({ t: 'sys-ack', a: m.a, ok: true, msg })),
          e => ws.send(JSON.stringify({ t: 'sys-ack', a: m.a, ok: false, msg: e.message })));
          break;
      }
    });
  });

  // Playback buttons on the phone only make sense while a video is showing. Check every 2 s,
  // and only while a phone is connected and the kiosk browser is up.
  let mediaOn = false, mediaBusy = false;
  const mediaTimer = setInterval(async () => {
    if (mediaBusy || !remoteCount() || !browser.connected()) { if (mediaOn && !browser.connected()) { mediaOn = false; broadcast({ t: 'media', on: false }); } return; }
    mediaBusy = true;
    const on = await browser.hasMedia();
    mediaBusy = false;
    if (on !== mediaOn) { mediaOn = on; broadcast({ t: 'media', on }); }
  }, 2000);

  // The PC's display was turned off by the screensaver; any remote input switches it back on.
  let displayIsOff = false;
  function wakeDisplay() { displayIsOff = false; keepAwake(); power.displayOn().catch(() => {}); }
  // Windows may have switched the screen off by itself, which we can't see: so also after a quiet minute
  let lastPress = 0;
  function onPress() {
    const now = Date.now();
    if (displayIsOff || now - lastPress > 60000) wakeDisplay();
    lastPress = now;
  }
  // The PC must not fall asleep, or the phone can't reach it. On Home our own screensaver decides when
  // the screen goes off, so Windows leaves it alone there; in other apps Windows' own timing applies.
  function keepAwake() {
    let home = false;
    try { const u = new URL(browser.lastUrl()); home = u.origin + u.pathname === `http://localhost:${PORT}/`; } catch {}
    opts.app?.keepAwake?.(home && !displayIsOff ? 'screen' : 'pc');
  }
  const awakeTimer = setInterval(keepAwake, 5000);
  // the TV browser crashed and is back: carry on with what was playing (once, in case that caused it)
  const onRecovered = ({ url, first }) => { let on = ''; try { on = new URL(url).hostname; } catch {} if (first && on && on !== 'localhost') autoResume(); };
  browser.events.on('recovered', onRecovered);

  // ---------- mirror ----------
  // Each phone gets the newest picture when it has finished receiving the last one, so slow Wi-Fi
  // means fewer pictures, not older ones.
  const viewers = new Map();                  // ws -> { busy, seen }
  let picture = null;                         // { jpeg, n }
  function sendPicture(ws, v) {
    if (v.busy || !picture || v.seen === picture.n || ws.readyState !== 1) return;
    v.busy = true; v.seen = picture.n;
    ws.send(picture.jpeg, { binary: true }, () => { v.busy = false; if (viewers.get(ws) === v) sendPicture(ws, v); });
  }
  function onPicture(jpeg) {
    if (!jpeg) { picture = null; for (const ws of viewers.keys()) ws.send('{"t":"mirror","live":false}'); return; }
    picture = { jpeg, n: (picture?.n || 0) + 1 };
    for (const [ws, v] of viewers) sendPicture(ws, v);
  }
  function setMirror(ws, on) {
    if (on && ws.readyState === 1) {
      const v = { busy: false, seen: 0 };
      viewers.set(ws, v); browser.setMirror(onPicture); sendPicture(ws, v);
    } else if (viewers.delete(ws) && !viewers.size) { picture = null; browser.setMirror(null); }
  }

  // Apps without D-pad support (Netflix...): tell the phones to switch to the touchpad.
  let touchOnly = false;
  function updateTouchOnly(url) {
    const v = noDpad(url);
    if (v !== touchOnly) { touchOnly = v; broadcast({ t: 'padmode', touch: v }); }
  }
  browser.events.on('url', updateTouchOnly);

  // The lock follows the site, not the tile: a link or a search result that leads there goes back Home.
  function enforceLock(url) {
    const k = lockedKey(url);
    if (!k || lock.isOpen(k)) return;
    console.log('[lock] blocked', k);
    broadcast({ t: 'locked', name: tiles.find(t => keyOf(t.url) === k)?.name || k });
    browser.open(`http://localhost:${PORT}/`).catch(() => {});
  }
  browser.events.on('url', enforceLock);
  const lockTimer = setInterval(() => lock.touch(keyOf(browser.lastUrl())), 10000);

  // ---------- profiles + PIN (TV and phone) ----------
  const profileInfo = () => ({ active: config.profile, pin: lock.enabled(), max: PROFILES_MAX,
    profiles: config.profiles.map(({ id, name, color, ask }) => ({ id, name, color, ask: !!ask && lock.enabled() })) });
  const profilesChanged = () => broadcast({ t: 'profiles', ...profileInfo() });
  const cleanName = n => String(n || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  let switching = false;
  app.get('/api/profiles', auth, (req, res) => res.json(profileInfo()));
  app.post('/api/profiles/switch', auth, async (req, res) => {
    const p = config.profiles.find(x => x.id === req.body?.id);
    if (!p) return res.status(404).json({ error: 'no such profile' });
    if (p.id === config.profile && !browser.isIncognito()) return res.json({ ok: true });
    if (switching) return res.status(409).json({ error: 'Already switching' });
    if (p.ask && !pinOk(req, res)) return;
    switching = true;
    const before = config.profile;
    const use = id => { config.profile = id; loadProfile(); applyGuard(); writeJSON('config.json', config); };
    try {
      broadcast({ t: 'switching', name: p.name });
      lock.lockAll(); use(p.id);           // first, so the reopened home screen already shows their apps
      await browser.setProfile(browserDir(p.id));
      res.json({ ok: true });
    } catch (e) { use(before); res.status(500).json({ error: e.message }); }
    finally { switching = false; profilesChanged(); broadcast({ t: 'tiles' }); broadcast({ t: 'iptv' }); }
  });
  app.post('/api/profiles', auth, (req, res) => {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Type a name' });
    if (config.profiles.length >= PROFILES_MAX) return res.status(400).json({ error: `Up to ${PROFILES_MAX} profiles` });
    if (!pinOk(req, res)) return;
    const color = PROFILE_COLORS.find(c => !config.profiles.some(p => p.color === c)) || PROFILE_COLORS[0];
    const p = { id: crypto.randomBytes(4).toString('hex'), name, color };
    config.profiles.push(p); writeJSON('config.json', config); profilesChanged();
    res.json({ ok: true, id: p.id });
  });
  // rename, or ask for the PIN before this profile opens
  app.post('/api/profiles/:id', auth, (req, res) => {
    const p = config.profiles.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'no such profile' });
    if (!pinOk(req, res)) return;
    const name = cleanName(req.body?.name);
    if (name) p.name = name;
    if (typeof req.body?.ask === 'boolean') { if (req.body.ask && lock.enabled()) p.ask = true; else delete p.ask; }
    writeJSON('config.json', config); profilesChanged();
    res.json({ ok: true });
  });
  app.delete('/api/profiles/:id', auth, (req, res) => {
    const p = config.profiles.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'no such profile' });
    if (p.id === 'main') return res.status(400).json({ error: 'The first profile can only be renamed' });
    if (p.id === config.profile) return res.status(400).json({ error: 'Switch to another profile first' });
    if (!pinOk(req, res)) return;
    try { fs.rmSync(path.join(DATA, 'profiles', p.id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (e) { return res.status(500).json({ error: 'Could not delete its files: ' + e.message }); }
    config.profiles = config.profiles.filter(x => x !== p); writeJSON('config.json', config); profilesChanged();
    res.json({ ok: true });
  });
  // set, change or remove ({ next: null }) the PIN
  app.post('/api/pin', auth, (req, res) => {
    if (!pinOk(req, res)) return;
    try { lock.set(req.body?.next === null ? null : String(req.body?.next ?? '')); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (!lock.enabled()) { for (const p of config.profiles) delete p.ask; writeJSON('config.json', config); }
    profilesChanged(); broadcast({ t: 'tiles' });
    res.json({ ok: true });
  });
  // lock or unlock an app in this profile
  app.post('/api/tiles/:id/lock', auth, (req, res) => {
    const t = tiles.find(x => x.id === req.params.id), k = t && keyOf(t.url);
    if (!k) return res.status(404).json({ error: 'no tile' });
    if (!lock.enabled()) return res.status(400).json({ error: 'Set a PIN first', nopin: true });
    if (!pinOk(req, res)) return;
    prefs.locks = [...(prefs.locks || []).filter(x => x !== k), ...(req.body?.on ? [k] : [])];
    savePrefs(); lock.lockAll(); broadcast({ t: 'tiles' });
    res.json({ ok: true });
  });

  // "Continue where you left off": remember the page + video position every few seconds (never in
  // incognito), and offer to reopen it - automatically after the app restarted itself (an update).
  const sessionTimer = setInterval(async () => {
    if (!browser.connected() || browser.isIncognito() || switching) return;
    const mine = session, s = await browser.snapshot();
    if (s && mine === session) mine.save(s); // someone else may have taken over meanwhile
  }, 10000);
  const resumable = () => {
    if (browser.isIncognito()) return null;
    const s = session.load();
    return s ? { url: s.url, tv: !!s.tv, title: s.title || '', pos: s.pos || 0, app: browser.appLabel(new URL(s.url).hostname) } : null;
  };
  app.get('/api/session', localOnly, (req, res) => res.json(resumable() || {}));
  app.post('/api/session/resume', localOnly, async (req, res) => {
    const s = session.load();
    if (!s || browser.isIncognito()) return res.json({ ok: false });
    if (!mayOpen(s.url, req, res)) return;
    try { await browser.open(session.resumeUrl(s), !!s.tv); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ ok: false, msg: e.message }); }
  });
  function autoResume() {
    let tries = 0;
    const t = setInterval(async () => {
      if (++tries > 40) return clearInterval(t);
      if (!browser.connected()) return;
      clearInterval(t);
      const s = session.load();
      if (!s || browser.isIncognito() || lockedKey(s.url)) return;
      // the kiosk browser may still be on that very site (it survives an app restart): leave it alone
      const cur = browser.lastUrl();
      try { if (cur && new URL(cur).hostname === new URL(s.url).hostname) return; } catch {}
      console.log('[session] continuing where you left off:', s.url.slice(0, 80));
      browser.open(session.resumeUrl(s), !!s.tv).catch(() => {});
    }, 1000);
  }

  // An app playing in the background (parked tab): the launcher shows a "Now playing" card.
  let npJson = 'null', npBusy = false;
  async function pollNowPlaying() {
    if (npBusy) return;
    npBusy = true;
    try {
      const np = browser.isParked() ? await browser.nowPlaying() : null;
      const j = JSON.stringify(np);
      if (j !== npJson) { npJson = j; broadcast({ t: 'nowplaying', np }); }
    } finally { npBusy = false; }
  }
  const nowTimer = setInterval(pollNowPlaying, 2000);

  app.post('/api/nowplaying/:a', auth, async (req, res) => {
    const a = req.params.a;
    try {
      if (a === 'resume' && !mayOpen(await browser.parkedUrl(), req, res)) return;
      if (a === 'resume') { if (!(await browser.resume())) return res.json({ ok: false }); }
      else if (a === 'stop') await browser.stopParked();
      else if (a === 'toggle') await doPlayPause();
      else return res.status(404).json({ error: 'unknown action' });
      await pollNowPlaying();
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, msg: e.message }); }
  });

  stats.events.on('update', st => broadcast({ t: 'stats', ...st }));
  browser.events.on('focus', info => broadcast({ t: 'focus', ...info }));
  browser.events.on('incognito', on => broadcast({ t: 'incognito', on }));

  // a few code attempts per minute is plenty for a person pasting
  const redeemTimes = [];
  function redeemAllowed() {
    const now = Date.now();
    while (redeemTimes.length && now - redeemTimes[0] > 60000) redeemTimes.shift();
    if (redeemTimes.length >= 10) return false;
    redeemTimes.push(now); return true;
  }

  // ---------- sleep timer ----------
  // Runs on the PC, so it works with the phone locked. At the end playback pauses, and then the screen
  // turns off ('screen') or the PC goes to sleep ('pc').
  let sleepTimer = null;                      // { endsAt, action, t }
  const timerState = () => ({ t: 'timer', left: sleepTimer ? Math.max(0, sleepTimer.endsAt - Date.now()) : 0, action: sleepTimer?.action || 'screen' });
  function setSleepTimer(min, action) {
    clearTimeout(sleepTimer?.t); sleepTimer = null;
    if (Number.isFinite(min) && min > 0) {
      const ms = Math.min(min, 12 * 60) * 60000;
      sleepTimer = { endsAt: Date.now() + ms, action: action === 'pc' ? 'pc' : 'screen', t: setTimeout(sleepNow, ms) };
    }
    broadcast(timerState());
  }
  async function sleepNow() {
    const { action } = sleepTimer; sleepTimer = null;
    console.log('[timer] sleep timer ended:', action);
    broadcast(timerState());
    await browser.pauseMedia();
    await system(action === 'pc' ? 'sleep' : 'screen-off').catch(e => console.error('[timer]', e.message));
  }

  // ---------- system actions ----------
  let powerTimer = null;
  function restartApp(reason) {
    if (!opts.onRestart) throw new Error('Restart is not available in this mode');
    console.log(`[sys] restarting (${reason})`);
    broadcast({ t: 'restarting' });
    session.markResume(); // reopen what was on screen once the app is back
    setTimeout(() => { stop(); opts.onRestart(); }, 400);
  }
  function delayedPower(fn, what) {
    clearTimeout(powerTimer);
    powerTimer = setTimeout(() => { powerTimer = null; fn().catch(e => console.error('[power]', e.message)); }, 10000);
    return `${what} in 10 s`;
  }
  async function system(action) {
    switch (action) {
      case 'reload': await browser.reload(); return 'Page reloaded';
      case 'restart-app': restartApp('requested'); return 'Restarting PCTV Home';
      case 'restart-tv': // launcher + browser together: the one "something is off" button
        if (!opts.onRestart) { await browser.restartBrowser(); return 'Browser restarted'; }
        session.markResume();
        await browser.closeBrowser().catch(() => {});
        restartApp('restart-tv'); return 'Restarting TV Home';
      case 'update-check': await opts.app?.update?.({ action: 'update-check' }); return 'Checking for updates…';
      case 'update-install': {
        const r = await opts.app?.update?.({ action: 'update-install' });
        if (!r?.ok) throw new Error('No update is ready to install');
        return r.opened ? 'Opening the download page on the PC' : 'Restarting to install the update';
      }
      case 'restart-browser': await browser.restartBrowser(); return 'Browser restarted';
      case 'open-kiosk': await browser.launchOrFocus(); return 'TV Home opened';
      case 'incognito-on': await browser.setIncognito(true); return 'Incognito on: nothing is saved';
      case 'incognito-off': await browser.setIncognito(false); return 'Incognito off: your accounts are back';
      case 'incognito-toggle': return system(browser.isIncognito() ? 'incognito-off' : 'incognito-on');
      case 'exit-kiosk': await browser.closeBrowser(); return 'Kiosk closed';
      case 'screen-off': displayIsOff = true; keepAwake(); power.displayOff().catch(e => { displayIsOff = false; console.error('[power]', e.message); }); return 'Screen off';
      case 'sleep': setTimeout(() => power.sleep().catch(e => console.error('[power]', e.message)), 800); return 'Going to sleep';
      case 'reboot': return delayedPower(power.reboot, 'Restarting PC');
      case 'shutdown': return delayedPower(power.shutdown, 'Shutting down');
      case 'cancel-power': clearTimeout(powerTimer); powerTimer = null; return 'Cancelled';
      default: throw new Error('unknown action');
    }
  }

  // ---------- dev: restart / reload on code changes ----------
  let watcher = null;
  if (opts.watchDir) {
    let timer = null, needRestart = false, needReload = false;
    try {
      watcher = fs.watch(opts.watchDir, { recursive: true }, (ev, file) => {
        if (!file || /(^|[\\/])(node_modules|dist|\.git)([\\/]|$)/.test(file) || /(~|\.tmp|\.swp)$/.test(file)) return;
        if (/(^|[\\/])public[\\/]/.test(file)) needReload = true;
        else if (/\.(js|json)$/.test(file)) needRestart = true;
        else return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (needRestart && opts.onRestart) restartApp(`code changed: ${file}`);
          else { console.log('[watch] UI changed, reloading pages'); broadcast({ t: 'reload-ui' }); }
          needRestart = needReload = false;
        }, 1200);
      });
      console.log('[watch] reloading on code changes');
    } catch (e) { console.warn('[watch] unavailable:', e.message); }
  }

  // ---------- lifecycle ----------
  function start() {
    return new Promise((resolve, reject) => {
      input.start();
      stats.start();
      supporter?.recordLaunch();
      server.once('error', reject);
      server.listen(PORT, HOST, () => {
        browser.init({
          home: `http://localhost:${PORT}/`,
          kiosk: !!opts.kiosk,
          profileDir: browserDir('main'),
          personDir: browserDir(config.profile),
          browserPath: opts.browserPath,
          browserPreference: opts.browserPreference,
          youtubeFill: opts.youtubeFill,
          secureDns: opts.secureDns,
          uiScale: opts.uiScale,
          windowPosition: opts.windowPosition,
        });
        watchAddress(); keepAwake();
        setTimeout(() => input.park(), 4000);
        if (session.takeResume()) setTimeout(autoResume, 2000);
        resolve({ port: PORT, remoteUrl: remoteUrl(), homeUrl: `http://localhost:${PORT}/` });
      });
    });
  }
  function stop() {
    try { watcher?.close(); } catch {}
    clearInterval(mediaTimer); clearInterval(awakeTimer); clearInterval(addressTimer); mdns?.stop();
    browser.events.off('recovered', onRecovered);
    viewers.clear(); browser.setMirror(null);
    clearInterval(lockTimer);
    browser.events.off('url', enforceLock); browser.events.off('feed', onFeed); browser.events.off('blocked', onBlocked);
    clearTimeout(sleepTimer?.t);
    clearInterval(nowTimer);
    clearInterval(sessionTimer);
    input.stop(); stats.stop(); health.stop();
    for (const c of wss.clients) try { c.terminate(); } catch {}
    try { server.close(); } catch {}
  }

  return {
    start, stop, events, system, broadcast, supporter, markResume: () => session.markResume(),
    kioskForeground: () => browser.isForeground(),
    kioskOnHome: async () => { try { const u = new URL(await browser.currentUrl()); return u.origin + u.pathname === `http://localhost:${PORT}/`; } catch { return false; } },
    setBrowserPreference: p => browser.setPreference(p),
    setYoutubeFill: m => browser.setYoutubeFill(m),
    setSecureDns: v => browser.setSecureDns(v, { restart: true }),
    setUiScale: (f, o) => browser.setUiScale(f, o),
    setKioskPlacement: (p, o) => browser.setPlacement(p, o),
    info: () => ({ remoteUrl: remoteUrl(), homeUrl: `http://localhost:${PORT}/`, port: PORT, remotes: remoteCount() }),
    openKiosk: () => browser.launchOrFocus(),
    closeKiosk: () => browser.closeBrowser(),
  };
}

module.exports = { createServer, DEFAULT_TILES };
