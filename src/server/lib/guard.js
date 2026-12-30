// Stops ads that take over the TV: pages that send you to another site by themselves, and pop-up tabs.
// Only decides; browser.js does the blocking over DevTools. Anything stopped by mistake can be opened from the phone.

const TWO_PART = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'go', 'edu', 'or', 'ne', 'web', 'my']);
/** "a.b.example.co.id" -> "example.co.id" */
function siteOf(url) {
  let h; try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return ''; h = u.hostname; } catch { return ''; }
  if (/^[\d.]+$|:/.test(h)) return h;
  const p = h.split('.');
  return p.slice(p.length > 2 && p.at(-1).length === 2 && TWO_PART.has(p.at(-2)) ? -3 : -2).join('.');
}

// Big services: they move between their own addresses (sign-in, payment), and never throw you out to an ad.
const TRUSTED = new Set(['localhost', '127.0.0.1', 'youtube.com', 'google.com', 'netflix.com', 'spotify.com', 'disneyplus.com', 'go.com',
  'hotstar.com', 'twitch.tv', 'primevideo.com', 'amazon.com', 'max.com', 'hbomax.com', 'hulu.com', 'apple.com', 'paramountplus.com',
  'peacocktv.com', 'vidio.com', 'viu.com', 'iq.com', 'wetv.vip', 'crunchyroll.com', 'plex.tv', 'bilibili.tv', 'microsoft.com', 'bing.com']);
// Sign-in and payment pages a site may open, also as a pop-up window.
const SIGN_IN = ['accounts.google.com', 'accounts.youtube.com', 'appleid.apple.com', 'facebook.com', 'login.microsoftonline.com', 'login.live.com',
  'github.com', 'discord.com', 'api.twitter.com', 'x.com', 'firebaseapp.com', 'auth0.com', 'okta.com', 'paypal.com', 'stripe.com', 'midtrans.com', 'xendit.co'];
// Networks that only sell pop-ups and forced redirects. Their scripts aren't loaded at all.
const AD_NETWORKS = ['popads.net', 'popcash.net', 'propellerads.com', 'propeller-tracking.com', 'adsterra.com', 'adsterranet.com', 'onclickads.net',
  'onclkds.com', 'onclicka.com', 'exoclick.com', 'exosrv.com', 'exdynsrv.com', 'juicyads.com', 'hilltopads.net', 'hilltopads.com', 'clickadu.com',
  'clickaine.com', 'popmyads.com', 'poptm.com', 'admaven.com', 'ad-maven.com', 'trafficjunky.net', 'trafficstars.com', 'tsyndicate.com',
  'monetag.com', 'adcash.com', 'revenuehits.com', 'galaksion.com', 'evadav.com', 'richads.com', 'zeropark.com', 'highperformanceformat.com',
  'profitableratecpm.com', 'effectiveratecpm.com', 'highcpmgate.com', 'mgid.com'];

const hostIn = (url, list) => { try { const h = new URL(url).hostname; return list.some(d => h === d || h.endsWith('.' + d)); } catch { return false; } };
const bare = url => String(url).split('#')[0];
const isSignIn = url => hostIn(url, SIGN_IN);
const isAdNetwork = url => hostIn(url, AD_NETWORKS);
const isTrusted = url => TRUSTED.has(siteOf(url));

/**
 * May the page at `from` take the screen to `to`?
 * known: sites of the user's own apps and pages already visited; link: the address of a real link just
 * pressed; post: a submitted form (payments and sign-ins do this).
 */
function mayGo({ from, to, known, link, post }) {
  if (isTrusted(from) || !siteOf(from)) return true;
  if (isAdNetwork(to)) return false;
  const site = siteOf(to);
  return !site || site === siteOf(from) || known.has(site) || isSignIn(to) || isSignIn(from) || !!post || (!!link && link === bare(to));
}

// In the page: report the address of a link the person really pressed. An invisible sheet over the page
// (the usual ad trick) and clicks made by a script don't count.
const LINK_SCRIPT = `(() => {
  if (window.__pctvLinks) return; window.__pctvLinks = true;
  const tell = e => {
    if (!e.isTrusted || !window.__tvLink) return;
    const a = e.composedPath().find(n => n.tagName === 'A' && n.href);
    if (!a || !/^https?:/.test(a.href)) return;
    const r = a.getBoundingClientRect(), empty = !a.textContent.trim() && !a.querySelector('img,svg,video,picture,canvas');
    let faint = false;
    for (let n = a; n && n.nodeType === 1; n = n.parentElement) if (+getComputedStyle(n).opacity < .15) faint = true;
    if (faint || (empty && r.width * r.height > innerWidth * innerHeight * .15)) return;
    window.__tvLink(a.href);
  };
  addEventListener('click', tell, true); addEventListener('auxclick', tell, true);
})();`;

// What DevTools should hold for us: every page load, and anything from the pop-up networks.
const PATTERNS = [{ urlPattern: '*', resourceType: 'Document' },
  ...AD_NETWORKS.flatMap(d => [{ urlPattern: `*://${d}/*` }, { urlPattern: `*://*.${d}/*` }])];

module.exports = { siteOf, bare, isSignIn, isAdNetwork, isTrusted, mayGo, LINK_SCRIPT, PATTERNS };
