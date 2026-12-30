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
