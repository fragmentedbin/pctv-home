const test = require('node:test');
const assert = require('node:assert/strict');
const { parseM3U, rewriteHls, isPrivateIp } = require('../src/server/lib/iptv');

test('parseM3U reads names, groups, logos and keeps only http(s) streams', () => {
  const ch = parseM3U([
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="a.id" tvg-logo="https://x/a.png" group-title="News;Public",Channel A',
    'https://cdn.example/a/index.m3u8',
    '#EXTVLCOPT:http-referrer=https://x',
    '#EXTINF:-1 group-title="",Channel B',
    'rtmp://nope/b',
    '#EXTINF:-1,Channel C',
    'http://cdn.example/c.m3u8',
    '#EXTINF:-1,Channel A again',
    'https://cdn.example/a/index.m3u8',
  ].join('\r\n'));
  assert.deepEqual(ch.map(c => c.name), ['Channel A', 'Channel C']);
  assert.equal(ch[0].group, 'News;Public');
  assert.equal(ch[0].logo, 'https://x/a.png');
  assert.equal(ch[1].group, 'Other');
});

test('rewriteHls sends sub-playlists, segments and key/map URIs through the proxy', () => {
  const out = rewriteHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nseg1.ts\nhttps://other.example/seg2.ts\n', 'https://cdn.example/live/index.m3u8');
  const enc = u => encodeURIComponent(u);
  assert.match(out, new RegExp('URI="/api/iptv/stream\\?u=' + enc('https://cdn.example/live/key.bin').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'));
  assert.ok(out.includes('/api/iptv/stream?u=' + enc('https://cdn.example/live/seg1.ts')));
  assert.ok(out.includes('/api/iptv/stream?u=' + enc('https://other.example/seg2.ts')));
  assert.ok(out.includes('#EXTINF:4,'));
});

test('the stream proxy refuses private and local addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.1.1', '::1', 'fd00::1']) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '103.10.1.1']) assert.equal(isPrivateIp(ip), false, ip);
});

