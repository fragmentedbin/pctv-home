// Phone remote: skipping through a video. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { createServer } = require('../src/server');
const { seekScript, mediaScript } = require('../src/server/lib/browser');

// run the script the browser would run, against a fake page
function seekOn(video, hostname, seconds) {
  const doc = { querySelectorAll: () => (video ? [video] : []) };
  return new Function('document', 'location', `return ${seekScript(seconds)}`)(doc, { hostname });
}
const fakeVideo = (o = {}) => ({
  readyState: 4, currentTime: 100, duration: 600, seekable: { length: 1, start: () => 0, end: () => 600 },
  getBoundingClientRect: () => ({ width: 1280, height: 720 }), ...o,
});

test('seek moves the video forward and back', () => {
  const v = fakeVideo();
  assert.equal(seekOn(v, 'www.youtube.com', 10), 'ok'); assert.equal(v.currentTime, 110);
  assert.equal(seekOn(v, 'www.youtube.com', -10), 'ok'); assert.equal(v.currentTime, 100);
});

test('seek stays inside the video and inside a live stream window', () => {
  let v = fakeVideo({ currentTime: 4 });
  seekOn(v, 'vidio.com', -10); assert.equal(v.currentTime, 0);
  v = fakeVideo({ currentTime: 595 });
  seekOn(v, 'vidio.com', 10); assert.equal(v.currentTime, 600);
  v = fakeVideo({ duration: Infinity, currentTime: 5000, seekable: { length: 1, start: () => 4000, end: () => 5002 } });
  seekOn(v, 'vidio.com', 10); assert.equal(v.currentTime, 5002);
});

test('seek: nothing playing, and Netflix (blocks scripted seeking)', () => {
  assert.equal(seekOn(null, 'www.youtube.com', 10), 'none');
  const v = fakeVideo();
  assert.equal(seekOn(v, 'www.netflix.com', 10), 'keys'); assert.equal(v.currentTime, 100);
  assert.equal(seekOn(v, 'notnetflix.com', 10), 'ok');
});

test('seek amount is clamped and cannot inject code', () => {
  assert.doesNotMatch(seekScript('1);alert(1);//'), /alert/);
  const v = fakeVideo();
  seekOn(v, 'x.com', 99999); assert.equal(v.currentTime, 220);
});

function mediaOn(videos, url = 'https://www.youtube.com/tv', audios = []) {
  const u = new URL(url);
  const doc = { querySelectorAll: s => (s === 'audio' ? audios : videos) };
  return new Function('document', 'location', 'innerWidth', 'innerHeight', `return ${mediaScript()}`)(doc, { hostname: u.hostname, pathname: u.pathname }, 1920, 1080);
}
const vid = (w, h, readyState = 4, extra = {}) => ({ readyState, muted: false, loop: false, getBoundingClientRect: () => ({ width: w, height: h }), ...extra });

test('playback buttons show only for a big, loaded video', () => {
  assert.equal(mediaOn([]), false);                       // launcher: no video at all
  assert.equal(mediaOn([vid(1920, 1080)]), true);         // full-screen player
  assert.equal(mediaOn([vid(640, 360)]), false);          // small preview thumbnail
  assert.equal(mediaOn([vid(1920, 1080, 0)]), false);     // nothing loaded yet
  assert.equal(mediaOn([vid(100, 100), vid(1600, 900)]), true);
});

test('Netflix and Disney+ browse screens (autoplaying trailers) do not count, their players do', () => {
  const big = [vid(1920, 1080)];
  assert.equal(mediaOn(big, 'https://www.netflix.com/browse'), false);
  assert.equal(mediaOn(big, 'https://www.netflix.com/title/80100172'), false);
  assert.equal(mediaOn(big, 'https://www.netflix.com/watch/80100172?trackId=1'), true);
  assert.equal(mediaOn(big, 'https://www.disneyplus.com/home'), false);
  assert.equal(mediaOn(big, 'https://www.disneyplus.com/video/abc-123'), true);
  assert.equal(mediaOn(big, 'https://notnetflix.com/browse'), true);   // only the real site is special-cased
});

test('muted looping clips (banners, previews) do not count; a muted normal video does', () => {
  assert.equal(mediaOn([vid(1920, 1080, 4, { muted: true, loop: true })]), false);
  assert.equal(mediaOn([vid(1920, 1080, 4, { muted: true, loop: false })]), true);
});

