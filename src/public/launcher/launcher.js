(() => {
  const $ = s => document.querySelector(s);
  const row = $('#tiles');
  const addDlg = $('#addDlg');
  const delDlg = $('#delDlg');
  const screenDlg = $('#screenDlg');
  const optDlg = $('#optDlg');
  const whoDlg = $('#whoDlg');
  const pinDlg = $('#pinDlg');
  const DEFAULT_COLOR = '#2b2f3a';
  const COLORS = [DEFAULT_COLOR, '#1db954', '#e50914', '#1f80e0', '#7b2cbf', '#ff6d00', '#00897b', '#c2185b'];

  let tiles = [];
  let saverOn = false;   // the screensaver is showing: background work pauses
  let focused = null;
  let lastMainFocus = 0;
  let pendingDelete = null;
  let optTile = null;    // tile whose options are open
  let movingId = null;   // tile being moved with ← →
  let addColor = COLORS[0];
  const look = {}; // per tile id: { icon: url|null, plate: bool, accent, color }

  // ---------- clock ----------
  function tick() {
    if (saverOn) return;
    const d = new Date();
    $('#clock').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#date').textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }
  tick(); setInterval(tick, 10000);

  // ---------- helpers ----------
  const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
  const initials = name => (name.trim().match(/\S/g) || ['?']).slice(0, 1).join('').toUpperCase();

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // Average of the vivid pixels of an icon (same-origin, so canvas is readable).
  function dominantColor(img) {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, 24, 24);
      const d = g.getImageData(0, 0, 24, 24).data;
      let r = 0, gr = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [R, G, B, A] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        const max = Math.max(R, G, B), min = Math.min(R, G, B);
        if (A < 128 || max - min < 40 || max < 50) continue; // skip transparent / grey / dark
        r += R; gr += G; b += B; n++;
      }
      if (!n) return null;
      const hex = v => Math.round(v / n).toString(16).padStart(2, '0');
      return `#${hex(r)}${hex(gr)}${hex(b)}`;
    } catch { return null; }
  }

  // ---------- data ----------
  async function loadTiles(announce) {
    const prev = tiles.map(t => t.id);
    tiles = await (await fetch('/api/tiles')).json();
    render();
    if (announce) {
      const added = tiles.find(t => !prev.includes(t.id));
      if (added) toast(`“${added.name}” added to Home`);
    }
  }
  async function loadInfo() {
    try {
      const info = await (await fetch('/api/info')).json();
      $('#remoteUrl').textContent = info.remoteUrl.replace(/\?k=.*/, '');
    } catch {}
  }

  function iconNode(t, big) {
    const L = look[t.id];
    if (L && L.icon) {
      const img = new Image();
      img.src = L.icon; img.className = 'icon' + (L.plate && !big ? ' plate' : ''); img.alt = '';
      return img;
    }
    const m = document.createElement('div');
    m.className = 'mono'; m.textContent = initials(t.name);
    return m;
  }

  function applyLook(el, t) {
    const L = look[t.id] || {};
    el.style.setProperty('--c', L.color || t.color || '#1f232c');
    el.style.setProperty('--a', L.accent || t.accent || t.color || '#5f6b80');
  }

  function buildTile(t, i) {
    const el = document.createElement('div');
    el.className = 'tile focusable';
    el.tabIndex = -1;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', t.name + (t.locked ? ', asks for the PIN' : ''));
    el.dataset.index = i;
    const card = document.createElement('div');
    card.className = 'card';
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = t.name;
    el.append(card, label);
    applyLook(el, t);

    const paint = () => { card.replaceChildren(iconNode(t)); applyLook(el, t); };
    if (look[t.id]) paint();
    else {
      // first time: try the cached app icon from the server
      look[t.id] = { icon: null };
      paint();
      const img = new Image();
      img.onload = () => {
        const custom = !t.accent && (!t.color || t.color === DEFAULT_COLOR);
        const dom = dominantColor(img);
        look[t.id] = {
          icon: img.src,
          plate: img.naturalWidth < 96,
          accent: custom && dom ? dom : undefined,
          color: custom && dom ? `color-mix(in srgb, ${dom} 28%, #121419)` : undefined,
        };
        paint();
        if (focused === el) updateAmbient(el);
      };
      img.src = `/api/icon/${t.id}`;
    }
    if (t.id === movingId) el.classList.add('moving');
    if (t.locked) el.classList.add('locked');
    el.addEventListener('click', () => (movingId ? endMove() : openTile(t)));
    el.addEventListener('contextmenu', e => { e.preventDefault(); openOptions(t); });
    return el;
  }

  function render() {
    row.replaceChildren(...tiles.map(buildTile));
    const add = document.createElement('div');
    add.className = 'tile add focusable';
    add.tabIndex = -1;
    add.setAttribute('role', 'button'); add.setAttribute('aria-label', 'Add app');
    add.innerHTML = '<div class="card"><div class="add-inner"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add app</div></div><div class="label">Add app</div>';
    add.addEventListener('click', openAdd);
    row.appendChild(add);
    $('#rowCount').textContent = `${tiles.length} app${tiles.length === 1 ? '' : 's'}`;
    const items = layerItems();
    if (!lastMainFocus) lastMainFocus = items.findIndex(x => x.classList.contains('tile'));
    setFocus(items[Math.min(lastMainFocus, items.length - 1)]);
  }

  // ---------- YouTube / Netflix for you ----------
  // What each app recommended last time it was open here (see lib/feed.js on the server).
  const sites = [...document.querySelectorAll('.sect[data-site]')].map(box => ({ site: box.dataset.site, box, row: box.querySelector('.row'), title: box.querySelector('h2').textContent, videos: [] }));
  const videoOf = el => { const s = sites.find(x => x.site === el?.dataset.site); const v = s?.videos.find(x => x.id === el.dataset.video); return v && { ...v, site: s.site, row: s.title }; };
  function thumb(site, v) {
    const img = new Image();
    img.alt = ''; img.referrerPolicy = 'no-referrer';
    if (site === 'netflix') {
      img.onerror = () => { const b = document.createElement('b'); b.className = 'no-pic'; b.textContent = v.title; img.replaceWith(b); };
      img.src = v.pic; return img;
    }
    const small = () => { img.onload = img.onerror = null; img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`; };
    img.onload = () => { if (img.naturalWidth < 200) small(); };   // older videos have no large picture: YouTube sends a grey stub
    img.onerror = small;
    img.src = `https://i.ytimg.com/vi/${v.id}/hq720.jpg`;
    return img;
  }
  const videoMeta = v => [v.by, v.len, v.cont && (v.pct ? `Continue watching · ${v.pct}% watched` : 'Continue watching')].filter(Boolean).join(' · ');
  function buildVideo(site, v) {
    const el = document.createElement('div');
    el.className = 'tile vid focusable'; el.tabIndex = -1; el.dataset.video = v.id; el.dataset.site = site;
    el.setAttribute('role', 'button'); el.setAttribute('aria-label', [v.title, videoMeta(v)].filter(Boolean).join(', '));
    const card = document.createElement('div'); card.className = 'card'; card.append(thumb(site, v));
    if (v.len) { const s = document.createElement('span'); s.className = 'len'; s.textContent = v.len; card.append(s); }
    if (v.pct) { const s = document.createElement('span'); s.className = 'seen'; s.style.setProperty('--w', v.pct + '%'); card.append(s); }
    const label = document.createElement('div'); label.className = 'label'; label.textContent = v.title;
    el.append(card, label);
    el.addEventListener('click', () => openVideo(site, v));
    return el;
  }
  async function loadFeed() {
    let all;
    try { all = await (await fetch('/api/feed')).json(); } catch { return; }
    for (const s of sites) {
      const next = all[s.site]?.videos || [];
      if (JSON.stringify(next) === JSON.stringify(s.videos)) continue;
      const at = s.row.contains(focused) ? focused.dataset.video : null;
      s.videos = next;
      s.row.replaceChildren(...next.map(v => buildVideo(s.site, v)));
      s.box.hidden = !next.length;
      if (at) setFocus([...s.row.children].find(e => e.dataset.video === at) || s.row.firstChild || row.firstChild);
    }
    const n = sites.filter(s => s.videos.length).length;
    document.body.classList.toggle('has-feed', n > 0);
    document.body.classList.toggle('has-feeds', n > 1);
    slideRows();
  }
  // Two rows fit on the screen. With three, the last one peeks in from below, and moving to it slides them all up.
  function slideRows() {
    const all = [...document.querySelectorAll('.sect:not([hidden])')], at = Math.max(0, all.indexOf(focused?.closest('.sect')));
    const first = Math.max(0, at - 1);
    all.forEach((s, i) => s.classList.toggle('away', i < first));
    $('#rows').style.transform = first ? `translateY(-${all[first].offsetTop - all[0].offsetTop}px)` : '';
  }
  addEventListener('resize', slideRows);
  async function openVideo(site, v) {
    const t = tiles.find(x => x.id === site);
    if (t) showSplash(t);
    try {
      const r = await (await post('/api/feed/open', { site, id: v.id })).json();
      if (r.url) location.href = r.url;
      else if (!r.ok) { $('#splash').hidden = true; toast(r.error); loadFeed(); }
    } catch { $('#splash').hidden = true; toast('Could not open it'); }
  }

  // ---------- ambient backdrop + hero ----------
  Pattern.start($('.backdrop'));
  let bdFront = $('#bdA'), bdBack = $('#bdB'), ambientT = null, heroKey = null;
  function updateAmbient(el) {
    clearTimeout(ambientT);
    ambientT = setTimeout(() => {
      const i = el.dataset.index;
      const t = i !== undefined ? tiles[+i] : null;
      const L = t ? (look[t.id] || {}) : {};
      const a = t ? (L.accent || t.accent || t.color) : el.dataset.video ? '#7a1f2e' : '#3b4a66';
      const c = t ? (L.color || t.color) : '#12151c';
      bdBack.style.setProperty('--a', a);
      bdBack.style.setProperty('--c', c);
      bdBack.querySelector('.bd-logo').src = (t && L.icon) || '';
      document.documentElement.style.setProperty('--seed-2', a); // the pattern picks up the app's colour
      bdBack.classList.add('show'); bdFront.classList.remove('show');
      [bdFront, bdBack] = [bdBack, bdFront];
    }, 90);

    const i = el.dataset.index;
    const t = i !== undefined ? tiles[+i] : null;
    const v = videoOf(el);
    const key = t ? t.id : v ? v.site + ':' + v.id : 'add';
    if (key === heroKey) return;
    heroKey = key;
    const hero = $('#hero');
    hero.classList.toggle('on-video', !!v);
    hero.classList.remove('swap'); void hero.offsetWidth; hero.classList.add('swap');
    if (t) {
      $('#heroKicker').textContent = t.builtin ? 'Streaming' : 'Pinned app';
      $('#heroTitle').textContent = t.name;
      const meta = [`<span>${host(t.url)}</span>`];
      if (t.tv) meta.push('<i class="sep"></i><span class="badge">TV mode</span>');
      if (!t.builtin) meta.push('<i class="sep"></i><span>Press <kbd>Del</kbd> to remove</span>');
      $('#heroMeta').innerHTML = meta.join('');
      $('#heroCta').innerHTML = '<kbd>OK</kbd><span>to open</span><span class="cta-sep"></span><kbd>Hold OK</kbd><span>for options</span>';
    } else if (v) {
      $('#heroKicker').textContent = v.row;
      $('#heroTitle').textContent = v.title;
      $('#heroMeta').textContent = videoMeta(v);
      $('#heroCta').innerHTML = '<kbd>OK</kbd><span>to watch</span>';
    } else {
      $('#heroKicker').textContent = 'Customize';
      $('#heroTitle').textContent = 'Add an app';
      $('#heroMeta').textContent = 'Pin any website to your Home screen';
      $('#heroCta').innerHTML = '<kbd>OK</kbd><span>to add</span>';
    }
  }

  // ---------- focus / spatial navigation ----------
  const activeLayer = () => (!pinDlg.hidden ? pinDlg : !whoDlg.hidden ? whoDlg : !addDlg.hidden ? addDlg : !delDlg.hidden ? delDlg : !screenDlg.hidden ? screenDlg : !optDlg.hidden ? optDlg : $('#main'));
  const visible = el => el.getClientRects().length > 0; // hidden chips must not steal the focus
  const layerItems = () => activeLayer() === $('#main')
    ? [...document.querySelectorAll('.top .focusable'), ...document.querySelectorAll('#np:not([hidden]) .focusable'), ...$('#main').querySelectorAll('.focusable')].filter(visible)
    : [...activeLayer().querySelectorAll('.focusable')];

  function setFocus(el) {
    if (!el) return;
    if (focused) focused.classList.remove('focused');
    focused = el;
    el.classList.add('focused');
    el.focus({ preventScroll: true });
    const row = el.closest('.row');
    for (const r of document.querySelectorAll('.row')) r.classList.toggle('has-focus', r === row);
    if (row) {
      const r = el.getBoundingClientRect(), rr = row.getBoundingClientRect();
      const pad = rr.width * 0.12;
      if (r.right > rr.right - pad) row.scrollLeft += r.right - (rr.right - pad);
      else if (r.left < rr.left + pad) row.scrollLeft -= (rr.left + pad) - r.left;
      updateAmbient(el);
      Pattern.lean((r.left + r.width / 2) / innerWidth, (r.top + r.height / 2) / innerHeight);
    }
    if (activeLayer() === $('#main')) slideRows();
    if (activeLayer() === $('#main')) lastMainFocus = Math.max(0, layerItems().indexOf(el));
  }

  function move(dir) {
    const items = layerItems();
    if (!focused || !items.includes(focused)) return setFocus(items[0]);
    const a = focused.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const inRow = focused.closest('.row'), sideways = dir === 'ArrowLeft' || dir === 'ArrowRight';
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === focused || (sideways && inRow && el.closest('.row') !== inRow)) continue; // ← → stay in the row
      const b = el.getBoundingClientRect();
      const dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
      const ok = dir === 'ArrowRight' ? dx > 4 : dir === 'ArrowLeft' ? dx < -4 : dir === 'ArrowDown' ? dy > 4 : dy < -4;
      if (!ok) continue;
      const horiz = dir === 'ArrowLeft' || dir === 'ArrowRight';
      const score = Math.abs(horiz ? dx : dy) + Math.abs(horiz ? dy : dx) * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (!best && sideways) {
      best = items[items.indexOf(focused) + (dir === 'ArrowRight' ? 1 : -1)];
      if (inRow && best?.closest('.row') !== inRow) best = null;
    }
    if (best) setFocus(best);
  }

  // pointer auto-hide on the launcher itself (works without the DevTools hook)
  let idleT = null;
  const idle = on => document.documentElement.classList.toggle('idle', on);
  const wakePointer = () => { idle(false); clearTimeout(idleT); idleT = setTimeout(() => idle(true), 3000); };
  document.addEventListener('mousemove', wakePointer, true);
  document.addEventListener('keydown', () => idle(true), true);
  idleT = setTimeout(() => idle(true), 3000);

  // hovering with the mouse / phone touchpad also focuses (and changes the backdrop)
  document.addEventListener('mousemove', e => {
    const el = e.target.closest?.('.focusable');
    if (el && el !== focused && layerItems().includes(el)) setFocus(el);
  });

  // ---------- actions ----------
  function showSplash(t) {
    const s = $('#splash');
    const L = look[t.id] || {};
    s.style.setProperty('--a', L.accent || t.accent || t.color);
    $('#splashIcon').replaceChildren(iconNode(t, true));
    $('#splashName').textContent = `Opening ${t.name}`;
    s.hidden = false;
    clearTimeout(showSplash.t);
    showSplash.t = setTimeout(() => (s.hidden = true), 8000);
  }
  async function openTile(t) {
    if (!t.locked) showSplash(t);
    try {
      const r = await withPin(`Open ${t.name}`, pin => { if (pin) showSplash(t); return post('/api/open', { id: t.id, pin }); });
      if (!r) return;
      if (!r.ok) location.href = r.url || t.url; // no DevTools connection: plain navigation
    } catch { location.href = t.url; }
  }

  function openAdd() {
    $('#fName').value = ''; $('#fUrl').value = ''; $('#fTv').checked = false; $('#fTvWrap').setAttribute('aria-checked', 'false');
    addColor = COLORS[0]; renderSwatches();
    addDlg.hidden = false;
    setFocus($('#fName'));
  }
  function renderSwatches() {
    const box = $('#swatches');
    box.replaceChildren(...COLORS.map(c => {
      const s = document.createElement('div');
      s.className = 'swatch focusable' + (c === addColor ? ' sel' : '');
      s.tabIndex = -1;
      s.setAttribute('role', 'button'); s.setAttribute('aria-pressed', c === addColor);
      s.style.background = c;
      s.dataset.color = c;
      s.setAttribute('aria-label', c === DEFAULT_COLOR ? 'Auto (from icon)' : c); // aria-label: no hover tooltip
      s.addEventListener('click', () => { addColor = c; box.querySelectorAll('.swatch').forEach(x => { x.classList.toggle('sel', x.dataset.color === c); x.setAttribute('aria-pressed', x.dataset.color === c); }); });
      return s;
    }));
  }
  async function saveAdd() {
    const url = $('#fUrl').value.trim();
    if (!url) return setFocus($('#fUrl'));
    const r = await fetch('/api/tiles', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#fName').value, url, color: addColor, tv: $('#fTv').checked }),
    });
    if (!r.ok) { toast('Type a web address or something to search'); return setFocus($('#fUrl')); }
    closeDialogs();
    lastMainFocus = document.querySelectorAll('.top .focusable').length + tiles.length; // the new tile
    await loadTiles();
    toast('App added');
  }
  // ---------- app options: open / move / remove ----------
  function openOptions(t) {
    if (!t || movingId) return;
    optTile = t;
    $('#optTitle').textContent = t.name;
    $('#optLockText').textContent = t.locked ? 'Remove the lock' : 'Lock with PIN';
    $('#optLockSub').textContent = t.locked ? 'Opens without the PIN again' : 'Ask for the PIN before it opens';
    optDlg.hidden = false;
    setFocus($('#optOpen'));
  }
  $('#optLock').addEventListener('click', async () => {
    const t = optTile; if (!t) return;
    closeDialogs();
    const r = await withPin(t.locked ? `Unlock ${t.name}` : `Lock ${t.name}`, pin => post(`/api/tiles/${t.id}/lock`, { on: !t.locked, pin }));
    if (r) toast(r.ok ? (t.locked ? `“${t.name}” opens without the PIN` : `“${t.name}” now needs the PIN`) : r.nopin ? 'Set a PIN on the phone first: ⏻ → Profiles' : r.error);
  });

  // ---------- PIN ----------
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  let pinDone = null, pinText = '';
  /** Run a request; when the server asks for the PIN, ask for it and try again. Null = the person cancelled. */
  async function withPin(title, run) {
    let res = await run();
    let j = await res.json();
    while (j.pin) {
      $('#splash').hidden = true;
      const pin = await askPin(title, j.wrong || res.status === 429 ? j.error : '');
      if (!pin) return null;
      res = await run(pin); j = await res.json();
    }
    return j;
  }
  function drawPin() {
    $('#pinDots').textContent = '●'.repeat(pinText.length) + '○'.repeat(Math.max(0, 4 - pinText.length));
    $('#pinDots').setAttribute('aria-label', pinText.length + ' digits entered');
  }
  function pinKey(k) {
    if (k === 'ok') { if (pinText.length >= 4) return endPin(pinText); $('#pinMsg').textContent = 'The PIN has at least 4 digits'; return; }
    $('#pinMsg').textContent = '';
    if (k === 'del') pinText = pinText.slice(0, -1); else if (pinText.length < 8) pinText += k;
    drawPin();
  }
  function endPin(v) { const f = pinDone; pinDone = null; pinDlg.hidden = true; closeDialogs(); f?.(v); }
  function askPin(title, msg) {
    pinText = ''; $('#pinTitle').textContent = title; $('#pinMsg').textContent = msg; drawPin();
    $('#pinPad').replaceChildren(...['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map(k => {
      const b = document.createElement('button'); b.className = 'focusable' + (k === 'ok' ? ' primary' : ''); b.textContent = k === 'del' ? '⌫' : k === 'ok' ? 'OK' : k; if (k === 'del') b.setAttribute('aria-label', 'Delete');
      b.addEventListener('click', () => pinKey(k)); return b;
    }));
    pinDlg.hidden = false;
    setFocus($('#pinPad').children[4]);          // 5: the middle, so every digit is close
    return new Promise(done => { pinDone = done; });
  }
  $('#pinCancel').addEventListener('click', () => endPin(null));

  // ---------- profiles ----------
  let who = { active: '', profiles: [] };
  function renderWho(m) {
    who = m;
    const me = m.profiles.find(p => p.id === m.active) || {};
    $('#whoText').textContent = me.name || 'Profile'; $('#whoDot').style.background = me.color || '';
    setSeed(me.color);
  }
  async function openWho() {
    try { renderWho(await (await fetch('/api/profiles')).json()); } catch {}
    $('#whoList').replaceChildren(...who.profiles.map(p => {
      const b = document.createElement('button'); b.className = 'who-opt focusable' + (p.id === who.active ? ' now' : '');
      b.innerHTML = '<i></i><b></b><small></small>';
      const face = b.querySelector('i'); face.textContent = initials(p.name); face.style.background = p.color;
      b.querySelector('b').textContent = p.name; b.querySelector('small').textContent = p.id === who.active ? 'Watching now' : p.ask ? 'PIN' : '';
      b.addEventListener('click', async () => {
        closeDialogs();
        if (p.id === who.active && !document.body.classList.contains('incognito')) return;
        try { // the browser restarts with that profile, so this page usually goes away before the reply
          const r = await withPin(`Open ${p.name}'s profile`, pin => post('/api/profiles/switch', { id: p.id, pin }));
          if (r && !r.ok) toast(r.error);
        } catch {}
      });
      return b;
    }));
    whoDlg.hidden = false;
    setFocus($('#whoList').querySelector('.now') || $('#whoList').firstChild);
  }
  $('#whoBtn').addEventListener('click', openWho);
  $('#whoCancel').addEventListener('click', closeDialogs);

  function focusedTile() {
    const i = focused?.dataset.index;
    return i !== undefined && focused.classList.contains('tile') ? tiles[+i] : null;
  }
  function startMove(t) {
    optDlg.hidden = true;
    movingId = t.id;
    document.body.classList.add('moving-mode');
    render();
    setFocus(row.querySelector('.tile.moving'));
    toast('Use ← → to move it, OK when done');
  }
  function shiftMoving(dir) {
    const from = tiles.findIndex(t => t.id === movingId);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= tiles.length) return;
    const [t] = tiles.splice(from, 1); tiles.splice(to, 0, t);
    render();
    setFocus(row.querySelector('.tile.moving'));
    fetch(`/api/tiles/${t.id}/move`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) });
  }
  function endMove() {
    if (!movingId) return;
    movingId = null;
    document.body.classList.remove('moving-mode');
    row.querySelector('.tile.moving')?.classList.remove('moving');
    toast('Saved');
  }
  $('#optOpen').addEventListener('click', () => { const t = optTile; closeDialogs(); if (t) openTile(t); });
  $('#optMove').addEventListener('click', () => optTile && startMove(optTile));
  $('#optRemove').addEventListener('click', () => { const t = optTile; optDlg.hidden = true; askDelete(t); });
  $('#optCancel').addEventListener('click', closeDialogs);

  $('#addOpen').addEventListener('click', async () => {
    const url = $('#fUrl').value.trim();
    if (!url) return setFocus($('#fUrl'));
    const tv = $('#fTv').checked;
    const j = await withPin('Open this site', pin => post('/api/open-url', { url, tv, pin })).catch(() => ({ error: 1 }));
    if (!j) return;
    if (j.error) { toast('Type a web address or something to search'); return setFocus($('#fUrl')); }
    closeDialogs();
    if (!j.ok) location.href = j.url; // no DevTools connection: plain navigation
  });

  function askDelete(t) {
    if (!t) return;
    pendingDelete = t;
    $('#delTitle').textContent = `Remove “${t.name}”?`;
    delDlg.hidden = false;
    setFocus($('#delNo'));
  }
  async function confirmDelete() {
    const name = pendingDelete?.name;
    if (pendingDelete) await fetch('/api/tiles/' + pendingDelete.id, { method: 'DELETE' });
    pendingDelete = null;
    closeDialogs();
    await loadTiles();
    if (name) toast(`“${name}” removed`);
  }
  function closeDialogs() {
    addDlg.hidden = true; delDlg.hidden = true; screenDlg.hidden = true; optDlg.hidden = true; whoDlg.hidden = true;
    if (!pinDlg.hidden) return endPin(null);
    const items = layerItems();
    setFocus(items[Math.min(lastMainFocus, items.length - 1)]);
  }

  // ---------- screen picker (2+ displays) ----------
  let displays = [];
  async function loadDisplays() {
    if (saverOn) return;
    try { displays = await (await fetch('/api/displays')).json(); } catch { displays = []; }
    const btn = $('#screenBtn');
    btn.hidden = displays.length < 2;
    const cur = displays.find(d => d.current);
    if (cur) $('#screenBtnText').textContent = cur.name;
  }
  function openScreens() {
    const icon = d => d.internal
      ? '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/></svg>'
      : '<svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M9 21h6M12 17v4"/></svg>';
    $('#screenList').replaceChildren(...displays.map(d => {
      const b = document.createElement('button');
      b.className = 'screen-opt focusable';
      b.innerHTML = `${icon(d)}<span><b></b><small>${d.width} × ${d.height}${d.primary ? ' · main display' : ''}</small></span>${d.current ? '<span class="tag">Now</span>' : ''}`;
      b.querySelector('b').textContent = d.name;
      b.addEventListener('click', () => moveTo(d));
      return b;
    }));
    screenDlg.hidden = false;
    const items = [...screenDlg.querySelectorAll('.screen-opt')];
    setFocus(items.find((_, i) => displays[i].current) || items[0]);
  }
  async function moveTo(d) {
    closeDialogs();
    if (d.current) return;
    toast(`Moving TV Home to ${d.name}…`);
    try {
      const r = await (await fetch('/api/displays', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id }) })).json();
      if (r.error) toast(r.error);
    } catch {}
  }
  $('#screenBtn').addEventListener('click', openScreens);
  $('#screenCancel').addEventListener('click', closeDialogs);
  loadDisplays(); setInterval(loadDisplays, 5000);

  $('#restartBtn').addEventListener('click', async () => {
    toast('Restarting launcher…');
    try {
      const r = await (await fetch('/api/sys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 'restart-app' }) })).json();
      if (!r.ok) toast(r.msg);
    } catch {}
  });

  // ---------- incognito ----------
  function setIncognito(on) {
    document.body.classList.toggle('incognito', !!on);
    $('#incogBtn').dataset.state = on ? 'on' : 'off';
    $('#incogText').textContent = on ? 'Exit incognito' : 'Incognito';
  }
  $('#incogBtn').addEventListener('click', async () => {
    const on = $('#incogBtn').dataset.state !== 'on';
    toast(on ? 'Starting incognito… nothing will be saved' : 'Leaving incognito…');
    try { // the browser restarts, so this page usually goes away before the reply
      await fetch('/api/sys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: on ? 'incognito-on' : 'incognito-off' }) });
    } catch {}
  });

  // ---------- PC status: Wi-Fi + battery ----------
  const pingClass = ms => ms == null ? 'bad' : ms < 40 ? 'good' : ms < 100 ? 'ok' : 'bad';
  function wifiIcon(signal) {
    const lvl = signal == null ? 3 : signal >= 70 ? 3 : signal >= 45 ? 2 : signal >= 20 ? 1 : 0;
    return `<svg class="wifi-ico" viewBox="0 0 24 24"><path class="bar ${lvl >= 3 ? 'on' : ''}" d="M2.5 9a14 14 0 0119 0"/><path class="bar ${lvl >= 2 ? 'on' : ''}" d="M5.5 12.5a9.5 9.5 0 0113 0"/><path class="bar ${lvl >= 1 ? 'on' : ''}" d="M8.6 16a5 5 0 016.8 0"/><circle cx="12" cy="19.3" r="1.2" fill="currentColor" stroke="none"/></svg>`;
  }
  function batIcon(pct, charging) {
    const w = Math.max(1.5, 15 * (pct || 0) / 100);
    return `<svg class="bat-ico" viewBox="0 0 26 18"><rect x="1" y="2" width="20" height="14" rx="3"/><path d="M23.5 7v4"/><rect class="lvl" x="3.5" y="4.5" width="${w}" height="9" rx="1.2"/>${charging ? '<path d="M12.5 3.5l-3 6h3l-1.5 5 4-6.5h-3l1.5-4.5z" fill="#0a0b0f" stroke="none"/>' : ''}</svg>`;
  }
  function renderStats(st) {
    if (saverOn) return; // nobody is looking; the next update after waking redraws it
    const n = st.net || {}, b = st.battery || {};
    const nc = $('#netChip');
    nc.hidden = false;
    const ping = st.pingInternet;
    if (n.type === 'none') nc.innerHTML = `${wifiIcon(0)}<b>Offline</b>`;
    else {
      const name = n.type === 'wifi' ? (n.ssid || 'Wi-Fi') : 'Ethernet';
      nc.innerHTML = `${n.type === 'wifi' ? wifiIcon(n.signal) : '<svg viewBox="0 0 24 24"><rect x="4" y="9" width="16" height="10" rx="2"/><path d="M8 9V5h8v4M9 13v2M12 13v2M15 13v2"/></svg>'}<span class="ping ${pingClass(ping)}">${ping == null ? '—' : ping + ' ms'}</span>`;
    }
    nc.setAttribute('role', 'img'); nc.setAttribute('aria-label', n.type === 'none' ? 'Offline' : `${n.type === 'wifi' ? n.ssid || 'Wi-Fi' : 'Ethernet'}${ping == null ? ', no internet' : ''}`);
    const bc = $('#batChip');
    bc.hidden = !b.present;
    if (b.present) {
      const low = b.percent != null && b.percent <= 20 && !b.plugged;
      bc.className = 'chip ' + (b.charging || b.plugged ? 'bat-chg' : low ? 'bat-low' : '');
      bc.innerHTML = `${batIcon(b.percent, b.charging || b.plugged)}<b>${b.percent ?? '?'}%</b>`;
    }
  }


  // ---------- background playback ("Now playing") ----------
  const npPost = a => fetch('/api/nowplaying/' + a, { method: 'POST' }).then(r => r.json()).catch(() => ({ ok: false }));
  function renderNowPlaying(np) {
    nowPlaying = np;
    const box = $('#np'), was = !box.hidden;
    box.hidden = !np;
    if (!np) {
      if (was && focused && box.contains(focused)) setFocus(layerItems().find(e => e.classList.contains('tile')) || layerItems()[0]);
      return;
    }
    $('#npState').textContent = np.playing ? 'Now playing' : 'Paused';
    $('#npApp').textContent = np.app || '';
    $('#npTitle').textContent = np.title || '';
    $('#npArtist').textContent = np.artist || '';
    $('#npToggleText').textContent = np.playing ? 'Pause' : 'Play';
    box.classList.toggle('paused', !np.playing);
    const art = $('#npArt');
    art.style.backgroundImage = np.art ? `url("${String(np.art).replace(/"/g, '%22')}")` : '';
    art.classList.toggle('has-art', !!np.art);
  }
  $('#npToggle').addEventListener('click', () => npPost('toggle'));
  $('#npOpen').addEventListener('click', async () => { const r = await withPin('Open this app', pin => post('/api/nowplaying/resume', { pin })).catch(() => ({})); if (r && !r.ok) toast('That app is no longer open'); });
  $('#npStop').addEventListener('click', async () => { await npPost('stop'); toast('Stopped'); });

  // ---------- app updates ----------
  const sysPost = a => fetch('/api/sys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a }) }).then(r => r.json());
  function renderUpdate(u) {
    const b = $('#updateBtn'), st = u && u.status;
    const show = ['ready', 'available', 'downloading', 'error'].includes(st) && (st !== 'error' || u.version);
    b.hidden = !show;
    if (!show) return;
    b.dataset.state = st;
    b.disabled = st === 'downloading';
    $('#updateText').textContent = st === 'ready' ? `Update to v${u.version}`
      : st === 'available' ? (u.canInstall ? `Update to v${u.version}` : `v${u.version} available`)
      : st === 'downloading' ? `Updating… ${u.percent}%` : 'Update failed · retry';
  }
  $('#updateBtn').addEventListener('click', async () => {
    const st = $('#updateBtn').dataset.state;
    if (st === 'downloading') return;
    toast(st === 'ready' ? 'Restarting to install the update…' : st === 'error' ? 'Checking again…' : 'Starting the update…');
    try { const r = await sysPost(st === 'error' ? 'update-check' : 'update-install'); if (!r.ok) toast(r.msg); } catch {}
  });

  $('#addSave').addEventListener('click', saveAdd);
  $('#addCancel').addEventListener('click', closeDialogs);
  $('#delYes').addEventListener('click', confirmDelete);
  $('#delNo').addEventListener('click', closeDialogs);
  $('#fTvWrap').addEventListener('click', e => { e.preventDefault(); $('#fTv').checked = !$('#fTv').checked; $('#fTvWrap').setAttribute('aria-checked', $('#fTv').checked); });

  // ---------- keyboard ----------
  document.addEventListener('keydown', e => {
    const inInput = e.target.tagName === 'INPUT' && e.target.type !== 'checkbox';
    if (movingId) { // moving an app: ← → place it, anything else finishes
      e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') shiftMoving(e.key === 'ArrowLeft' ? -1 : 1);
      else if (['Enter', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown'].includes(e.key)) endMove();
      return;
    }
    if (!pinDlg.hidden) { // digits can be typed too
      if (/^\d$/.test(e.key)) { e.preventDefault(); return pinKey(e.key); }
      if (e.key === 'Backspace' && pinText) { e.preventDefault(); return pinKey('del'); }
    }
    switch (e.key) {
      case 'ContextMenu':
        e.preventDefault();
        if (activeLayer() === $('#main')) openOptions(focusedTile());
        break;
      case 'ArrowUp': case 'ArrowDown':
        e.preventDefault(); move(e.key); break;
      case 'ArrowLeft': case 'ArrowRight':
        if (inInput) return;
        e.preventDefault(); move(e.key); break;
      case 'Enter':
        e.preventDefault();
        if (inInput) { move('ArrowDown'); break; }
        focused?.click();
        break;
      case 'Escape':
        e.preventDefault(); $('#splash').hidden = true; closeDialogs(); break;
      case 'Backspace':
        if (inInput) return;
        e.preventDefault(); closeDialogs(); break;
      case 'Delete': {
        if (inInput || activeLayer() !== $('#main')) return;
        const i = focused?.dataset.index;
        if (i !== undefined && focused.classList.contains('tile')) askDelete(tiles[+i]);
        break;
      }
    }
  });

  // ---------- live updates ----------
  // The QR code lets anyone on the Wi-Fi pair a phone, so it hides once a remote is connected.
  // The "Remote connected" chip brings it back (click / OK on it) when someone else wants to join.
  let remoteN = 0, qrPinned = false;
  function updateQr() {
    const chip = $('#remoteChip');
    $('#qrCard').hidden = remoteN > 0 && !qrPinned;
    chip.classList.toggle('focusable', remoteN > 0);
    chip.tabIndex = remoteN > 0 ? 0 : -1;
    chip.setAttribute('aria-label', remoteN > 0 ? (qrPinned ? 'Hide the pairing QR code' : 'Show the pairing QR code') : 'Remote');
    if (remoteN === 0 && focused === chip) setFocus(layerItems()[0]);
  }
  function setRemotes(n) {
    if (n === 0 || remoteN === 0) qrPinned = false; // a fresh connection hides the QR again
    remoteN = n;
    $('#remoteChip').dataset.state = n > 0 ? 'on' : 'off';
    $('#remoteChipText').textContent = n > 1 ? `${n} remotes` : n === 1 ? 'Remote connected' : 'No remote';
    updateQr();
  }
  $('#remoteChip').addEventListener('click', () => { if (remoteN > 0) { qrPinned = !qrPinned; updateQr(); } });
  let bootId = null;
  function connectWs() {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'tiles') { loadTiles(true); loadFeed(); }
      if (m.t === 'feed') loadFeed();
      if (m.t === 'remotes') setRemotes(m.n);
      if (m.t === 'profiles') renderWho(m);
      if (m.t === 'switching') toast(`Switching to ${m.name}…`);
      if (m.t === 'restarting') toast('Restarting launcher…');
      if (m.t === 'stats') renderStats(m);
      if (m.t === 'update') renderUpdate(m);
      if (m.t === 'nowplaying') renderNowPlaying(m.np);
      if (m.t === 'address') { $('#qr').src = '/api/qr.svg?' + Date.now(); loadInfo(); if (saverOn) saverFrame(); }
      if (m.t === 'reload-ui') location.reload();
      if (m.t === 'incognito') { setIncognito(m.on); loadResume(); loadFeed(); }
      if (m.t === 'hold') { // long-press OK on the phone
        if (movingId) endMove();
        else if (activeLayer() === $('#main') && focusedTile()) openOptions(focusedTile());
        else focused?.click(); // anywhere else it's a normal OK
      }
      if (m.t === 'hello') setIncognito(m.incognito);
      if (m.t === 'hello') { // server restarted with new code -> pick up the new UI
        if (bootId && bootId !== m.boot) location.reload();
        bootId = m.boot;
      }
    };
    ws.onclose = () => setTimeout(connectWs, 2000);
  }

  // Continue and Update both showing on a normal screen: Update shrinks to an icon
  function fitBar() { $('.top-right').classList.toggle('tight', innerWidth < 1500 && !$('#resumeBtn').hidden && !$('#updateBtn').hidden); }
  new MutationObserver(fitBar).observe($('.top-right'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', fitBar);

  // ---------- continue where you left off ----------
  async function loadResume() {
    const b = $('#resumeBtn');
    try {
      const s = await (await fetch('/api/session')).json();
      if (!s.url || (nowPlaying && nowPlaying.app === s.app)) { b.hidden = true; return; } // already running in the background
      const m = Math.floor((s.pos || 0) / 60), sec = String((s.pos || 0) % 60).padStart(2, '0');
      $('#resumeText').textContent = `Continue ${s.app}`;
      if (s.pos > 15) { const i = document.createElement('span'); i.className = 'at'; i.textContent = ` · ${m}:${sec}`; $('#resumeText').append(i); }
      b.title = '';
      b.hidden = false;
    } catch { b.hidden = true; }
  }
  $('#resumeBtn').addEventListener('click', async () => {
    toast('Opening where you left off…');
    try { const r = await withPin('Continue watching', pin => post('/api/session/resume', { pin })); if (r && !r.ok) { toast('Nothing to continue'); loadResume(); } } catch {}
  });

  // ---------- screensaver / low power ----------
  // After a while without input the home screen turns into a black screen with a small, dim clock
  // (nothing bright and nothing static, so OLED panels don't burn in). While it shows, every timer
  // and animation that isn't needed stops, and after a longer while the PC turns the display off.
  // Any key, click, touch or phone-remote press wakes it.
  const SAVER = { after: 5, off: 30 };                      // minutes; 0 = never (set in the settings panel)
  let saverTimer = null, offTimer = null, clockTimer = null, hopTimer = null, saverSince = 0, lastActivity = 0, nowPlaying = null;
  async function loadSaverCfg() {
    try {
      const c = await (await fetch('/api/saver')).json();
      SAVER.after = Math.max(0, +c.after || 0); SAVER.off = Math.max(0, +c.off || 0);
    } catch {}
    armSaver();
  }
  function armSaver() {
    clearTimeout(saverTimer);
    if (saverOn || !SAVER.after || document.hidden) return;
    saverTimer = setTimeout(startSaver, SAVER.after * 60000);
  }
  function saverFrame() {
    const d = new Date();
    $('#saverTime').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#saverDate').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    const np = nowPlaying && nowPlaying.playing ? nowPlaying : null;
    $('#saverNp').textContent = np ? `${np.title}${np.artist ? ' · ' + np.artist : ''}` : '';
    $('#saverQr').src = '/api/qr.svg?wide=1&' + Date.now(); // the address may have changed
    // hop to a new random spot so no pixel stays lit for long
    const box = $('#saverInner'), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.round(Math.random() * Math.max(0, innerWidth - w - 80) + 40) + 'px';
    box.style.top = Math.round(Math.random() * Math.max(0, innerHeight - h - 80) + 40) + 'px';
  }
  function startSaver() {
    if (saverOn || document.hidden) return;
    saverOn = true; saverSince = performance.now();
    document.documentElement.classList.add('saving');
    $('#saver').hidden = false;
    saverFrame();
    // one redraw a minute, right when the minute changes; nothing else runs
    const nextMinute = () => 60000 - (Date.now() % 60000) + 50;
    const tickSaver = () => { saverFrame(); clockTimer = setTimeout(tickSaver, nextMinute()); };
    clockTimer = setTimeout(tickSaver, nextMinute());
    if (SAVER.off) offTimer = setTimeout(() => { fetch('/api/sys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 'screen-off' }) }).catch(() => {}); }, SAVER.off * 60000);
  }
  function stopSaver() {
    saverOn = false;
    clearTimeout(clockTimer); clearTimeout(offTimer);
    $('#saver').hidden = true;
    document.documentElement.classList.remove('saving');
    tick();
    armSaver();
    loadSaverCfg(); // pick up changes made in the settings panel
  }
  // capture on window: a key that wakes the screen must not also press a button underneath
  for (const ev of ['keydown', 'mousedown', 'touchstart', 'wheel', 'mousemove', 'pointerdown']) {
    window.addEventListener(ev, e => {
      if (saverOn) {
        if (ev === 'mousemove' && performance.now() - saverSince < 1500) return; // jitter right after it started
        e.preventDefault(); e.stopImmediatePropagation(); stopSaver(); return;
      }
      const t = performance.now();
      if (t - lastActivity > 1000) { lastActivity = t; armSaver(); }
    }, true);
  }
  document.addEventListener('visibilitychange', () => { document.hidden ? clearTimeout(saverTimer) : armSaver(); });

  window.addEventListener('pageshow', () => {
    $('#splash').hidden = true;
    $('#qr').src = '/api/qr.svg?' + Date.now();
    loadInfo();
  });

  loadTiles().then(loadFeed); loadInfo(); connectWs(); loadSaverCfg(); loadResume();
})();
