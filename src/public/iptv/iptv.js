// Live TV screen: country + category + channel grid and a player, driven entirely by the D-pad (arrows, OK, Back).
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  const proxy = c => '/api/iptv/stream?u=' + encodeURIComponent(c.url) + (c.ref ? '&r=' + encodeURIComponent(c.ref) : '') + (c.ua ? '&a=' + encodeURIComponent(c.ua) : '');
  const DIRECT = /\.(mp4|webm|mp3|aac|m4a|ogg)(\?|$)/i;
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});

  let country = { code: 'id', name: 'Indonesia' };
  let custom = false;      // a custom playlist replaces the country lists
  let countries = [];
  let channels = [];       // everything in the current playlist
  let groups = [];         // ['All', ...]
  let groupIdx = 0;
  let list = [];           // channels of the selected group
  let zone = 'grid';       // 'side' | 'grid'
  let gridIdx = 0, sideIdx = 0;
  let cur = null;          // channel being watched
  let level = 0;           // 0 browse, 1 player, 2 player + channel list (history depth, so Back peels one layer)
  let drawerIdx = 0;
  let pickerOpen = false, pickIdx = 0;
  let query = '', searching = false, baseCount = '';   // search: filters the channels of the whole country
  let hls = null, tuneId = 0, bannerTimer = null, loadTimer = null;
  let autoRetry = 0;       // first start picks a random channel; if it is dead, try another (until the user takes over)
  let skip = null;         // stepping with ▲▼ over dead channels: { dir, left }
  const dead = new Set();  // channels that failed this session

  const sideOff = () => (custom ? 0 : 1) + 1;   // the side column starts with the country chip (not for a custom playlist) and the search box
  const showState = html => { const s = $('#state'); s.innerHTML = html; s.hidden = !html; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const groupOf = g => { const x = String(g || '').split(';')[0].trim(); return !x || /^undefined$/i.test(x) ? 'Other' : x; };

  // ---------- load ----------
  // browseOnly: the user picked a country, so show its channels instead of starting playback
  async function load(refresh, code, browseOnly) {
    showState('<div class="spin"></div><div>Loading channels…</div>');
    let data;
    try {
      const q = new URLSearchParams(); if (code) q.set('country', code); if (refresh) q.set('refresh', '1');
      data = await (await fetch('/api/iptv/channels?' + q)).json();
    } catch { data = { channels: [], error: 'The PCTV server did not answer' }; }
    if (data.country) country = { code: data.country, name: data.countryName || data.country };
    custom = !!data.custom;
    channels = (data.channels || []).map((c, i) => ({ ...c, n: i + 1, g: groupOf(c.group) }));
    dead.clear();
    showState('');
    const names = [...new Set(channels.map(c => c.g))].sort((a, b) => a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b));
    groups = ['All', ...names];
    baseCount = (custom ? 'Custom playlist' : country.name) + ' · ' + channels.length + ' channels' + (data.stale ? ' · offline copy' : '');
    $('#count').textContent = baseCount;
    renderSide();
    selectGroup(0);
    if (!channels.length) {                      // nothing to show: say why, and keep the country chip reachable
      $('#grid').innerHTML = `<div class="empty">No channels for ${esc(custom ? 'this playlist' : country.name)}${data.error ? '<small>Could not download the list (' + esc(data.error) + ')</small>' : ''}<small>${custom ? 'Press OK to try again' : 'Choose another country on the left, or press OK on any group to try again'}</small></div>`;
      return focusSide(0);
    }
    const last = data.last || store.get('iptv.last');
    const lastCh = last && channels.find(c => c.url === last);
    if (browseOnly || (last && !lastCh)) return focusGrid(0);   // another country than the last channel's: just browse
    // reopen on the last channel; the very first time, start on a random one. Back shows the categories.
    const first = lastCh || channels[Math.floor(Math.random() * channels.length)];
    focusGrid(Math.max(0, list.indexOf(first)));
    if (!lastCh) autoRetry = 6;
    openPlayer(first);
  }

  // ---------- browse ----------
  function renderSide() {
    const nav = $('#groups'); nav.replaceChildren();
    if (!custom) {
      const c = document.createElement('div'); c.className = 'grp country';
      c.innerHTML = `<small>Country</small><b>${esc(country.name)} ▾</b>`; nav.appendChild(c);
    }
    const sc = document.createElement('div'); sc.className = 'grp search';
    sc.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg><input id="q" type="text" name="channel-search" placeholder="Search channels" aria-label="Type a channel name" autocomplete="off" spellcheck="false" enterkeyhint="search">';
    nav.appendChild(sc);
    const q = sc.querySelector('input'); q.value = query;
    q.addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(() => runSearch(q.value), 120); });
    groups.forEach((g, i) => {
      const d = document.createElement('div'); d.className = 'grp'; d.textContent = g; d.dataset.i = i; nav.appendChild(d);
    });
  }
  function selectGroup(i) {
    groupIdx = i;
    query = ''; const q = $('#q'); if (q) q.value = '';
    $('#count').textContent = baseCount;
    list = i === 0 ? channels : channels.filter(c => c.g === groups[i]);
    document.querySelectorAll('.grp[data-i]').forEach(el => el.classList.toggle('on', +el.dataset.i === i));
    renderGrid();
  }
  function renderGrid(emptyHtml) {
    const grid = $('#grid'); grid.replaceChildren();
    gridIdx = 0;
    if (!list.length && emptyHtml) { grid.innerHTML = emptyHtml; return; }
    const frag = document.createDocumentFragment();
    list.slice(0, 800).forEach((c, k) => {
      const d = document.createElement('div'); d.className = 'ch'; d.dataset.i = k;
      d.innerHTML = `<span class="n">${c.n}</span>${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy">` : ''}<span class="nm">${esc(c.name)}</span>`;
      const img = d.querySelector('img');
      if (img) img.onerror = () => { img.replaceWith(initials(c.name)); };
      else d.insertBefore(initials(c.name), d.querySelector('.nm'));
      frag.appendChild(d);
    });
    grid.appendChild(frag);
  }

  // ---------- search ----------
  // Typing comes from the phone's keyboard (the remote pops it up as soon as a text box has focus).
  let searchT = null;
  const norm = t => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  function runSearch(text) {
    query = text.trim();
    if (!query) { selectGroup(groupIdx); return; }
    const words = norm(query).split(/\s+/).filter(Boolean);
    const hits = channels.filter(c => { const hay = norm(c.name + ' ' + c.g); return words.every(w => hay.includes(w)); });
    const first = norm(query);
    hits.sort((a, b) => (norm(b.name).startsWith(first) - norm(a.name).startsWith(first)) || (a.n - b.n));
    list = hits;
    $('#count').textContent = hits.length + ' result' + (hits.length === 1 ? '' : 's') + ' for “' + query + '”';
    renderGrid(`<div class="empty">No channel matches “${esc(query)}”<small>Try a shorter name, or choose another country</small></div>`);
  }
  function openSearch() {
    if (searching) return;
    history.pushState({ l: 0, s: 1 }, '', '#search'); searching = true;
    const q = $('#q'); q.focus(); q.select();
  }
  function closeSearch() { searching = false; const q = $('#q'); if (q) q.blur(); }
  function leaveSearchToResults() {                // OK / ▼ on the keyboard: done typing, pick from the results
    const q = $('#q'); if (q) q.blur();
    if (searching) history.back();
    if (list.length) focusGrid(0); else focusSide(sideOff() - 1);
  }

  function initials(name) {
    const e = document.createElement('div'); e.className = 'ini';
    e.textContent = (name.match(/[A-Za-z0-9]/g) || ['?']).slice(0, 2).join('').toUpperCase(); return e;
  }
  function setFocused(el, cls = 'focused') {
    document.querySelectorAll('.' + cls).forEach(x => x.classList.remove(cls));
    if (el) { el.classList.add(cls); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }
  function focusGrid(i) {
    const items = $('#grid').querySelectorAll('.ch'); if (!items.length) return;
    gridIdx = Math.max(0, Math.min(items.length - 1, i)); zone = 'grid';
    document.querySelectorAll('.grp.focused').forEach(x => x.classList.remove('focused'));
    setFocused(items[gridIdx]);
  }
  function focusSide(i) {
    const nav = $('#groups');
    sideIdx = Math.max(0, Math.min(nav.children.length - 1, i)); zone = 'side';
    document.querySelectorAll('.ch.focused').forEach(x => x.classList.remove('focused'));
    setFocused(nav.children[sideIdx]);
    const g = sideIdx - sideOff();
    if (g >= 0 && g !== groupIdx) selectGroup(g);   // moving over a category shows it right away
  }
  function columns() {
    const items = $('#grid').children; if (!items.length) return 1;
    const top = items[0].offsetTop; let n = 0;
    while (n < items.length && items[n].offsetTop === top) n++;
    return Math.max(1, n);
  }

  // ---------- country picker ----------
  async function openPicker() {
    if (pickerOpen) return;
    if (!countries.length) { try { countries = await (await fetch('/api/iptv/countries')).json(); } catch { return; } }
    const box = $('#pickList'); box.replaceChildren();
    countries.forEach(c => {
      const d = document.createElement('div'); d.className = 'ct' + (c.code === country.code ? ' now' : '');
      d.innerHTML = `<i>${esc(c.code.toUpperCase())}</i><span>${esc(c.name)}</span>`; box.appendChild(d);
    });
    history.pushState({ l: 0, p: 1 }, '', '#country'); pickerOpen = true;
    $('#picker').hidden = false;
    focusPick(Math.max(0, countries.findIndex(c => c.code === country.code)));
  }
  function focusPick(i) {
    const items = $('#pickList').children; if (!items.length) return;
    pickIdx = Math.max(0, Math.min(items.length - 1, i)); setFocused(items[pickIdx]);
  }
  function pickColumns() {
    const items = $('#pickList').children; if (!items.length) return 1;
    const top = items[0].offsetTop; let n = 0;
    while (n < items.length && items[n].offsetTop === top) n++;
    return Math.max(1, n);
  }
  function closePicker() { pickerOpen = false; $('#picker').hidden = true; }
  async function chooseCountry(c) {
    history.back();                                  // closes the picker
    post('/api/iptv/country', { code: c.code });
    await load(false, c.code, true);
  }

  // ---------- player ----------
  const video = $('#video');
  function banner(c) {
    $('#bNum').textContent = c.n; $('#bLogo').src = c.logo || ''; $('#bName').textContent = c.name; $('#bGroup').textContent = c.g;
    const b = $('#banner'); b.classList.add('show'); clearTimeout(bannerTimer); bannerTimer = setTimeout(() => b.classList.remove('show'), 3500);
  }
  function message(html) { const m = $('#msg'); m.innerHTML = html || ''; m.hidden = !html; }
  function stop() {
    tuneId++; clearTimeout(loadTimer);
    if (hls) { try { hls.destroy(); } catch {} hls = null; }
    video.pause(); video.removeAttribute('src'); video.load();
  }
  function tune(c) {
    stop();
    const id = tuneId; cur = c;
    $('#player').hidden = false; banner(c);
    message('<div class="spin"></div>');
    let retries = 0, recovered = false;
    const ok = () => id === tuneId;
    const fail = why => {
      if (!ok()) return;
      clearTimeout(loadTimer); dead.add(c.url);
      if (autoRetry > 0) return randomOther(c);
      if (skip && skip.left-- > 0) { message(`<div class="spin"></div><small>${esc(c.name)} isn't available, trying the next one…</small>`); return setTimeout(() => level === 1 && cur === c && step(skip ? skip.dir : 1, true), 500); }
      message(`<div>This channel isn't available right now</div><small>${why ? esc(why) + ' · ' : ''}Press ▲ or ▼ to try another channel</small>`);
    };
    video.onplaying = () => {
      if (!ok()) return;
      clearTimeout(loadTimer); message(''); autoRetry = 0; skip = null; dead.delete(c.url);
      store.set('iptv.last', c.url);
      post('/api/iptv/last', { url: c.url, country: custom ? '' : country.code });
    };
    video.onerror = () => fail('playback error');
    loadTimer = setTimeout(() => ok() && (autoRetry > 0 || skip ? fail('no answer') : message('<div class="spin"></div><small>Still trying to connect…</small>')), 8000);
    const direct = () => { video.src = proxy(c); video.play().catch(() => {}); };
    if (DIRECT.test(c.url) || !window.Hls || !Hls.isSupported()) return direct();
    hls = new Hls({ maxBufferLength: 20, liveSyncDurationCount: 3, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 3 });
    hls.on(Hls.Events.MANIFEST_PARSED, () => { if (ok()) video.play().catch(() => {}); });
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!ok() || !d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && retries++ < 3) return setTimeout(() => ok() && hls && hls.startLoad(), 1200);
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; return hls.recoverMediaError(); }
      fail(d.response && d.response.code ? 'server answered ' + d.response.code : String(d.details || '').replace(/([A-Z])/g, ' $1').toLowerCase().trim());
    });
    hls.loadSource(proxy(c)); hls.attachMedia(video);
  }
  function randomOther(bad) {
    autoRetry--;
    const pool = channels.filter(c => c.url !== bad.url && !dead.has(c.url));
    setTimeout(() => level === 1 && cur === bad && pool.length && tune(pool[Math.floor(Math.random() * pool.length)]), 600);
  }
  function openPlayer(c) {
    if (level === 0) { history.pushState({ l: 1 }, '', '#watch'); level = 1; }
    tune(c);
  }
  function closePlayer() {
    stop(); message(''); $('#player').hidden = true; $('#drawer').hidden = true; level = 0; skip = null;
    const at = cur ? list.findIndex(c => c.url === cur.url) : -1;
    focusGrid(at >= 0 ? at : gridIdx);
  }
  // ▲▼ while watching: next / previous channel, skipping the ones that already failed
  function step(dir, auto) {
    if (!list.length) return;
    if (!auto) skip = { dir, left: 8 };
    let i = list.findIndex(c => c.url === cur.url);
    for (let n = 0; n < list.length; n++) {
      i = (i + dir + list.length) % list.length;
      if (!dead.has(list[i].url) || n === list.length - 1) break;
    }
    tune(list[i]);
  }

  // ---------- channel list over the picture ----------
  function openDrawer() {
    if (level !== 1) return;
    history.pushState({ l: 2 }, '', '#list'); level = 2;
    const box = $('#drawerList'); box.replaceChildren();
    list.forEach(c => {
      const d = document.createElement('div'); d.className = 'dr' + (cur && c.url === cur.url ? ' cur' : '');
      d.innerHTML = `<span class="n">${c.n}</span><span class="t">${esc(c.name)}</span>`; box.appendChild(d);
    });
    $('#drawer').hidden = false;
    const at = list.findIndex(c => cur && c.url === cur.url);
    focusDrawer(at >= 0 ? at : 0);
  }
  function focusDrawer(i) {
    const items = $('#drawerList').children; if (!items.length) return;
    drawerIdx = Math.max(0, Math.min(items.length - 1, i)); setFocused(items[drawerIdx]);
  }
  function closeDrawer() { $('#drawer').hidden = true; level = 1; }

  // Back (phone remote, mouse "back" or the browser's own) peels one layer off.
  window.addEventListener('popstate', e => {
    const st = e.state || {}, l = st.l || 0;
    if (pickerOpen && !st.p) closePicker();
    if (searching && !st.s) closeSearch();
    if (l < 2 && level >= 2) closeDrawer();
    if (l < 1 && level >= 1) closePlayer();
  });
  const goBack = () => { if (level > 0 || pickerOpen || searching) history.back(); else location.href = '/'; };

  // ---------- keys ----------
  document.addEventListener('keydown', e => {
    const k = e.key;
    if (searching && document.activeElement === $('#q')) {   // typing: only OK / ▼ / Back are ours
      if (k === 'Enter' || k === 'ArrowDown') { e.preventDefault(); leaveSearchToResults(); }
      else if (k === 'Escape') { e.preventDefault(); goBack(); }
      else if (k === 'ArrowUp') e.preventDefault();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Escape', 'Backspace', 'PageUp', 'PageDown'].includes(k)) return;
    e.preventDefault();
    if (k === 'Escape' || k === 'Backspace') return goBack();

    autoRetry = 0; skip = null;
    if (pickerOpen) {                                    // country list
      const cols = pickColumns();
      if (k === 'ArrowRight') focusPick(pickIdx + 1);
      else if (k === 'ArrowLeft') focusPick(pickIdx - 1);
      else if (k === 'ArrowDown') focusPick(pickIdx + cols);
      else if (k === 'ArrowUp') focusPick(pickIdx - cols);
      else if (k === 'Enter' || k === ' ') { const c = countries[pickIdx]; if (c) chooseCountry(c); }
      return;
    }
    if (level === 2) {                                   // channel list over the picture
      if (k === 'ArrowUp') focusDrawer(drawerIdx - 1);
      else if (k === 'ArrowDown') focusDrawer(drawerIdx + 1);
      else if (k === 'ArrowLeft') history.back();
      else if (k === 'Enter' || k === ' ') { const c = list[drawerIdx]; if (c) { tune(c); history.back(); } }
      return;
    }
    if (level === 1) {                                   // watching
      if (k === 'ArrowUp' || k === 'PageUp') step(1);
      else if (k === 'ArrowDown' || k === 'PageDown') step(-1);
      else if (k === 'Enter' || k === ' ' || k === 'ArrowLeft') openDrawer();
      else if (k === 'ArrowRight') banner(cur);
      return;
    }
    if (zone === 'side') {
      if (k === 'ArrowUp') focusSide(sideIdx - 1);
      else if (k === 'ArrowDown') focusSide(sideIdx + 1);
      else if (k === 'Enter' || k === ' ') {
        if (!custom && sideIdx === 0) openPicker();
        else if (sideIdx === sideOff() - 1) openSearch();
        else if (!channels.length) load(true, country.code);
        else if (query) { selectGroup(groupIdx); focusGrid(0); }   // OK on the category you searched in: back to its channels
        else focusGrid(0);
      } else if (k === 'ArrowRight') focusGrid(0);
      return;
    }
    const cols = columns();
    if (k === 'ArrowRight') focusGrid(gridIdx + 1);
    else if (k === 'ArrowLeft') { if (gridIdx % cols === 0) focusSide(groupIdx + sideOff()); else focusGrid(gridIdx - 1); }
    else if (k === 'ArrowDown') focusGrid(gridIdx + cols);
    else if (k === 'ArrowUp') focusGrid(gridIdx - cols);
    else if (k === 'Enter' || k === ' ') { const c = list[gridIdx]; if (c) openPlayer(c); }
  });

  load(false);
})();