let srv, dir;
const PORT = 3700 + Math.floor(Math.random() * 90);
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-rem-'));
  srv = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1' });
  await srv.start();
});
after(() => { srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a new phone is told right away that no video is showing', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const msgs = [];
  ws.on('message', d => msgs.push(JSON.parse(d)));
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(msgs.find(m => m.t === 'media'), { t: 'media', on: false });
  ws.close();
});

test('the server takes the new remote messages and keeps running', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  for (const t of ['seek-back', 'seek-fwd']) ws.send(JSON.stringify({ t }));
  for (const k of ['prev', 'next', 'playpause']) ws.send(JSON.stringify({ t: 'key', k }));
  await new Promise(r => setTimeout(r, 400));
  assert.equal((await (await fetch(`http://127.0.0.1:${PORT}/health`)).json()).ok, true);
  ws.close();
});

test('a playing audio element counts as media (Spotify), a paused one does not', () => {
  assert.equal(mediaOn([], 'https://open.spotify.com/', [{ readyState: 4, paused: false, ended: false }]), true);
  assert.equal(mediaOn([], 'https://open.spotify.com/', [{ readyState: 4, paused: true, ended: false }]), false);
});

test('sleep timer: set, extend, change the action, cancel; and it survives a phone reconnect', async () => {
  const open = () => new Promise(res => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`); const q = []; ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'timer') q.push(m); }); ws.on('open', () => res({ ws, q })); });
  const wait = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 10)); return f(); };
  const a = await open(), last = c => c.q[c.q.length - 1];
  assert.ok(await wait(() => a.q.length)); assert.equal(last(a).left, 0);
  const tell = async (m, n = a.q.length) => { a.ws.send(JSON.stringify({ t: 'timer', ...m })); await wait(() => a.q.length > n); return last(a); };
  let s = await tell({ min: 30, action: 'pc' }); assert.ok(Math.abs(s.left - 30 * 60000) < 2000); assert.equal(s.action, 'pc');
  s = await tell({ add: 15 }); assert.ok(Math.abs(s.left - 45 * 60000) < 2000); assert.equal(s.action, 'pc');
  s = await tell({ min: 9999, action: 'evil' }); assert.ok(s.left <= 12 * 3600000); assert.equal(s.action, 'screen');
  const b = await open(); assert.ok(await wait(() => b.q.length)); assert.ok(b.q[0].left > 0);
  s = await tell({ min: 0 }); assert.equal(s.left, 0);
  a.ws.close(); b.ws.close();
});

test('mirror: only phones that ask get pictures, the newest one, and it stops with the last viewer', async () => {
  const browser = require('../src/server/lib/browser'), real = browser.setMirror; let cast = null;
  browser.setMirror = fn => { cast = fn; };
  const open = () => new Promise(res => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`), pics = []; ws.on('message', (d, bin) => { if (bin) pics.push(d.toString()); }); ws.on('open', () => res({ ws, pics })); });
  const wait = async f => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 10)); return !!f(); };
  try {
    const a = await open(), b = await open();
    a.ws.send('{"t":"mirror","a":"on"}'); assert.ok(await wait(() => cast));
    for (let i = 1; i <= 20; i++) cast(Buffer.from('p' + i));
    assert.ok(await wait(() => a.pics.includes('p20')), 'always ends on the newest picture');
    assert.equal(b.pics.length, 0);
    b.ws.send('{"t":"mirror","a":"on"}'); assert.ok(await wait(() => b.pics[0] === 'p20'), 'a late phone gets the current picture at once');
    a.ws.close(); await new Promise(r => setTimeout(r, 80)); assert.ok(cast, 'still one viewer');
    b.ws.close(); assert.ok(await wait(() => cast === null));
  } finally { browser.setMirror = real; }
});

test('accessibility: every sheet and TV dialog is a labelled dialog, and the remote can be zoomed', () => {
  const read = f => require('fs').readFileSync(require('path').join(__dirname, '../src/public', f), 'utf8');
  for (const [file, cls] of [['remote/index.html', 'sheet'], ['launcher/index.html', 'overlay']]) {
    const html = read(file), tags = html.match(new RegExp('<div class="' + cls + '[ "][^>]*>', 'g'));
    assert.ok(tags.length > 5);
    for (const t of tags) {
      assert.match(t, /role="dialog"/, t);
      assert.ok(html.includes('id="' + t.match(/aria-labelledby="(\w+)"/)[1] + '"'), t);
    }
  }
  assert.doesNotMatch(read('remote/index.html'), /user-scalable=no|maximum-scale/);
});