test('server: Live TV is a default app, the page is served, and the proxy blocks loopback targets', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { createServer } = require('../src/server');
  const PORT = 4100 + Math.floor(Math.random() * 90);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-iptv-'));
  // an existing install (tiles saved before Live TV existed) gets the new app once, after Netflix
  fs.writeFileSync(path.join(dir, 'tiles.json'), JSON.stringify([
    { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/tv', builtin: true },
    { id: 'netflix', name: 'Netflix', url: 'https://www.netflix.com/browse', builtin: true },
    { id: 'mine', name: 'Mine', url: 'https://example.com/' }]));
  const srv = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1' });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const tiles = await (await fetch(`${base}/api/tiles`)).json();
    assert.deepEqual(tiles.map(t => t.id).slice(0, 3), ['youtube', 'netflix', 'iptv']);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'tiles.json'), 'utf8')).some(t => t.id === 'iptv'), 'saved to disk, so a restart keeps it');
    assert.equal(tiles.find(t => t.id === 'iptv').url, `http://localhost:${PORT}/iptv`);
    assert.equal((await fetch(`${base}/iptv`)).status, 200);
    assert.equal((await fetch(`${base}/iptv/hls.min.js`)).status, 200);
    assert.equal((await fetch(`${base}/api/iptv/stream?u=${encodeURIComponent('http://127.0.0.1:1/x.m3u8')}`)).status, 403);
    assert.equal((await fetch(`${base}/api/iptv/stream?u=${encodeURIComponent('file:///etc/passwd')}`)).status, 400);
  } finally { srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('parseM3U keeps per-channel Referer / User-Agent and the proxy passes them on', () => {
  const [c] = parseM3U('#EXTM3U\n#EXTINF:-1,Needs headers\n#EXTVLCOPT:http-referrer=https://site.example/\n#EXTVLCOPT:http-user-agent=Custom/1.0\nhttps://cdn.example/x.m3u8\n');
  assert.equal(c.ref, 'https://site.example/');
  assert.equal(c.ua, 'Custom/1.0');
  const out = rewriteHls('#EXTM3U\nseg.ts\n', 'https://cdn.example/', { r: c.ref, a: c.ua });
  assert.ok(out.includes('&r=' + encodeURIComponent(c.ref)) && out.includes('&a=' + encodeURIComponent(c.ua)));
});

test('server: countries list and the saved country', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { createServer } = require('../src/server');
  const PORT = 4200 + Math.floor(Math.random() * 90);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-iptv-'));
  const srv = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1' });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const list = await (await fetch(`${base}/api/iptv/countries`)).json();
    assert.equal(list[0].code, 'id');
    assert.ok(list.length > 40 && list.some(c => c.code === 'uk' && c.name === 'United Kingdom'));
    const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/iptv/country', { code: 'jp' })).status, 200);
    assert.equal((await post('/api/iptv/country', { code: '../etc' })).status, 400);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).iptvCountry, 'jp');
    assert.equal((await post('/api/iptv/last', { url: 'https://x.example/a.m3u8', country: 'us' })).status, 200);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    assert.equal(cfg.iptvLast, 'https://x.example/a.m3u8'); assert.equal(cfg.iptvCountry, 'us');
  } finally { srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('programme guide: matched by id or cleaned-up name, chunked input, useless titles dropped', async () => {
  const { readGuide, xmltvTime, nameKey } = require('../src/server/lib/epg');
  assert.equal(xmltvTime('20261230080000 +0700'), Date.UTC(2026, 11, 30, 1));
  assert.equal(xmltvTime('20261230080000'), Date.UTC(2026, 11, 30, 8));
  assert.equal(nameKey('tvOne HD (1080p) [Not 24/7]'), 'tvone');
  const now = Date.UTC(2026, 11, 30, 12);
  const xml = `<?xml version="1.0"?><tv><channel id="TV.One.id"><display-name>TV One</display-name></channel><channel id="ABC.id"><display-name>Other</display-name></channel>
    <programme start="20261230120000 +0000" stop="20261230130000 +0000" channel="TV.One.id"><title lang="id">News &amp; Talk</title></programme>
    <programme start="20261230110000 +0000" stop="20261230120500 +0000" channel="ABC.id"><title>Film</title></programme>
    <programme start="20261230130000 +0000" stop="20261230140000 +0000" channel="TV.One.id"><title>TV One</title></programme>
    <programme start="20261201130000 +0000" stop="20261201140000 +0000" channel="TV.One.id"><title>Old</title></programme></tv>`;
  const chunks = xml.match(/[\s\S]{1,37}/g);
  const g = await readGuide(chunks, [{ name: 'tvOne (720p)', url: 'u1' }, { name: 'ABC', tvgId: 'ABC.id@SD', url: 'u2' }, { name: 'None', url: 'u3' }], now);
  assert.deepEqual(g, { u1: [{ s: now, e: now + 3600000, t: 'News & Talk' }], u2: [{ s: now - 3600000, e: now + 300000, t: 'Film' }] });
});

test('channel checks: dead channels are hidden, being offline hides nothing, two player failures do', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { createHealth } = require('../src/server/lib/iptv-health');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-health-'));
  try {
    const chans = [{ url: 'a' }, { url: 'b' }];
    const off = createHealth({ dataDir: dir, check: async () => ({ ok: false }) });
    await off.refresh('id', chans); assert.equal(off.isDead('a'), false);
    const h = createHealth({ dataDir: path.join(dir), check: async c => ({ ok: c.url === 'a' }) });
    await h.refresh('jp', chans);
    assert.equal(h.isDead('a'), false); assert.equal(h.isDead('b'), true);
    assert.equal(h.report('a', false), false); assert.equal(h.isDead('a'), false);
    assert.equal(h.report('a', false), true); assert.equal(h.isDead('a'), true);
    assert.equal(h.report('b', true), true); assert.equal(h.isDead('b'), false);
    assert.equal(createHealth({ dataDir: dir }).isDead('a'), true, 'kept on disk');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('server: favourites and history hold full channels; unknown addresses are refused', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { createServer } = require('../src/server');
  const PORT = 4300 + Math.floor(Math.random() * 90);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-iptv-'));
  const ch = { id: '0', name: 'One', group: 'News', logo: '', url: 'https://x.example/a.m3u8' };
  fs.writeFileSync(path.join(dir, 'iptv-id.json'), JSON.stringify({ source: 'https://iptv-org.github.io/iptv/countries/id.m3u', fetchedAt: Date.now(), channels: [ch] }));
  const srv = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1', noChannelCheck: true });
  await srv.start();
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/iptv/fav', { url: 'https://evil.example/x', on: true, country: 'id' })).status, 404);
    assert.equal((await post('/api/iptv/play', { url: 'https://evil.example/x', country: 'id' })).status, 404);
    assert.equal((await post('/api/iptv/fav', { url: ch.url, on: true, country: 'id' })).status, 200);
    await post('/api/iptv/last', { url: ch.url, country: 'id' }); await post('/api/iptv/last', { url: ch.url, country: 'id' });
    const r = await (await fetch(base + '/api/iptv/channels?country=id')).json();
    assert.equal(r.favs.length, 1); assert.equal(r.favs[0].name, 'One'); assert.equal(r.favs[0].country, 'id');
    assert.equal(r.recents.length, 1);
    await post('/api/iptv/fav', { url: ch.url, on: false });
    assert.equal((await (await fetch(base + '/api/iptv/state')).json()).favs.length, 0);
  } finally { srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
