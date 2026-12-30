// "YouTube for you" row. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const os = require('os'), fs = require('fs'), path = require('path');
const { pickVideos, cleanVideos, createFeed } = require('../src/server/lib/feed');
const { createServer } = require('../src/server');
const browser = require('../src/server/lib/browser');

const tile = (id, title, o = {}) => ({ tileRenderer: { contentType: o.type || 'TILE_CONTENT_TYPE_VIDEO', contentId: id,
  header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '4:05' } } }] } },
  metadata: { tileMetadataRenderer: { title: { simpleText: title }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { runs: [{ text: 'Some ' }, { text: 'channel' }] } } }] } }] } },
  onSelectCommand: o.cmd || { watchEndpoint: { videoId: id } } } });
const shelf = (...items) => ({ shelfRenderer: { content: { horizontalListRenderer: { items } } } });

test('videos are read in order; ads, Shorts, playlists and repeats are left out', () => {
  const feed = { contents: { tvBrowseRenderer: { content: { sectionListRenderer: { contents: [
    shelf({ adSlotRenderer: { x: tile('adadadadada', 'Ad') } }, tile('aaaaaaaaaaa', 'One'), tile('sssssssssss', 'Short', { cmd: { reelWatchEndpoint: { videoId: 'sssssssssss' } } })),
    shelf(tile('ppppppppppp', 'Mix', { type: 'TILE_CONTENT_TYPE_PLAYLIST' }), tile('aaaaaaaaaaa', 'One again'), tile('bbbbbbbbbbb', 'Two'), tile('ccccccccccc', 'Three'))] } } } } };
  assert.deepEqual(pickVideos(feed, 2), [{ id: 'aaaaaaaaaaa', title: 'One', by: 'Some channel', len: '4:05' }, { id: 'bbbbbbbbbbb', title: 'Two', by: 'Some channel', len: '4:05' }]);
  assert.equal(pickVideos(feed, 20).length, 3);
  for (const odd of [null, {}, [], 'x', { tileRenderer: {} }]) assert.deepEqual(pickVideos(odd, 5), []);
  new Function(require('../src/server/lib/yt-tv')({ version: '1' })); new Function(require('../src/server/lib/netflix-feed').script()); // the page scripts still parse
});

test('what a page sends is checked, and old rows expire', () => {
  assert.deepEqual(cleanVideos([{ id: '../../etc', title: 'x' }, { id: 'aaaaaaaaaaa' }, null, { id: 'aaaaaaaaaaa', title: ' a\n b ', by: 5 }]), [{ id: 'aaaaaaaaaaa', title: 'a b', by: '5', len: '' }]);
  assert.deepEqual(cleanVideos({ length: 3 }), []);
  const pic = 'https://occ-0-1.1.nflxso.net/a.jpg';
  assert.deepEqual(cleanVideos([{ id: '80100172', title: 'A', pic, pct: 900, cont: true }, { id: '80100173', title: 'B', pic: 'https://evil.example/a.nflxso.net' }, { id: 'x', title: 'C', pic }], 'netflix'), [{ id: '80100172', title: 'A', pic, cont: true }]);
  const f = createFeed(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-feed-')), 'youtube.json')), v = [{ id: 'aaaaaaaaaaa', title: 'One' }];
  assert.deepEqual(f.load(), []); assert.equal(f.save(v, 0), true); assert.equal(f.save(v, 1000), false); assert.equal(f.save([]), false);
  assert.equal(f.load(1000).length, 1); assert.equal(f.load(8 * 24 * 3600e3).length, 0);
});

test('the row belongs to one profile and hides when YouTube is locked, removed or turned off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-feed-')), PORT = 3987, base = `http://127.0.0.1:${PORT}`;
  const srv = createServer({ dataDir: dir, port: PORT, host: '127.0.0.1', noChannelCheck: true }); await srv.start();
  const all = async () => (await fetch(base + '/api/feed')).json(), get = async () => (await all()).youtube;
  const post = async (u, b, method = 'POST') => { const r = await fetch(base + u, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  const seen = d => browser.events.emit('feed', 'youtube', [{ id: 'aaaaaaaaaaa', title: 'One' }], d), mine = path.join(dir, 'browser-profile');
  const real = browser.open; let opened; browser.open = async (...a) => { opened = a; };
  try {
    seen(path.join(dir, 'profiles', 'x', 'browser-profile')); assert.equal((await get()).videos.length, 0, "another profile's window");
    seen(mine); assert.equal((await get()).videos.length, 1);
    assert.equal((await post('/api/feed/open', { site: 'youtube', id: 'zzzzzzzzzzz' })).status, 404);
    await post('/api/feed/open', { site: 'youtube', id: 'aaaaaaaaaaa' }); assert.match(opened[0], /youtube\.com\/tv.*#\/watch\?v=aaaaaaaaaaa$/); assert.equal(opened[2], true);
    const nf = [{ id: '80100172', title: 'Show', pic: 'https://occ-0-1.1.nflxso.net/a.jpg?r=1', cont: true, pct: 40 }, { id: '80057281', title: 'Film', pic: 'https://occ-0-1.1.nflxso.net/b.jpg' }];
    browser.events.emit('feed', 'netflix', nf, mine); browser.events.emit('feed', 'evil', nf, mine);
    assert.deepEqual((await all()).netflix.videos, nf); assert.equal((await get()).videos.length, 1, 'the rows are separate');
    await post('/api/feed/open', { site: 'netflix', id: '80100172' }); assert.deepEqual(opened, ['https://www.netflix.com/watch/80100172', false, true]);
    await post('/api/feed/open', { site: 'netflix', id: '80057281' }); assert.equal(opened[0], 'https://www.netflix.com/title/80057281');
    assert.equal((await post('/api/feed', { site: 'constructor', on: true })).status, 400);
    await post('/api/pin', { next: '4821' }); await post('/api/tiles/youtube/lock', { on: true, pin: '4821' });
    assert.equal((await get()).videos.length, 0, 'locked'); assert.equal((await post('/api/feed/open', { site: 'youtube', id: 'aaaaaaaaaaa' })).status, 404);
    await post('/api/tiles/youtube/lock', { on: false, pin: '4821' }); assert.equal((await get()).videos.length, 1);
    await post('/api/feed', { site: 'youtube', on: false }); assert.ok(!fs.existsSync(path.join(dir, 'youtube.json')), 'forgotten');
    seen(mine); assert.deepEqual(await get(), { on: false, videos: [] });
    await post('/api/feed', { site: 'youtube', on: true }); seen(mine); assert.equal((await get()).videos.length, 1);
    await post('/api/tiles/youtube', {}, 'DELETE'); assert.equal((await get()).videos.length, 0, 'YouTube removed from Home');
  } finally { browser.open = real; srv.stop(); }
});
