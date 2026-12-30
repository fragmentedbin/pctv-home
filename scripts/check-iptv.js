// Tests every channel of a playlist the way the app plays it: playlist -> sub-playlist -> first video segment.
//   node scripts/check-iptv.js                 (the default playlist)
//   node scripts/check-iptv.js <url|file.m3u>  (another playlist)
// Writes iptv-report.json (why each channel failed) and iptv-working.m3u (only the channels that answered).
const fs = require('fs');
const { parseM3U, DEFAULT_SOURCE, UA } = require('../src/server/lib/iptv');
const { checkChannel } = require('../src/server/lib/iptv-health');

const src = process.argv[2] || DEFAULT_SOURCE;
const PARALLEL = 12;

(async () => {
  const text = /^https?:\/\//i.test(src) ? await (await fetch(src, { headers: { 'user-agent': UA } })).text() : fs.readFileSync(src, 'utf8');
  const channels = parseM3U(text);
  console.log(`${channels.length} channels from ${src}\nchecking…`);
  const results = new Array(channels.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < channels.length) {
      const i = next++;
      results[i] = { ...channels[i], ...(await checkChannel(channels[i], { ua: UA })) };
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
