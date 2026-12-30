const test = require('node:test');
const assert = require('node:assert/strict');
const { siteOf, mayGo } = require('../src/server/lib/guard');
const go = (to, o = {}) => mayGo({ from: 'https://movies.example/watch', to, known: new Set(['myapp.com']), ...o });

test('the site of an address', () => {
  assert.equal(siteOf('https://a.b.example.com/x'), 'example.com');
  assert.equal(siteOf('https://www.toko.co.id/'), 'toko.co.id');
  assert.notEqual(siteOf('https://good.co.id'), siteOf('https://ads.co.id'));
  assert.equal(siteOf('http://192.168.1.5:8096/web'), '192.168.1.5');
  assert.equal(siteOf('about:blank'), '');
});

test('a page cannot send the TV to another site by itself', () => {
  assert.equal(go('https://win-a-phone.xyz/'), false);
  assert.equal(go('https://cdn.movies.example/next'), true);   // same site
});

test('what still works: real links, sign-in, payments, own apps, trusted services', () => {
  const other = 'https://other.org/page';
  assert.equal(go(other + '#part', { link: other }), true);
  assert.equal(go('https://win-a-phone.xyz/', { link: other }), false); // pressed one link, sent somewhere else
  assert.equal(go('https://accounts.google.com/o/oauth2'), true);
  assert.equal(go(other, { from: 'https://accounts.google.com/' }), true);
  assert.equal(go(other, { post: true }), true);
  assert.equal(go('https://www.myapp.com/'), true);
  assert.equal(go(other, { from: 'https://www.google.com/search?q=x' }), true);
  assert.equal(go(other, { from: 'http://localhost:3000/' }), true);
});

test('pop-up networks are refused even behind a real link', () => {
  const ad = 'https://a.popads.net/x';
  assert.equal(go(ad, { link: ad }), false);
  assert.equal(go(ad, { post: true }), false);
});
