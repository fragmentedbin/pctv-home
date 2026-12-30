// The "for you" rows on Home: what is saved, and the YouTube reader (Netflix's is in netflix-feed.js). When someone opens YouTube on the TV, its page loads their
// recommendations; pickVideos() runs inside that page (see yt-tv.js) and keeps only the first
// videos' id, title, channel and length. Nothing is requested from YouTube by PCTV Home itself.
const fs = require('fs');

const HOME_FEEDS = ['default', 'FEtopics', 'FEwhat_to_watch'];   // the ids YouTube's TV app uses for its home screen
const MAX = 20, MAX_AGE = 7 * 24 * 3600 * 1000;

/** Videos in a YouTube TV feed, in order. Self-contained: its source is injected into the page. */
function pickVideos(feed, max) {
  const out = [], seen = new Set();
  const text = t => !t ? '' : t.simpleText || (t.runs || []).map(r => r.text || '').join('');
  const add = t => {
    const ep = t.onSelectCommand && t.onSelectCommand.watchEndpoint, id = ep && ep.videoId;
    if (!id || seen.has(id) || (t.contentType && t.contentType !== 'TILE_CONTENT_TYPE_VIDEO')) return;  // playlists, channels, Shorts
    const md = (t.metadata && t.metadata.tileMetadataRenderer) || {}, title = text(md.title);
    if (!title) return;
    const line = md.lines && md.lines[0] && md.lines[0].lineRenderer, first = line && line.items && line.items[0] && line.items[0].lineItemRenderer;
    const head = (t.header && t.header.tileHeaderRenderer) || {};
    const time = (head.thumbnailOverlays || []).map(o => o.thumbnailOverlayTimeStatusRenderer).find(Boolean);
    seen.add(id); out.push({ id, title, by: text(first && first.text), len: text(time && time.text) });
  };
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || out.length >= max || depth > 40) return;
    for (const k of Object.keys(o)) {
      if (k === 'adSlotRenderer') continue;                       // ads
      if (k === 'tileRenderer') { if (out.length < max) add(o[k]); } else walk(o[k], depth + 1);
    }
  };
  walk(feed, 0);
  return out;
}

/** What the page sent, checked: any page could try to send something. */
const netflixPic = p => { try { const u = new URL(p); return u.protocol === 'https:' && /\.(nflxso|nflximg)\.(net|com)$/.test(u.hostname) && p.length < 600; } catch { return false; } };
function cleanVideos(list, site = 'youtube') {
  if (!Array.isArray(list)) return [];
  const s = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  if (site === 'netflix') return list.slice(0, MAX).filter(v => v && /^\d{4,12}$/.test(v.id) && s(v.title, 1) && netflixPic(v.pic)).map(v => ({ id: v.id, title: s(v.title, 140), pic: v.pic,
    ...(v.cont === true && { cont: true, ...(v.pct > 0 && v.pct <= 100 && { pct: Math.round(v.pct) }) }) }));
  return list.slice(0, MAX).filter(v => v && /^[\w-]{11}$/.test(v.id) && s(v.title, 1)).map(v => ({ id: v.id, title: s(v.title, 140), by: s(v.by, 60), len: s(v.len, 12) }));
}

/** One profile's saved row. */
function createFeed(file, site) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  return {
    /** The saved videos, or [] when there are none or they are a week old (signed out, or YouTube not used any more). */
    load(now = Date.now()) { const f = read(); return f && now - f.at < MAX_AGE ? cleanVideos(f.videos, site) : []; },
    /** Returns true when the row changed. */
    save(list, now = Date.now()) {
      const videos = cleanVideos(list, site), old = read();
      if (!videos.length) return false;
      fs.writeFileSync(file, JSON.stringify({ at: now, videos }));
      return JSON.stringify(old && old.videos) !== JSON.stringify(videos);
    },
    clear() { fs.rmSync(file, { force: true }); },
  };
}

module.exports = { HOME_FEEDS, MAX, pickVideos, cleanVideos, createFeed };
