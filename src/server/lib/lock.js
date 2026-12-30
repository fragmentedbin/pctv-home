// Parental lock: one PIN for the household. Apps are locked by site, per profile, so the lock also covers
// links and searches that lead to that site, not only its tile. The PIN is stored as a salted hash.
const crypto = require('crypto');

const OPEN_FOR = 10 * 60 * 1000;        // after leaving an unlocked app, it stays open this long
const TRIES = 5, TRY_WINDOW = 60 * 1000;

const hash = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
const validPin = p => /^\d{4,8}$/.test(String(p ?? ''));

/** What a lock is about: the site (netflix.com), or the page for apps served by PCTV itself (/iptv). */
function lockKey(url) {
  try {
    const u = new URL(url);
    if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return u.pathname.length > 1 ? '/' + u.pathname.split('/')[1] : '';
    if (!/^https?:$/.test(u.protocol)) return '';
    if (/^[\d.]+$|:/.test(u.hostname)) return u.hostname;       // an IP address
    const p = u.hostname.split('.');                            // example.com, but shop.co.id and bbc.co.uk
    return p.slice(/^(co|com|net|org|ac|go|gov|or|web|sch|my|biz|edu|ne)$/.test(p[p.length - 2]) && p[p.length - 1].length === 2 ? -3 : -2).join('.');
  } catch { return ''; }
}

/**
 * @param {{ load: () => object|undefined, save: (v: object|undefined) => void }} store  where the hash lives
 */
function createLock(store, now = Date.now) {
  const open = new Map();                // key -> until
  let fails = [];
  const api = {
    enabled: () => !!store.load(),
    /** 'ok' | 'wrong' | 'wait' (too many wrong tries). Without a PIN everything is allowed. */
    check(pin) {
      const s = store.load(); if (!s) return 'ok';
      if (pin === undefined || pin === null || pin === '') return 'wrong';
      fails = fails.filter(t => now() - t < TRY_WINDOW);
      if (fails.length >= TRIES) return 'wait';
      const good = validPin(pin) && crypto.timingSafeEqual(Buffer.from(hash(pin, s.salt), 'hex'), Buffer.from(s.hash, 'hex'));
      if (good) fails = []; else fails.push(now());
      return good ? 'ok' : 'wrong';
    },
    set(pin) {
      open.clear();
      if (pin === null) return store.save(undefined);
      if (!validPin(pin)) throw new Error('The PIN must be 4 to 8 digits');
      const salt = crypto.randomBytes(16).toString('hex');
      store.save({ salt, hash: hash(pin, salt) });
    },
    unlock: key => { if (key) open.set(key, now() + OPEN_FOR); },
    isOpen: key => (open.get(key) || 0) > now(),
    /** The app is still on screen: keep it open. */
    touch: key => { if (api.isOpen(key)) api.unlock(key); },
    lockAll: () => open.clear(),
  };
  return api;
}

module.exports = { createLock, lockKey, validPin };
