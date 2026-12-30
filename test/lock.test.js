// Parental PIN, locked apps and profiles. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const os = require('os'), fs = require('fs'), path = require('path');
const { createLock, lockKey } = require('../src/server/lib/lock');
const { createServer } = require('../src/server');

test('a lock covers the whole site, not its neighbours', () => {
  assert.equal(lockKey('https://www.netflix.com/browse'), 'netflix.com');
  assert.equal(lockKey('https://m.netflix.com/x'), lockKey('https://netflix.com'));
  assert.equal(lockKey('https://www.toko.co.id/'), 'toko.co.id');
  assert.notEqual(lockKey('https://a.co.id/'), lockKey('https://b.co.id/'));
  assert.equal(lockKey('http://localhost:3000/iptv#watch'), '/iptv');
  assert.equal(lockKey('http://localhost:3000/'), '');
  assert.equal(lockKey('http://192.168.1.5/x'), '192.168.1.5');
  assert.equal(lockKey('about:blank'), ''); assert.equal(lockKey('nope'), '');
});

test('PIN: hashed, limited tries, and an opened app locks itself again', () => {
  let saved, t = 0; const l = createLock({ load: () => saved, save: v => { saved = v; } }, () => t);
  assert.equal(l.check(), 'ok');
  assert.throws(() => l.set('12')); assert.throws(() => l.set('abcd'));
  l.set('4821'); assert.ok(!JSON.stringify(saved).includes('4821'));
  assert.equal(l.check(), 'wrong'); assert.equal(l.check('4821'), 'ok');
  for (let i = 0; i < 5; i++) assert.equal(l.check('0000'), 'wrong');
  assert.equal(l.check('4821'), 'wait'); t += 61000; assert.equal(l.check('4821'), 'ok');
  l.unlock('x'); t += 9 * 60000; l.touch('x'); t += 9 * 60000; assert.equal(l.isOpen('x'), true);
  t += 2 * 60000; l.touch('x'); assert.equal(l.isOpen('x'), false);
});

test('server: profiles keep their own apps and history; the PIN guards what it should', async () => {
  const PORT = 4400 + Math.floor(Math.random() * 90), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-prof-'));
  const start = async () => { const s = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1', noChannelCheck: true }); await s.start(); return s; };
  const srv = await start();
  const req = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, b: await r.json() }; };
  // the TV browser is not part of this test
  const browser = require('../src/server/lib/browser'), realSet = browser.setProfile, realOpen = browser.open, dirs = [], opened = [];
  browser.setProfile = async d => { dirs.push(d); }; browser.open = async u => { opened.push(u); };
  try {
    const kid = (await req('POST', '/api/profiles', { name: '  Kid  A ' })).b.id;
    await req('POST', '/api/tiles', { name: 'Mine', url: 'example.com' });
    assert.equal((await req('POST', '/api/profiles/switch', { id: kid })).s, 200);
    assert.equal(dirs[0], path.join(dir, 'profiles', kid, 'browser-profile'));
    let tiles = (await req('GET', '/api/tiles')).b;
    assert.ok(tiles.length >= 5 && !tiles.some(t => t.name === 'Mine'));
    await req('POST', '/api/iptv/country', { code: 'jp' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'))).iptvCountry, undefined);
    assert.equal((await req('DELETE', '/api/profiles/' + kid)).s, 400, 'not while it is in use');

    assert.equal((await req('POST', '/api/tiles/netflix/lock', { on: true })).b.nopin, true);
    assert.equal((await req('POST', '/api/pin', { next: '4821' })).s, 200);
    assert.equal((await req('POST', '/api/tiles/netflix/lock', { on: true })).s, 423);
    assert.equal((await req('POST', '/api/tiles/netflix/lock', { on: true, pin: '4821' })).s, 200);
    tiles = (await req('GET', '/api/tiles')).b;
    assert.equal(tiles.find(t => t.id === 'netflix').locked, true); assert.equal(tiles.find(t => t.id === 'youtube').locked, undefined);
    assert.equal((await req('POST', '/api/open', { id: 'youtube' })).s, 200);
    assert.equal((await req('POST', '/api/open', { id: 'netflix' })).s, 423);
    assert.equal((await req('POST', '/api/open-url', { url: 'netflix.com' })).s, 423, 'the address bar is no way around it');
    const wrong = await req('POST', '/api/open', { id: 'netflix', pin: '1111' }); assert.equal(wrong.s, 423); assert.equal(wrong.b.wrong, true);
    assert.equal(opened.length, 1);
    // a link that ends up there is sent back Home
    browser.events.emit('url', 'https://www.netflix.com/title/1'); assert.equal(opened.pop(), `http://localhost:${PORT}/`);
    assert.equal((await req('POST', '/api/open', { id: 'netflix', pin: '4821' })).s, 200);
    const n = opened.length; browser.events.emit('url', 'https://www.netflix.com/title/1'); assert.equal(opened.length, n, 'unlocked: stays');

    // a protected profile, and nobody changes the PIN without knowing it
    assert.equal((await req('POST', '/api/profiles/main', { ask: true, pin: '4821' })).s, 200);
    assert.equal((await req('POST', '/api/profiles/switch', { id: 'main' })).s, 423);
    assert.equal((await req('POST', '/api/pin', { next: null })).s, 423);
    assert.equal((await req('POST', '/api/profiles', { name: 'New' })).s, 423);
    assert.equal((await req('POST', '/api/profiles/switch', { id: 'main', pin: '4821' })).s, 200);
    tiles = (await req('GET', '/api/tiles')).b;
    assert.ok(tiles.some(t => t.name === 'Mine')); assert.ok(!tiles.some(t => t.locked), 'locks belong to a profile');
    assert.equal((await req('DELETE', '/api/profiles/main', { pin: '4821' })).s, 400);
    assert.equal((await req('DELETE', '/api/profiles/' + kid, { pin: '4821' })).s, 200);
    assert.equal(fs.existsSync(path.join(dir, 'profiles', kid)), false);

    // a browser that won't restart leaves the old profile in place
    const two = (await req('POST', '/api/profiles', { name: 'Two', pin: '4821' })).b.id;
    browser.setProfile = async () => { throw new Error('nope'); };
    assert.equal((await req('POST', '/api/profiles/switch', { id: two })).s, 500);
    assert.equal((await req('GET', '/api/profiles')).b.active, 'main');
  } finally { browser.setProfile = realSet; browser.open = realOpen; srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
