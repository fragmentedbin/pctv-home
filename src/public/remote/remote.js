(() => {
  const $ = s => document.querySelector(s);

  // ---------- key from QR (?k=...) remembered for the home-screen app ----------
  const params = new URLSearchParams(location.search);
  let key = params.get('k');
  try {
    if (key) localStorage.setItem('tvkey', key);
    else key = localStorage.getItem('tvkey');
  } catch {}
  if (!key) { $('#noKey').hidden = false; return; }

  // ---------- finding the TV again ----------
  // The TV has a name (pctv-123.local) and an address the router can change. Use the name when this
  // phone understands it, and try the other one when the connection stays away.
  let hosts = [], fails = 0;
  try { hosts = JSON.parse(localStorage.getItem('tvhosts')) || []; } catch {}
  const isApp = navigator.standalone || matchMedia('(display-mode: standalone)').matches; // leaving the page would show browser bars
  async function moveTo(host, stay) {
    try { await fetch(`http://${host}/health`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) }); } catch { return; }
    location.replace(`http://${host}/remote?k=${encodeURIComponent(key)}${stay ? '&stay=1' : ''}`);
  }
  function onHosts(list) {
    if (!list?.length) return;
    const first = !hosts.length || hosts[0] !== list[0] || !onHosts.done; onHosts.done = true;
    hosts = list; try { localStorage.setItem('tvhosts', JSON.stringify(list)); } catch {}
    if (first && !isApp && !params.has('stay') && /^\d+(\.\d+){3}$/.test(location.hostname) && location.hostname !== '127.0.0.1') moveTo(list[0]);
  }
  function lookElsewhere() { if (++fails % 4 === 3) { const h = hosts.find(x => x !== location.host); if (h) moveTo(h, true); } }

  // ---------- websocket ----------
  let ws = null, retry = null, bootId = null;
  function setStatus(on, text) {
    $('#dot').classList.toggle('on', on);
    $('#statusText').textContent = on ? '' : text; // connected = just the green dot (room for buttons)
    $('#dot').title = text;
  }
  function connect() {
    clearTimeout(retry);
    if (ws && ws.readyState <= 1) return;
    ws = new WebSocket(`ws://${location.host}/ws?k=${encodeURIComponent(key)}`);
    ws.onopen = () => { fails = 0; setStatus(true, 'Connected'); };
    ws.binaryType = 'blob';
    ws.onmessage = e => {
      if (typeof e.data !== 'string') return onMirrorFrame(e.data);
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'hello' && !m.input) setStatus(true, 'Connected (dev)');
      if (m.t === 'hello' && m.version) $('#appVersion').textContent = 'v' + m.version;
      if (m.t === 'hello') onHosts(m.hosts);
      if (m.t === 'focus') onTvFocus(m);
      if (m.t === 'hello') mirrorSync(true);
      if (m.t === 'mirror' && m.live === false) $('#mWait').hidden = false;
      if (m.t === 'timer') onTimer(m);
      if (m.t === 'profiles') onProfiles(m);
      if (m.t === 'locked') notice(`${m.name} is locked. Open it from the apps list with the PIN`);
      if (m.t === 'blocked') onBlocked(m);
      if (m.t === 'guard') drawGuard(m.on);
      if (m.t === 'iptv' && !$('#tvSheet').hidden) refreshTv();
      if (m.t === 'media') $('#mediaBar').hidden = !m.on;
      if (m.t === 'update') onUpdate(m);
      if (m.t === 'padmode') onPadMode(m.touch);
      if (m.t === 'supporter') onSupporter(m);
      if (m.t === 'supporter:redeem') onRedeem(m);
      if (m.t === 'hello') setIncognito(m.incognito);
      if (m.t === 'incognito') setIncognito(m.on);
      if (m.t === 'sys-ack') onSysAck(m);
      if (m.t === 'voice-ack') $('#kbLabel').textContent = m.ok ? 'Listening on the TV… speak now' : 'Voice search works in YouTube';
      if (m.t === 'restarting') setStatus(false, 'Restarting…');
      if (m.t === 'stats') renderStats(m);
      if (m.t === 'reload-ui') location.reload();
      if (m.t === 'hello') { // new server code -> reload the remote too
        if (bootId && bootId !== m.boot) location.reload();
        bootId = m.boot;
      }
      if (m.t === 'tiles' && !$('#appsSheet').hidden) loadApps();
    };
    ws.onclose = e => {
      if (e.code === 4001) { setStatus(false, 'Bad key - rescan QR'); try { localStorage.removeItem('tvkey'); } catch {} return; }
      setStatus(false, 'Reconnecting…'); lookElsewhere();
      retry = setTimeout(connect, 1500);
    };
    ws.onerror = () => ws.close();
  }
  const send = obj => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  // iOS drops sockets in the background; reconnect when we come back
  document.addEventListener('visibilitychange', () => { if (!document.hidden) connect(); });
  // iOS freezes the page when Safari is closed or the phone locks; reconnect the moment it wakes
  addEventListener('pageshow', () => connect());
  addEventListener('online', () => connect());
  setInterval(() => send({ t: 'ping' }), 20000);
  connect();

  // ---------- keyboards, switch control and screen readers ----------
  // The remote's buttons react on touch-down. Assistive technology only sends a click, so act on
  // a click that no touch came before.
  function onAssistClick(el, fn) {
    let touched = -1e9;
    for (const ev of ['pointerdown', 'pointerup']) el.addEventListener(ev, () => { touched = performance.now(); });
    el.addEventListener('click', e => { if (e.detail === 0 || performance.now() - touched > 700) fn(e); });
  }
  const press = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); };
  // redraw a list without losing the keyboard's place in it
  function keepFocus(box, draw) {
    const at = [...box.querySelectorAll('button')].indexOf(document.activeElement);
    draw();
    if (at >= 0) { const b = box.querySelectorAll('button'); b[Math.min(at, b.length - 1)]?.focus({ preventScroll: true }); }
  }
  // An open sheet is a dialog: focus moves into it, the rest can't be reached, and closing it goes back.
  (() => {
    const sheets = [...document.querySelectorAll('.sheet')];
    let opener = null, top = null, keys = false;
    addEventListener('keydown', () => { keys = true; }, true);
    addEventListener('pointerdown', () => { keys = false; }, true);
    addEventListener('focusin', e => { if (!e.target.closest('.sheet')) opener = e.target; });
    sheets.forEach(s => { s.firstElementChild.tabIndex = -1; });
    new MutationObserver(() => {
      const now = !$('#pinSheet').hidden ? $('#pinSheet') : sheets.filter(s => !s.hidden).pop() || null;
      if (now === top) return;
      top = now;
      for (const el of document.body.children) el.inert = !!top && el !== top && el.id !== 'notice' && !(el.hidden && sheets.includes(el)); // a sheet about to open must be able to take the focus
      if (top) { if (!top.contains(document.activeElement)) (top.id === 'kbSheet' ? $('#kbInput') : top.firstElementChild).focus({ preventScroll: true }); }
      else if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true, focusVisible: keys });
    }).observe(document.body, { subtree: true, attributeFilter: ['hidden'] });
    addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !top) return;
      e.preventDefault(); top.querySelector('[data-close], #pinNo, #supLater, #thxOk')?.click();
    });
  })();

  // ---------- buttons (with hold-to-repeat) ----------
  function bindButton(btn) {
    const k = btn.dataset.key, cmd = btn.dataset.cmd;
    const repeat = k && !('norepeat' in btn.dataset);
    let delayT = null, repT = null;
    const pad = !!btn.closest('.dpad');
    const fire = () => { if (pad) navigator.vibrate?.(8); return k ? send({ t: 'key', k }) : send({ t: cmd }); }; // a tiny buzz on the D-pad, like a controller
    const stop = () => { clearTimeout(delayT); clearInterval(repT); btn.classList.remove('pressed'); };
    onAssistClick(btn, fire);
    if ('hold' in btn.dataset) { // OK: tap = select, hold = options (fires on release, like a TV remote)
      let held = false, down = false;
      btn.addEventListener('pointerdown', e => {
        e.preventDefault(); btn.classList.add('pressed'); held = false; down = true;
        delayT = setTimeout(() => { held = true; navigator.vibrate?.(25); send({ t: 'hold' }); }, 550);
      });
      btn.addEventListener('pointerup', () => { if (down && !held) fire(); down = false; stop(); });
      ['pointercancel', 'pointerleave'].forEach(ev => btn.addEventListener(ev, () => { down = false; stop(); }));
      btn.addEventListener('contextmenu', e => e.preventDefault());
      return;
    }
    btn.addEventListener('pointerdown', e => {
      e.preventDefault();
      btn.classList.add('pressed');
      fire();
      if (repeat) delayT = setTimeout(() => { repT = setInterval(fire, 110); }, 420);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => btn.addEventListener(ev, stop));
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }
  document.querySelectorAll('[data-key],[data-cmd]').forEach(bindButton);

  // ---------- analog stick ----------
  // Push the knob past the dead zone: that direction repeats, faster the further you push.
  // Tap without pushing = OK; hold without pushing = options.
  (() => {
    const plate = $('#dpadView'), knob = $('#stick');
    const arrows = { up: plate.querySelector('.up'), down: plate.querySelector('.down'), left: plate.querySelector('.left'), right: plate.querySelector('.right') };
    const DEAD = 0.3;                       // fraction of the travel that does nothing
    const SLOW = 420, FAST = 70;            // ms between repeats: barely pushed / fully pushed
    let id = null, sx = 0, sy = 0, R = 1, dir = null, power = 0, timer = null, moved = false, held = false, holdT = null;

    const setDir = d => {
      if (d === dir) return;
      dir = d; clearTimeout(timer);
      for (const k in arrows) arrows[k].classList.toggle('on', k === d);
      if (d) tick();
    };
    const tick = () => {                    // fire, then wait shorter the harder the stick is pushed
      if (!dir) return;
      navigator.vibrate?.(6);
      send({ t: 'key', k: dir });
      timer = setTimeout(tick, SLOW - (SLOW - FAST) * Math.min(1, power));
    };
    const end = () => {
      if (id === null) return;
      clearTimeout(holdT); clearTimeout(timer); setDir(null);
      if (!moved && !held) { navigator.vibrate?.(8); send({ t: 'key', k: 'enter' }); }   // plain tap = OK
      id = null; moved = false; held = false; power = 0;
      knob.classList.remove('drag', 'press');
      knob.style.setProperty('--x', '0px'); knob.style.setProperty('--y', '0px');
    };
    knob.addEventListener('pointerdown', e => {
      if (id !== null) return;
      e.preventDefault(); knob.setPointerCapture(e.pointerId);
      id = e.pointerId; sx = e.clientX; sy = e.clientY; moved = false; held = false;
      R = plate.clientWidth * 0.15;
      knob.classList.add('drag', 'press');
      holdT = setTimeout(() => { if (!moved) { held = true; navigator.vibrate?.(25); send({ t: 'hold' }); } }, 550);
    });
    knob.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - sx, dy = e.clientY - sy;
      const dist = Math.hypot(dx, dy);
      if (dist > R) { dx *= R / dist; dy *= R / dist; }
      const f = Math.min(1, dist / R);
      knob.style.setProperty('--x', dx + 'px'); knob.style.setProperty('--y', dy + 'px');
      if (f > DEAD) { moved = true; clearTimeout(holdT); knob.classList.remove('press'); }
      if (held) return;
      power = f > DEAD ? (f - DEAD) / (1 - DEAD) : 0;
      // the dominant axis wins; it takes a clear lead to switch direction so the stick doesn't flutter on diagonals
      const ax = Math.abs(dx), ay = Math.abs(dy);
      let d = null;
      if (f > DEAD) {
        const horiz = ax >= ay;
        const want = horiz ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        const cur = dir;
        const curHoriz = cur === 'left' || cur === 'right';
        d = (cur && curHoriz !== horiz && Math.abs(ax - ay) < R * 0.18) ? cur : want;
      }
      setDir(d);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) knob.addEventListener(ev, e => { if (e.pointerId === id || ev === 'lostpointercapture') end(); });
    knob.addEventListener('contextmenu', e => e.preventDefault());
    const ok = () => send({ t: 'key', k: 'enter' });
    onAssistClick(knob, ok);
    knob.addEventListener('keydown', e => {
      const k = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
      if (k) send({ t: 'key', k }); else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) ok(); else return;
      e.preventDefault();
    });
    $('#holdBtn').addEventListener('click', () => send({ t: 'hold' }));
  })();

  // ---------- mirror: the TV's page on the phone ----------
  const mBox = $('#mBox'), mImg = $('#mImg');
  let mOn = false, mUrl = '', mAr = 16 / 9, mZ = 1, mX = 0, mY = 0;   // zoom and pan of the picture, in box pixels
  // ask for pictures only while they can be seen
  function mirrorSync(fresh) {
    const want = !$('#mirrorView').hidden && !document.hidden;
    if (want === mOn && !fresh) return;
    if (want || mOn) send({ t: 'mirror', a: want ? 'on' : 'off' });
    if (want && !mOn) $('#mWait').hidden = false;
    mOn = want;
  }
  document.addEventListener('visibilitychange', () => mirrorSync());
  function onMirrorFrame(blob) {
    const url = URL.createObjectURL(blob), next = new Image();
    next.onload = () => { // decoded first, so the picture never flashes
      mImg.src = url; if (mUrl) URL.revokeObjectURL(mUrl); mUrl = url;
      $('#mWait').hidden = true;
      const ar = next.naturalWidth / next.naturalHeight;
      if (Math.abs(ar - mAr) > 0.01) { mAr = ar; mirrorLayout(); }
    };
    next.onerror = () => URL.revokeObjectURL(url);
    next.src = url;
  }
  const mFullOn = () => $('#mirrorView').classList.contains('full');
  const mTurned = () => mFullOn() && innerHeight > innerWidth;   // full screen on an upright phone: drawn sideways
  function mirrorLayout() {
    const full = mFullOn(), turn = mTurned(), W = turn ? innerHeight : innerWidth, H = turn ? innerWidth : innerHeight;
    const t = $('#mTurn'); t.classList.toggle('turn', turn);
    t.style.width = full ? W + 'px' : ''; t.style.height = full ? H + 'px' : '';
    const room = full ? W - 64 : $('#mirrorView').clientWidth, high = full ? H : $('#mirrorView').clientHeight * 0.7;
    const w = Math.min(room, high * mAr);
    mBox.style.width = w + 'px'; mBox.style.height = w / mAr + 'px';
    mZoom(1, 0, 0);
  }
  function mirrorFull(on) {
    if (on === mFullOn()) return;
    $('#mirrorView').classList.toggle('full', on); mirrorLayout();
  }
  function mZoom(z, x, y) {
    const w = mBox.clientWidth, h = mBox.clientHeight;
    mZ = Math.max(1, Math.min(4, z)); mX = Math.min(0, Math.max(w - w * mZ, x)); mY = Math.min(0, Math.max(h - h * mZ, y));
    mImg.style.transform = `translate(${mX}px,${mY}px) scale(${mZ})`;
  }
  // a finger's place inside the box, also when the picture is turned
  function mPoint(t) {
    if (mTurned()) return { x: t.clientY - mBox.offsetLeft, y: innerWidth - t.clientX - mBox.offsetTop };
    const r = mBox.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top };
  }
  const mPage = p => ({ x: Math.max(0, Math.min(1, (p.x - mX) / mZ / mBox.clientWidth)), y: Math.max(0, Math.min(1, (p.y - mY) / mZ / mBox.clientHeight)) });
  (() => {
    let g = null, holdT = null, acc = 0, scrollT = null;
    const say = (a, p, d) => send({ t: 'mirror', a, ...mPage(p), ...(d !== undefined && { d }) });
    const ring = (p, hold) => {
      const r = $('#mTap'); r.style.left = p.x + 'px'; r.style.top = p.y + 'px';
      r.className = 'm-tap'; void r.offsetWidth; r.className = 'm-tap ' + (hold ? 'hold' : 'go');
    };
    const flushScroll = () => { scrollT = null; if (acc && g) { say('scroll', g.start, acc); acc = 0; } };
    const pair = e => { const a = mPoint(e.touches[0]), b = mPoint(e.touches[1]); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }; };
    mBox.addEventListener('touchstart', e => {
      e.preventDefault(); clearTimeout(holdT);
      if (e.touches.length === 2) { g = { kind: 'pinch', last: pair(e) }; return; }
      if (e.touches.length > 2 || g) return;
      const p = mPoint(e.touches[0]); g = { kind: '', start: p, last: p };
      holdT = setTimeout(() => { if (g && !g.kind) { g.kind = 'hold'; navigator.vibrate?.(20); ring(p, true); say('hover', p); } }, 450);
    }, { passive: false });
    mBox.addEventListener('touchmove', e => {
      e.preventDefault(); if (!g) return;
      if (g.kind === 'pinch') {
        if (e.touches.length < 2) return;
        const n = pair(e), l = g.last, z = Math.max(1, Math.min(4, mZ * n.d / l.d)), k = z / mZ;
        mZoom(z, n.x - (l.x - mX) * k, n.y - (l.y - mY) * k); g.last = n; return;
      }
      const p = mPoint(e.touches[0]), dx = p.x - g.start.x, dy = p.y - g.start.y;
      if (!g.kind && Math.hypot(dx, dy) > 9) { g.kind = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'swipe' : 'scroll'; clearTimeout(holdT); }
      if (g.kind === 'scroll') { // the page follows the finger, a little faster
        acc += -(p.y - g.last.y) / mZ / mBox.clientHeight * 1.6;
        if (!scrollT) scrollT = setTimeout(flushScroll, 50);
      }
      g.last = p;
    }, { passive: false });
    mBox.addEventListener('touchend', e => {
      e.preventDefault(); clearTimeout(holdT);
      if (!g || e.touches.length) return;
      if (!g.kind) { navigator.vibrate?.(8); ring(g.start); say('tap', g.start); }
      else if (g.kind === 'swipe' && Math.abs(g.last.x - g.start.x) > 30) say('swipe', g.start, g.last.x < g.start.x ? 1 : -1);
      else if (g.kind === 'scroll') { clearTimeout(scrollT); flushScroll(); }
      g = null;
    }, { passive: false });
    mBox.addEventListener('touchcancel', () => { clearTimeout(holdT); clearTimeout(scrollT); scrollT = null; acc = 0; g = null; });
  })();
  $('#mFull').addEventListener('click', () => mirrorFull(true));
  $('#mExit').addEventListener('click', () => mirrorFull(false));
  addEventListener('resize', () => { if (!$('#mirrorView').hidden) mirrorLayout(); });

  // ---------- D-pad / touchpad toggle ----------
  let forcedPad = false, modeBefore = null;
  let mode = 'dpad', touchMode = 'pad';   // touchMode: what to use on sites the D-pad can't control
  try { if (localStorage.getItem('touchmode') === 'mirror') touchMode = 'mirror'; } catch {}
  function setMode(m, persist = true) {
    mode = m;
    $('#mirrorView').hidden = m !== 'mirror';
    press($('#segMirror'), m === 'mirror');
    if (m !== 'mirror') mirrorFull(false);
    mirrorSync(); if (m === 'mirror') mirrorLayout();
    $('#dpadView').hidden = m !== 'dpad';
    $('#padView').hidden = m !== 'pad';
    press($('#segDpad'), m === 'dpad');
    press($('#segPad'), m === 'pad');
    if (persist) try { localStorage.setItem('tvmode', m); } catch {}
  }
  $('#segDpad').addEventListener('click', () => {
    if (forcedPad) return; // this app only works with the touchpad
    setMode('dpad');
  });
  const pickTouch = m => { if (forcedPad) { touchMode = m; try { localStorage.setItem('touchmode', m); } catch {} } setMode(m, !forcedPad); };
  $('#segPad').addEventListener('click', () => pickTouch('pad'));
  $('#segMirror').addEventListener('click', () => pickTouch('mirror'));
  // Apps without D-pad support (Netflix...): switch to the touchpad by itself and lock the D-pad
  // for as long as the app is open; going back Home restores whatever the user had picked.
  function onPadMode(touch) {
    if (touch === forcedPad) return;
    forcedPad = touch;
    $('#segDpad').classList.toggle('locked', touch); $('#segDpad').setAttribute('aria-disabled', touch);
    if (touch) { modeBefore = mode; setMode(mode === 'mirror' ? 'mirror' : touchMode, false); }
    else { setMode(modeBefore || 'dpad', false); modeBefore = null; }
  }
  let savedMode = 'dpad';
  try { savedMode = localStorage.getItem('tvmode') || 'dpad'; } catch {}
  setMode(['pad', 'mirror'].includes(savedMode) ? savedMode : 'dpad');
  mirrorLayout();

  // ---------- touchpad ----------
  const pad = $('#padView');
  const SENS = 2.2;
  let last = null, startT = 0, travel = 0, maxFingers = 0;
  let accX = 0, accY = 0, accWheel = 0, raf = 0;

  const centroid = touches => {
    let x = 0, y = 0;
    for (const t of touches) { x += t.clientX; y += t.clientY; }
    return { x: x / touches.length, y: y / touches.length, n: touches.length };
  };
  function flush() {
    raf = 0;
    if (accX || accY) { send({ t: 'move', dx: Math.round(accX), dy: Math.round(accY) }); accX = accY = 0; }
    if (Math.abs(accWheel) >= 40) { send({ t: 'wheel', d: Math.round(accWheel) }); accWheel = 0; }
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(flush); };

  pad.addEventListener('touchstart', e => {
    if (e.target.closest('.scrollbar, .side-swap')) return;
    e.preventDefault();
    if (e.touches.length === e.changedTouches.length) { // new gesture (no fingers were down)
      startT = performance.now(); travel = 0; maxFingers = 0;
    }
    maxFingers = Math.max(maxFingers, e.touches.length);
    last = centroid(e.touches);
    pad.classList.add('active');
  }, { passive: false });

  pad.addEventListener('touchmove', e => {
    if (e.target.closest('.scrollbar, .side-swap')) return;
    e.preventDefault();
    const c = centroid(e.touches);
    if (!last || c.n !== last.n) { last = c; return; }
    const dx = c.x - last.x, dy = c.y - last.y;
    last = c;
    travel += Math.abs(dx) + Math.abs(dy);
    if (c.n === 1) {
      const speed = Math.hypot(dx, dy);
      const gain = SENS * (1 + Math.min(speed, 40) * 0.06); // simple acceleration
      accX += dx * gain; accY += dy * gain;
    } else {
      accWheel += dy * 5; // natural scrolling: drag up = scroll down
    }
    schedule();
  }, { passive: false });

  pad.addEventListener('touchend', e => {
    if (e.target.closest('.scrollbar, .side-swap')) return;
    e.preventDefault();
    if (e.touches.length) { last = centroid(e.touches); return; }
    const quick = performance.now() - startT < 260 && travel < 12;
    if (quick) send({ t: 'click', b: maxFingers >= 2 ? 'right' : 'left' });
    last = null; maxFingers = 0;
    pad.classList.remove('active');
  }, { passive: false });
  pad.addEventListener('touchcancel', () => { last = null; maxFingers = 0; pad.classList.remove('active'); });

  // which side the scroll bar sits on (right-handed / left-handed), remembered on this phone
  (() => {
    let side = 'right';
    try { side = localStorage.getItem('scrollside') === 'left' ? 'left' : 'right'; } catch {}
    pad.dataset.side = side;
    $('#sideSwap').addEventListener('click', () => {
      side = side === 'left' ? 'right' : 'left';
      pad.dataset.side = side; navigator.vibrate?.(8);
      try { localStorage.setItem('scrollside', side); } catch {}
    });
  })();

  // ---------- scroll bar (right or left edge of the touchpad) ----------
  // Drag on the rail: moving your finger down scrolls down, like a jog wheel (the knob springs back).
  // The arrows scroll a couple of notches per tap and keep going while held.
  (() => {
    const rail = $('#rail'), thumb = $('#thumb');
    let id = null, lastY = 0, pos = 0;
    const room = () => Math.max(0, rail.clientHeight / 2 - 30);
    const SCROLL_GAIN = 6;
    rail.addEventListener('touchstart', e => {
      e.preventDefault(); if (id !== null) return;
      const t = e.changedTouches[0]; id = t.identifier; lastY = t.clientY; rail.classList.add('drag');
    }, { passive: false });
    rail.addEventListener('touchmove', e => {
      e.preventDefault();
      const t = [...e.touches].find(x => x.identifier === id); if (!t) return;
      const dy = t.clientY - lastY; lastY = t.clientY;
      pos = Math.max(-room(), Math.min(room(), pos + dy));
      thumb.style.setProperty('--ty', pos + 'px');
      accWheel += -dy * SCROLL_GAIN * (1 + Math.min(Math.abs(dy), 30) * 0.05); // down = scroll down (wheel: negative = down)
      schedule();
    }, { passive: false });
    const end = e => {
      e.preventDefault();
      if (id === null || ![...e.changedTouches].some(x => x.identifier === id)) return;
      id = null; pos = 0; rail.classList.remove('drag'); thumb.style.setProperty('--ty', '0px');
    };
    rail.addEventListener('touchend', end, { passive: false });
    rail.addEventListener('touchcancel', end, { passive: false });

    document.querySelectorAll('[data-scroll]').forEach(btn => {
      const dir = Number(btn.dataset.scroll);              // 1 = up, -1 = down
      let delay = null, rep = null;
      const fire = () => { navigator.vibrate?.(6); send({ t: 'wheel', d: dir * 240 }); };
      const stop = () => { clearTimeout(delay); clearInterval(rep); btn.classList.remove('pressed'); };
      btn.addEventListener('pointerdown', e => { e.preventDefault(); btn.classList.add('pressed'); fire(); delay = setTimeout(() => { rep = setInterval(fire, 110); }, 380); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => btn.addEventListener(ev, stop));
      onAssistClick(btn, fire);
      btn.addEventListener('contextmenu', e => e.preventDefault());
    });
  })();

  // ---------- sheets ----------
  const openSheet = s => { s.hidden = false; setTimeout(() => s.querySelector('input')?.focus(), 50); };
  const closeSheets = () => { document.querySelectorAll('.sheet').forEach(s => (s.hidden = true)); document.activeElement?.blur(); autoOpened = false; };
  $('#kbBtn').addEventListener('click', () => { configureKb(null); openKb(false); });
  $('#addBtn').addEventListener('click', () => { $('#tMsg').textContent = ''; openSheet($('#addSheet')); });
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
    if (!$('#kbSheet').hidden) dismissedField = currentField; // don't re-pop for the same TV field
    closeSheets();
  }));
  document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => {
    if (e.target === s) { if (s.id === 'kbSheet') dismissedField = currentField; closeSheets(); }
  }));

  // ---------- keyboard: auto-pops when a text field is focused on the TV ----------
  const kb = $('#kbInput');
  let sent = '';            // what we've typed into the TV field so far
  let composing = false;
  let currentField = null;  // id of the focused TV field
  let dismissedField = null;
  let autoOpened = false;

  function classify(f) {
    if (!f) return 'text';
    const hay = `${f.name} ${f.label} ${f.autocomplete}`.toLowerCase();
    if (f.autocomplete === 'one-time-code' || /\b(otp|one.?time|verif\w*|2fa|mfa|pin|passcode|kode|code)\b/.test(hay) ||
        (f.maxlength > 0 && f.maxlength <= 8 && (f.inputmode === 'numeric' || f.type === 'tel' || f.type === 'number'))) return 'otp';
    if (f.type === 'password') return 'password';
    if (f.type === 'email' || /e-?mail|username|login/.test(hay)) return 'email';
    if (f.type === 'tel') return 'tel';
    if (f.type === 'number' || f.inputmode === 'numeric' || f.inputmode === 'decimal') return 'number';
    if (f.type === 'search' || /search|cari/.test(hay)) return 'search';
    if (f.type === 'url') return 'url';
    return 'text';
  }
  const KINDS = {
    otp:      { title: 'Verification code', type: 'text', mode: 'numeric', ac: 'one-time-code', ph: 'Enter code' },
    password: { title: 'Password', type: 'password', mode: '', ac: 'off', ph: 'Enter password' },
    email:    { title: 'Email', type: 'email', mode: 'email', ac: 'off', ph: 'name@example.com' },
    tel:      { title: 'Phone number', type: 'tel', mode: 'tel', ac: 'off', ph: 'Enter number' },
    number:   { title: 'Number', type: 'text', mode: 'numeric', ac: 'off', ph: 'Enter number' },
    search:   { title: 'Search', type: 'search', mode: 'search', ac: 'off', ph: 'Search…' },
    url:      { title: 'Web address', type: 'url', mode: 'url', ac: 'off', ph: 'https://' },
    text:     { title: 'Type on TV', type: 'text', mode: 'text', ac: 'off', ph: 'Tap here and type…' },
  };
  function configureKb(f) {
    const kind = classify(f);
    const k = KINDS[kind];
    // YouTube search: offer its voice search (uses the PC's microphone)
    const yt = !!(f && f.name === 'tv-search');
    $('#voiceBtn').hidden = !yt;
    $('#tabBtn').hidden = yt;
    $('#kbTitle').textContent = k.title;
    $('#kbLabel').textContent = f && f.label && f.label.toLowerCase() !== k.title.toLowerCase() ? f.label : '';
    kb.type = k.type;
    kb.inputMode = k.mode;
    kb.setAttribute('autocomplete', k.ac);
    kb.placeholder = k.ph;
    kb.removeAttribute('maxlength');
    if (f && f.maxlength > 1 && f.maxlength <= 64) kb.maxLength = f.maxlength;
    kb.value = ''; sent = '';
  }
  function openKb(auto) {
    autoOpened = auto;
    $('#addSheet').hidden = true;
    $('#kbSheet').classList.toggle('auto', auto);
    $('#kbSheet').hidden = false;
    kb.focus(); // iOS only raises its keyboard on a real tap, so this may just select the field
  }
  function onTvFocus(f) {
    if (f.editable) {
      const id = [f.type, f.name, f.label, f.maxlength].join('|');
      if (id === currentField && !$('#kbSheet').hidden) return; // same field, keep what's typed
      currentField = id;
      if (id === dismissedField) return;
      dismissedField = null;
      configureKb(f);
      openKb(true);
    } else {
      currentField = null; dismissedField = null;
      if (autoOpened && !$('#kbSheet').hidden) closeSheets();
      autoOpened = false;
    }
  }

  // Live typing: send only the difference between what the TV has and the input.
  function syncText() {
    if (composing) return;
    const v = kb.value;
    let p = 0;
    while (p < v.length && p < sent.length && v[p] === sent[p]) p++;
    const del = sent.length - p, add = v.slice(p);
    if (del > 0) send({ t: 'bs', n: del });
    if (add) send({ t: 'text', s: add });
    sent = v;
  }
  kb.addEventListener('input', syncText);
  $('#voiceBtn').addEventListener('click', () => { send({ t: 'voice' }); kb.blur(); });
  kb.addEventListener('compositionstart', () => { composing = true; });
  kb.addEventListener('compositionend', () => { composing = false; syncText(); });
  kb.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); syncText(); send({ t: 'key', k: 'enter' }); kb.value = ''; sent = ''; }
    else if (e.key === 'Backspace' && kb.value === '') send({ t: 'key', k: 'backspace' }); // delete text already on the TV
  });
  // the ⌫ / Enter buttons act on the TV directly, so reset our local mirror
  document.querySelectorAll('#kbSheet [data-key]').forEach(b => {
    const mirrorKey = () => {
      if (b.dataset.key === 'backspace' && kb.value) { kb.value = kb.value.slice(0, -1); sent = kb.value; }
      else if (b.dataset.key !== 'backspace') { kb.value = ''; sent = ''; }
    };
    b.addEventListener('pointerdown', mirrorKey); onAssistClick(b, mirrorKey);
  });

  // ---------- apps sheet (launch from phone) ----------
  // the same options without holding: turn on "App options", then pick an app
  let appsEdit = false;
  function setAppsEdit(on) { appsEdit = on; press($('#appsEdit'), on); $('#appsEdit').textContent = on ? 'Pick an app to change' : 'App options'; }
  $('#appsEdit').addEventListener('click', () => setAppsEdit(!appsEdit));
  async function loadApps() {
    setAppsEdit(false);
    try {
      const tiles = await (await fetch(`/api/tiles?k=${encodeURIComponent(key)}`)).json();
      $('#appsGrid').replaceChildren(...tiles.map(t => {
        const b = document.createElement('button');
        b.className = 'app';
        const img = new Image();
        img.alt = '';
        img.onerror = () => { const m = document.createElement('div'); m.className = 'mono'; m.textContent = t.name[0].toUpperCase(); img.replaceWith(m); };
        img.src = `/api/icon/${t.id}?k=${encodeURIComponent(key)}`;
        const label = document.createElement('span'); label.textContent = (t.locked ? '🔒 ' : '') + t.name;
        b.append(img, label);
        let holdT = null, held = false;
        b.addEventListener('pointerdown', () => { held = false; holdT = setTimeout(() => { held = true; navigator.vibrate?.(25); openOptions(t); }, 500); });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => b.addEventListener(ev, () => clearTimeout(holdT)));
        b.addEventListener('contextmenu', e => { e.preventDefault(); if (e.button < 0 || e.pointerType === '') openOptions(t); }); // the keyboard's Menu key
        b.addEventListener('click', () => { if (!held) (appsEdit ? openOptions : openApp)(t); });
        return b;
      }));
    } catch {}
  }
  const api = (url, body, method = 'POST') => fetch(url, {
    method, headers: { 'Content-Type': 'application/json', 'X-Remote-Key': key }, body: body ? JSON.stringify(body) : undefined,
  });
  async function openApp(t) {
    closeSheets();
    const r = await withPin('Open ' + t.name, pin => api('/api/open', { id: t.id, pin })).catch(() => null);
    if (r && r.error) notice(r.error);
  }

  // ---------- PIN ----------
  let pinDone = null, noticeT = null;
  function notice(text) { const n = $('#notice'); n.hidden = false; n.textContent = text; clearTimeout(noticeT); noticeT = setTimeout(() => { n.hidden = true; }, 4000); }
  function askPin(title, msg = '') {
    pinDone?.(null);
    $('#pinTitle').textContent = title; $('#pinMsg').textContent = msg; $('#pinInput').value = '';
    $('#pinSheet').hidden = false; $('#pinInput').focus();
    return new Promise(done => { pinDone = done; });
  }
  function endPin(v) { const f = pinDone; pinDone = null; $('#pinSheet').hidden = true; $('#pinInput').blur(); f?.(v); }
  $('#pinForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#pinInput').value.trim();
    if (!/^\d{4,8}$/.test(v)) { $('#pinMsg').textContent = 'The PIN is 4 to 8 digits'; return; }
    endPin(v);
  });
  $('#pinNo').addEventListener('click', () => endPin(null));
  $('#pinSheet').addEventListener('click', e => { if (e.target.id === 'pinSheet') endPin(null); });
  /** Run a request; when the PC asks for the PIN, ask for it and try again. Null = cancelled. */
  async function withPin(title, run) {
    let res = await run(), j = await res.json();
    while (j.pin) {
      const pin = await askPin(title, j.wrong || res.status === 429 ? j.error : '');
      if (!pin) return null;
      res = await run(pin); j = await res.json();
    }
    return j;
  }

  // ---------- profiles ----------
  let who = { active: '', pin: false, profiles: [] }, whoOpen = null, whoArm = null;
  function onProfiles(m) {
    who = m;
    const me = m.profiles.find(p => p.id === m.active);
    setSeed(me?.color);
    $('#whoRowSub').textContent = me ? `${me.name}${m.pin ? ' · PIN on' : ''}` : '';
    drawWho();
  }
  async function whoDo(title, run, done) {
    $('#whoMsg').textContent = 'Working…';
    const r = await withPin(title, run).catch(() => ({ error: 'The PC did not answer' }));
    $('#whoMsg').textContent = !r ? '' : r.error || done || '';
    return !!(r && r.ok);
  }
  const drawWho = () => keepFocus($('#whoList'), paintWho);
  function paintWho() {
    $('#pinSetText').textContent = who.pin ? 'Change PIN' : 'Set a PIN';
    $('#pinSetSub').textContent = who.pin ? 'For locked apps and profiles' : 'Then hold an app in ▦ to lock it';
    $('#pinOff').hidden = !who.pin;
    $('#whoList').replaceChildren(...who.profiles.flatMap(p => {
      const row = document.createElement('div'); row.className = 'who-item' + (p.id === who.active ? ' on' : '');
      row.innerHTML = '<button class="who-go"><i></i><span><b></b><small></small></span></button><button class="who-more" aria-label="Profile options">⋯</button>';
      row.querySelector('.who-more').setAttribute('aria-label', 'Options for ' + p.name); row.querySelector('.who-more').setAttribute('aria-expanded', whoOpen === p.id);
      const face = row.querySelector('i'); face.setAttribute('aria-hidden', 'true'); face.textContent = [...p.name][0].toUpperCase(); face.style.background = p.color;
      row.querySelector('b').textContent = p.name;
      row.querySelector('small').textContent = [p.id === who.active ? 'Watching now' : 'Tap to switch', p.ask ? 'asks for the PIN' : ''].filter(Boolean).join(' · ');
      row.querySelector('.who-go').addEventListener('click', () => whoDo(`Open ${p.name}'s profile`, pin => api('/api/profiles/switch', { id: p.id, pin }), `${p.name} is watching`));
      row.querySelector('.who-more').addEventListener('click', () => { whoOpen = whoOpen === p.id ? null : p.id; whoArm = null; drawWho(); });
      if (whoOpen !== p.id) return [row];
      const box = document.createElement('div'); box.className = 'who-edit';
      const button = (text, fn, cls = '') => { const b = document.createElement('button'); b.textContent = text; b.className = cls; b.addEventListener('click', fn); box.append(b); };
      const save = (body, done) => whoDo(`Change ${p.name}`, pin => api('/api/profiles/' + p.id, { ...body, pin }), done);
      button('Rename', () => { const n = $('#whoName').value.trim(); if (!n) { $('#whoMsg').textContent = 'Type the new name below, then tap Rename'; return $('#whoName').focus(); } save({ name: n }, 'Renamed').then(ok => { if (ok) $('#whoName').value = ''; }); });
      if (who.pin) button(p.ask ? "Don't ask for the PIN" : 'Ask for the PIN', () => save({ ask: !p.ask }, 'Saved'));
      if (p.id !== 'main') button(whoArm === p.id ? 'Tap again: deletes its sign-ins too' : 'Delete', () => {
        if (whoArm !== p.id) { whoArm = p.id; return drawWho(); }
        whoArm = null; whoDo(`Delete ${p.name}`, pin => api('/api/profiles/' + p.id, { pin }, 'DELETE'), 'Deleted');
      }, 'danger');
      return [row, box];
    }));
  }
  $('#whoRow').addEventListener('click', () => { $('#sysSheet').hidden = true; whoOpen = whoArm = null; $('#whoMsg').textContent = ''; drawWho(); $('#whoSheet').hidden = false; });
  $('#whoAdd').addEventListener('click', async () => {
    const name = $('#whoName').value.trim();
    if (await whoDo('Add a profile', pin => api('/api/profiles', { name, pin }), `${name} added`)) $('#whoName').value = '';
  });
  $('#pinSet').addEventListener('click', async () => {
    let cur;
    if (who.pin) { cur = await askPin('Current PIN'); if (!cur) return; }
    const next = await askPin(who.pin ? 'New PIN' : 'Choose a PIN', '4 to 8 digits'); if (!next) return;
    if ((await askPin('Type the PIN again')) !== next) { $('#whoMsg').textContent = 'The PINs are not the same. Nothing changed'; return; }
    const r = await (await api('/api/pin', { pin: cur, next })).json().catch(() => ({ error: 'The PC did not answer' }));
    $('#whoMsg').textContent = r.ok ? 'PIN saved' : r.error;
  });
  $('#pinOff').addEventListener('click', () => whoDo('Remove the PIN', pin => api('/api/pin', { pin, next: null }), 'PIN removed'));

  // ---------- Live TV: pick a channel on the phone, watch it on the TV ----------
  const TV = { channels: [], favs: [], recents: [], dead: new Set(), guide: {}, country: '', custom: false, chip: 'all', loading: 0 };
  const tvGet = path => fetch(path, { headers: { 'X-Remote-Key': key } }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const norm = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const catOf = c => { const x = String(c.group || '').split(';')[0].trim(); return !x || /^undefined$/i.test(x) ? 'Other' : x; };
  const nowOn = url => { const t = Date.now(); return (TV.guide[url] || []).find(p => p.s <= t && p.e > t); };
  const tvState = d => { TV.favs = d.favs || []; TV.recents = d.recents || []; TV.dead = new Set(d.dead || []); };
  async function loadTv(country) {
    const id = ++TV.loading;
    $('#tvMsg').textContent = 'Loading channels…';
    try {
      const d = await tvGet('/api/iptv/channels' + (country ? '?country=' + country : ''));
      if (id !== TV.loading) return;
      const other = d.country !== TV.country;
      Object.assign(TV, { channels: d.channels || [], country: d.country, custom: !!d.custom }); tvState(d);
      if (other) { TV.guide = {}; TV.chip = TV.favs.length && !country ? 'fav' : 'all'; }
      $('#tvMsg').textContent = TV.channels.length ? '' : 'No channels here' + (d.error ? ' (' + d.error + ')' : '');
      $('#tvCountry').hidden = TV.custom; $('#tvCountry').value = TV.country;
      drawTv(true); loadTvGuide(id);
    } catch { if (id === TV.loading) $('#tvMsg').textContent = 'Could not load the channels'; }
  }
  async function loadTvGuide(id) {
    try {
      const g = await tvGet('/api/iptv/guide?country=' + TV.country);
      if (id !== TV.loading) return;
      TV.guide = g.guide || {}; drawTv();
    } catch {}
  }
  async function refreshTv() {
    const id = TV.loading;
    try { const d = await tvGet('/api/iptv/state?country=' + TV.country); if (id === TV.loading) { tvState(d); drawTv(); loadTvGuide(id); } } catch {}
  }
  const drawTv = top => keepFocus($('#tvChips'), () => keepFocus($('#tvList'), () => paintTv(top)));
  function paintTv(top) {
    const live = TV.channels.filter(c => !TV.dead.has(c.url));
    const cats = [...new Set(live.map(catOf))].sort((a, b) => a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b));
    const chips = [...(TV.favs.length ? [['fav', '★ Favourites']] : []), ...(TV.recents.length ? [['recent', 'Recent']] : []), ['all', 'All'], ...cats.map(c => ['c:' + c, c])];
    if (!chips.some(c => c[0] === TV.chip)) TV.chip = 'all';
    $('#tvChips').replaceChildren(...chips.map(([id, label]) => {
      const b = document.createElement('button'); b.textContent = label; press(b, id === TV.chip);
      b.addEventListener('click', () => { TV.chip = id; $('#tvSearch').value = ''; drawTv(true); });
      return b;
    }));
    const words = norm($('#tvSearch').value).split(/\s+/).filter(Boolean);
    const list = words.length ? live.filter(c => { const p = nowOn(c.url), hay = norm(c.name + ' ' + catOf(c) + ' ' + (p ? p.t : '')); return words.every(w => hay.includes(w)); })
      : TV.chip === 'fav' ? TV.favs : TV.chip === 'recent' ? TV.recents : TV.chip === 'all' ? live : live.filter(c => 'c:' + catOf(c) === TV.chip);
    $('#tvList').replaceChildren(...list.slice(0, 400).map(c => {
      const row = document.createElement('div'); row.className = 'tv-row' + (TV.dead.has(c.url) ? ' dead' : '');
      const play = document.createElement('button'); play.className = 'tv-play';
      const mono = () => { const m = document.createElement('i'); m.className = 'mono'; m.setAttribute('aria-hidden', 'true'); m.textContent = (c.name.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase(); return m; };
      let pic = mono();
      if (c.logo) { pic = new Image(); pic.alt = ''; pic.loading = 'lazy'; pic.referrerPolicy = 'no-referrer'; pic.onerror = () => pic.replaceWith(mono()); pic.src = c.logo; }
      const p = nowOn(c.url), txt = document.createElement('span'), b = document.createElement('b'), s = document.createElement('small');
      b.textContent = c.name; s.textContent = p ? p.t : TV.dead.has(c.url) ? 'Not working lately' : catOf(c); s.className = p ? 'now' : '';
      txt.append(b, s); play.append(pic, txt);
      play.addEventListener('click', () => playTv(c));
      const on = TV.favs.some(f => f.url === c.url), star = document.createElement('button');
      star.className = 'tv-star' + (on ? ' on' : ''); star.textContent = on ? '★' : '☆'; star.setAttribute('aria-label', on ? `Remove ${c.name} from favourites` : `Add ${c.name} to favourites`);
      star.addEventListener('click', async () => {
        navigator.vibrate?.(8);
        const r = await api('/api/iptv/fav', { url: c.url, on: !on, country: c.country || TV.country }).catch(() => null);
        if (r && r.ok) { TV.favs = (await r.json()).favs; drawTv(); } else $('#tvMsg').textContent = 'Could not save the favourite';
      });
      row.append(play, star); return row;
    }));
    if (words.length || TV.channels.length) $('#tvMsg').textContent = list.length ? '' : 'Nothing found';
    if (top) $('#tvList').scrollTop = 0;
  }
  async function playTv(c) {
    $('#tvMsg').textContent = 'Opening ' + c.name + '…';
    const r = await withPin('Open Live TV', pin => api('/api/iptv/play', { url: c.url, country: c.country || TV.country, pin })).catch(() => ({ error: 'The TV did not answer' }));
    if (r && r.ok) return closeSheets();
    $('#tvMsg').textContent = r ? r.error : '';
  }
  $('#tvBtn').addEventListener('click', async () => {
    document.querySelectorAll('.sheet').forEach(s => (s.hidden = true));
    $('#tvSearch').value = ''; $('#tvSheet').hidden = false;
    loadTv(TV.country);
    if (!$('#tvCountry').options.length) {
      try { $('#tvCountry').replaceChildren(...(await tvGet('/api/iptv/countries')).map(c => new Option(c.name, c.code))); $('#tvCountry').value = TV.country; } catch {}
    }
  });
  $('#tvCountry').addEventListener('change', e => { $('#tvSearch').value = ''; loadTv(e.target.value); });
  $('#tvSearch').addEventListener('input', () => { clearTimeout(TV.t); TV.t = setTimeout(() => drawTv(true), 150); });
  $('#tvSearch').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  // ---------- sleep timer (runs on the PC) ----------
  let timerEnd = 0, timerAct = 'screen', timerSet = false;
  function onTimer(m) {
    timerEnd = m.left ? Date.now() + m.left : 0;     // time left, so the phone's clock doesn't have to match the PC's
    if (m.left || !timerSet) timerAct = m.action; timerSet = true;
    drawTimer();
  }
  function drawTimer() {
    const left = Math.max(0, timerEnd - Date.now()), min = Math.ceil(left / 60000);
    const text = min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
    $('#timerPill').hidden = !left; $('#timerPill').classList.toggle('soon', left > 0 && min <= 2);
    $('#timerPillText').textContent = left ? `${timerAct === 'pc' ? 'PC sleeps' : 'Screen off'} in ${text}` : '';
    $('#timerLabel').textContent = left ? `Sleep timer · ${text} left` : 'Sleep timer';
    document.querySelectorAll('#timerMins button').forEach(b => press(b, !left && b.dataset.min === '0'));
    document.querySelectorAll('#timerActs button').forEach(b => press(b, b.dataset.act === timerAct));
  }
  setInterval(drawTimer, 5000);
  document.querySelectorAll('#timerMins button').forEach(b => b.addEventListener('click', () => send({ t: 'timer', min: +b.dataset.min, action: timerAct })));
  document.querySelectorAll('#timerActs button').forEach(b => b.addEventListener('click', () => {
    timerAct = b.dataset.act;
    if (timerEnd > Date.now()) send({ t: 'timer', min: (timerEnd - Date.now()) / 60000, action: timerAct });
    drawTimer();
  }));
  $('#timerAdd').addEventListener('click', () => send({ t: 'timer', add: 15 }));
  $('#timerOpen').addEventListener('click', () => $('#sysBtn').click());

  // ---------- app options (long-press) ----------
  let optTile = null, removeArmed = false;
  function openOptions(t) {
    optTile = t; removeArmed = false;
    $('#optTitle').textContent = t.name;
    $('#optLockText').textContent = t.locked ? 'Remove the lock' : 'Lock with PIN';
    $('#optMsg').textContent = '';
    document.querySelector('[data-opt="remove"]').classList.remove('armed');
    $('#appsSheet').hidden = true;
    $('#optSheet').hidden = false;
  }
  document.querySelectorAll('[data-opt]').forEach(b => b.addEventListener('click', async () => {
    const t = optTile; if (!t) return;
    const o = b.dataset.opt;
    if (o === 'open') return openApp(t);
    if (o === 'lock') {
      const r = await withPin(t.locked ? `Unlock ${t.name}` : `Lock ${t.name}`, pin => api(`/api/tiles/${t.id}/lock`, { on: !t.locked, pin })).catch(() => null);
      if (r && r.ok) { t.locked = !t.locked; $('#optLockText').textContent = t.locked ? 'Remove the lock' : 'Lock with PIN'; }
      $('#optMsg').textContent = !r ? '' : r.ok ? (t.locked ? 'Locked' : 'Lock removed') : r.nopin ? 'Set a PIN first: ⏻ → Profiles & PIN' : r.error;
      return;
    }
    if (o === 'remove') {
      if (!removeArmed) { removeArmed = true; b.classList.add('armed'); $('#optMsg').textContent = `Tap again to remove “${t.name}”`; return; }
      await api('/api/tiles/' + t.id, null, 'DELETE');
      closeSheets(); return;
    }
    const body = o === 'first' ? { to: 0 } : { by: o === 'left' ? -1 : 1 };
    await api(`/api/tiles/${t.id}/move`, body);
    $('#optMsg').textContent = 'Moved';
    setTimeout(() => { if (!$('#optSheet').hidden) $('#optMsg').textContent = ''; }, 1200);
  }));

  $('#restoreApps').addEventListener('click', async () => {
    const r = await (await api('/api/tiles/restore', {})).json().catch(() => ({}));
    $('#restoreApps').textContent = r.restored?.length ? `Restored ${r.restored.join(', ')}` : 'Nothing to restore';
    setTimeout(() => ($('#restoreApps').textContent = 'Restore removed built-in apps'), 2500);
    loadApps();
  });

  // ---------- support PCTV Home (pay what you want) ----------
  // The phone never decides anything: it shows what the PC reports and sends
  // pasted codes to the PC, which checks the signature.
  const ID = /^(id|ms)\b/i.test(navigator.language || '');
  const T = ID ? {
    supTitle: 'Dukung PCTV Home',
    supPitch: 'PCTV Home gratis dan dibuat sendiri oleh satu developer. Kalau aplikasinya bermanfaat, traktir kopi biar update terus jalan.',
    supAmount: 'Dukung developer, mulai Rp 20.000, seikhlasnya.',
    supPay: 'Dukung sekarang',
    supCodeLabel: 'Sudah dukung? Tempel kode buka kunci di sini',
    supRedeem: 'Buka kunci',
    supDid: 'ID perangkat (kirim ke developer saat minta kode)',
    supCopy: 'Salin',
    supCopied: 'Tersalin',
    supLater: 'Nanti saja',
    thxTitle: 'Terima kasih sudah mendukung PCTV Home!',
    thxBody: 'Dukunganmu bikin PCTV Home terus berkembang. Tanda di layar TV sudah hilang. Selamat menonton!',
    thxOk: 'Sama-sama',
    rowLocked: 'Dukung PCTV Home', rowLockedSub: 'Seikhlasnya, mulai Rp 20.000',
    rowOk: 'Supporter ♥', rowOkSub: 'Terima kasih sudah mendukung',
    checking: 'Memeriksa kode…',
    reasons: { malformed: 'Kodenya tidak lengkap. Salin ulang seluruh kode.', 'bad-signature': 'Kode tidak valid.',
      'wrong-device': 'Kode ini untuk perangkat lain. Cek ID perangkat di bawah.', unsupported: 'Kode dari versi lebih baru. Perbarui PCTV Home.',
      'slow-down': 'Terlalu banyak percobaan, tunggu sebentar.', disabled: 'Fitur ini belum aktif.', empty: 'Tempel kodenya dulu.' },
  } : {
    supTitle: 'Support PCTV Home',
    supPitch: 'PCTV Home is free and made by one developer. If it\'s useful to you, chip in so the updates keep coming.',
    supAmount: 'Pay what you want, from Rp 20,000 (about $1.25).',
    supPay: 'Support now',
    supCodeLabel: 'Already supported? Paste your unlock code',
    supRedeem: 'Unlock',
    supDid: 'Device ID (send it to the developer to get a code)',
    supCopy: 'Copy',
    supCopied: 'Copied',
    supLater: 'Not now',
    thxTitle: 'Thank you for supporting PCTV Home!',
    thxBody: 'Your support keeps PCTV Home going. The note on the TV is gone. Enjoy!',
    thxOk: 'You\'re welcome',
    rowLocked: 'Support PCTV Home', rowLockedSub: 'Pay what you want',
    rowOk: 'Supporter ♥', rowOkSub: 'Thanks for supporting',
    checking: 'Checking the code…',
    reasons: { malformed: 'The code is incomplete. Copy the whole code again.', 'bad-signature': 'That code isn\'t valid.',
      'wrong-device': 'This code is for another device. Check the device ID below.', unsupported: 'This code is from a newer version. Update PCTV Home.',
      'slow-down': 'Too many tries, wait a minute.', disabled: 'Not available yet.', empty: 'Paste the code first.' },
  };
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = T[el.dataset.i18n]; });
  let sup = null;
  function onSupporter(m) {
    sup = m;
    $('#supRow').hidden = !m.enabled || m.unlocked;   // a supporter gets a quiet note beside the version
    $('#supBadge').hidden = !m.unlocked;
    $('#supRowTitle').textContent = m.unlocked ? T.rowOk : T.rowLocked;
    $('#supRowSub').textContent = m.unlocked ? T.rowOkSub : T.rowLockedSub;
    $('#supRow').classList.toggle('on', !!m.unlocked);
    $('#supDid').textContent = m.deviceId;
    const u = new URL(m.supportUrl, location.href); u.searchParams.set('did', m.deviceId);
    $('#supPay').href = u.href;
    if (m.unlocked) {
      $('#supSheet').hidden = true;
      if (m.showThanks) { closeSheets(); $('#thxSheet').hidden = false; }
    } else if (m.prompt) {
      setTimeout(() => { if (document.querySelectorAll('.sheet:not([hidden])').length === 0) openSupport(); }, 1500);
    }
  }
  function openSupport() {
    if (!sup || sup.unlocked) return;
    closeSheets();
    $('#supMsg').textContent = ''; $('#supMsg').className = 'msg';
    $('#supSheet').hidden = false;
  }
  function onRedeem(m) {
    $('#supRedeem').disabled = false;
    if (m.ok) { $('#supCode').value = ''; return; } // the 'supporter' broadcast brings the thank-you
    $('#supMsg').textContent = T.reasons[m.reason] || T.reasons['bad-signature'];
    $('#supMsg').className = 'msg bad';
  }
  $('#supRedeem').addEventListener('click', () => {
    const code = $('#supCode').value.trim();
    if (!code) { $('#supMsg').textContent = T.reasons.empty; return; }
    $('#supRedeem').disabled = true;
    $('#supMsg').textContent = T.checking; $('#supMsg').className = 'msg';
    send({ t: 'supporter:redeem', code });
    setTimeout(() => ($('#supRedeem').disabled = false), 4000);
  });
  $('#supCopy').addEventListener('click', async () => {
    const id = $('#supDid').textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(id); ok = true; } catch {}
    if (!ok) { // http:// pages have no clipboard API on most phones
      const t = document.createElement('textarea');
      t.value = id; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); t.setSelectionRange(0, id.length);
      try { ok = document.execCommand('copy'); } catch {}
      t.remove();
    }
    if (ok) { $('#supCopy').textContent = T.supCopied; setTimeout(() => ($('#supCopy').textContent = T.supCopy), 1500); }
    else { // last resort: select it so the user can copy by hand
      const r = document.createRange(); r.selectNodeContents($('#supDid'));
      getSelection().removeAllRanges(); getSelection().addRange(r);
    }
  });
  $('#supLater').addEventListener('click', closeSheets);
  $('#thxSheet').addEventListener('click', e => { if (e.target === $('#thxSheet')) send({ t: 'supporter:thanked' }); });
  $('#thxOk').addEventListener('click', () => { send({ t: 'supporter:thanked' }); closeSheets(); });
  $('#supRow').addEventListener('click', () => { if (sup && !sup.unlocked) openSupport(); });

  // ---------- PC status strip ----------
  const pingClass = ms => ms == null ? 'bad' : ms < 40 ? 'good' : ms < 100 ? 'ok' : 'bad';
  const esc = t => String(t).replace(/[<>&"]/g, '');
  function wifiIcon(signal) {
    const lvl = signal == null ? 3 : signal >= 70 ? 3 : signal >= 45 ? 2 : signal >= 20 ? 1 : 0;
    return `<svg class="wifi-ico" viewBox="0 0 24 24"><path class="bar ${lvl >= 3 ? 'on' : ''}" d="M2.5 9a14 14 0 0119 0"/><path class="bar ${lvl >= 2 ? 'on' : ''}" d="M5.5 12.5a9.5 9.5 0 0113 0"/><path class="bar ${lvl >= 1 ? 'on' : ''}" d="M8.6 16a5 5 0 016.8 0"/><circle cx="12" cy="19.3" r="1.2" fill="currentColor" stroke="none"/></svg>`;
  }
  function batIcon(pct, charging) {
    const w = Math.max(1.5, 15 * (pct || 0) / 100);
    return `<svg class="bat-ico" viewBox="0 0 26 18"><rect x="1" y="2" width="20" height="14" rx="3"/><path d="M23.5 7v4"/><rect class="lvl" x="3.5" y="4.5" width="${w}" height="9" rx="1.2"/>${charging ? '<path d="M12.5 3.5l-3 6h3l-1.5 5 4-6.5h-3l1.5-4.5z" fill="#0d0f13" stroke="none"/>' : ''}</svg>`;
  }
  function renderStats(st) {
    const n = st.net || {}, b = st.battery || {};
    const ping = st.pingInternet;
    if (n.type === 'none') $('#psNet').innerHTML = `${wifiIcon(0)}<b>PC offline</b>`;
    else {
      const name = n.type === 'wifi' ? (n.ssid || 'Wi-Fi') : 'Ethernet';
      const sig = n.type === 'wifi' && n.signal != null ? `${n.signal}%` : '';
      $('#psNet').innerHTML = `${n.type === 'wifi' ? wifiIcon(n.signal) : '<svg viewBox="0 0 24 24"><rect x="4" y="9" width="16" height="10" rx="2"/><path d="M8 9V5h8v4"/></svg>'}<b>${esc(name)}</b><span>${sig}</span><span class="ping ${pingClass(ping)}">${ping == null ? '—' : ping + ' ms'}</span>`;
    }
    if (b.present) {
      const low = b.percent != null && b.percent <= 20 && !b.plugged;
      const el = $('#psBat');
      el.className = 'ps ' + (b.charging || b.plugged ? 'bat-chg' : low ? 'bat-low' : '');
      const left = !b.plugged && b.minutesLeft ? `<span>${Math.floor(b.minutesLeft / 60)}h ${b.minutesLeft % 60}m</span>` : (b.plugged ? '<span>Plugged in</span>' : '');
      el.innerHTML = `${batIcon(b.percent, b.charging || b.plugged)}<b>${b.percent ?? '?'}%</b>${left}`;
    } else $('#psBat').innerHTML = '';
  }


  // ---------- app updates (system menu row + dot on the ⏻ button) ----------
  let upd = null, updArmT = null;
  function onUpdate(u) {
    upd = u;
    const row = $('#updRow'), st = u.status;
    row.hidden = st === 'unsupported';
    row.classList.remove('ready', 'available', 'error', 'armed');
    row.disabled = st === 'checking' || st === 'downloading';
    const ago = u.lastChecked ? ` · checked ${Math.max(1, Math.round((Date.now() - u.lastChecked) / 60000))} min ago` : '';
    let title = 'Check for updates', sub = `You have v${u.current}${ago}`;
    if (st === 'checking') { title = 'Checking for updates…'; sub = `You have v${u.current}`; }
    else if (st === 'downloading') { title = `Downloading v${u.version}…`; sub = `${u.percent}%. The TV keeps working meanwhile`; }
    else if (st === 'ready') { title = `Restart to update to v${u.version}`; sub = 'Installs in a moment; TV Home restarts'; row.classList.add('ready'); }
    else if (st === 'available') { title = u.canInstall ? `Update to v${u.version}` : `New version v${u.version}`; sub = u.canInstall ? 'Tap to download it' : 'Opens the download page on the PC'; row.classList.add('available'); }
    else if (st === 'error') { title = 'Update failed. Tap to retry'; sub = u.error || ''; row.classList.add('error'); }
    $('#updTitle').textContent = title; $('#updSub').textContent = sub;
    $('#sysBtn').classList.toggle('has-update', st === 'ready' || st === 'available');
  }
  $('#updRow').addEventListener('click', () => {
    if (!upd) return;
    const row = $('#updRow');
    if (upd.status === 'ready' && !row.classList.contains('armed')) { // a restart interrupts what's playing: ask once
      row.classList.add('armed'); $('#updSub').textContent = 'Tap again to restart the TV app now';
      clearTimeout(updArmT); updArmT = setTimeout(() => onUpdate(upd), 4000);
      return;
    }
    clearTimeout(updArmT);
    $('#sysMsg').textContent = 'Working…';
    send({ t: 'sys', a: ['ready', 'available'].includes(upd.status) ? 'update-install' : 'update-check' });
  });

  // ---------- system menu ----------
  let armed = null, armT = null;
  document.querySelectorAll('[data-sys]').forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.sys;
    if (b.dataset.confirm && armed !== b) { // dangerous: tap twice to confirm
      document.querySelectorAll('.sys.armed').forEach(x => x.classList.remove('armed'));
      armed = b; b.classList.add('armed');
      $('#sysMsg').textContent = b.dataset.confirm + ' Tap again to confirm.';
      clearTimeout(armT); armT = setTimeout(() => { b.classList.remove('armed'); armed = null; $('#sysMsg').textContent = ''; }, 4000);
      return;
    }
    armed = null; b.classList.remove('armed');
    $('#sysMsg').textContent = 'Working…';
    send({ t: 'sys', a });
  }));
  function setIncognito(on) {
    $('#incogSys').classList.toggle('on', !!on);
    $('#incogSys').setAttribute('aria-pressed', !!on);
    $('#incogSysSub').textContent = on ? 'On' : 'Off';
    document.body.classList.toggle('incognito', !!on);
  }
  function onSysAck(m) {
    if ((m.a === 'restart-app' || m.a === 'restart-tv') && !m.ok) { setStatus(true, m.msg); }
    $('#sysMsg').textContent = m.ok ? m.msg : 'Failed: ' + m.msg;
    if (m.ok && (m.a === 'reboot' || m.a === 'shutdown')) $('#sysCancel').hidden = false;
    if (m.a === 'cancel-power') $('#sysCancel').hidden = true;
  }
  async function loadScreens() {
    try {
      const ds = await (await fetch(`/api/displays?k=${encodeURIComponent(key)}`)).json();
      $('#sysScreens').hidden = !(ds.length > 1);
      $('#sysScreenList').replaceChildren(...ds.map(d => {
        const b = document.createElement('button');
        press(b, !!d.current);
        b.innerHTML = '<b></b><small></small>';
        b.querySelector('b').textContent = d.name;
        b.querySelector('small').textContent = `${d.width}×${d.height}`;
        b.addEventListener('click', async () => {
          if (d.current) return;
          $('#sysMsg').textContent = `Moving TV Home to ${d.name}…`;
          await fetch('/api/displays', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Remote-Key': key }, body: JSON.stringify({ id: d.id }) });
          setTimeout(loadScreens, 1500);
        });
        return b;
      }));
    } catch {}
  }

  // the "for you" rows on the TV's Home, per profile
  // ---------- pop-ups and forced redirects ----------
  let blockedUrl = '', blockedT = null;
  function onBlocked(m) {
    const n = $('#blocked');
    n.querySelector('span').textContent = m.site ? `Stopped ${m.site} from opening` : 'Stopped a pop-up';
    blockedUrl = m.url; n.querySelector('button').hidden = !m.url; n.hidden = false;
    clearTimeout(blockedT); blockedT = setTimeout(() => { n.hidden = true; }, 7000);
  }
  $('#blocked button').addEventListener('click', async () => {
    const url = blockedUrl; $('#blocked').hidden = true;
    const r = await withPin('Open this site', pin => api('/api/open-url', { url, pin })).catch(() => ({ error: 1 }));
    if (r && (r.error || r.ok === false)) notice('Could not open it on the TV');
  });
  let guardOn = true;
  function drawGuard(on) {
    guardOn = on; $('#guardSys').setAttribute('aria-pressed', on);
    $('#guardSys small').textContent = on ? 'On' : 'Off';
  }
  drawGuard(true);
  $('#guardSys').addEventListener('click', async () => {
    try {
      const r = await (await api('/api/guard', { on: !guardOn })).json(); drawGuard(r.on);
      $('#sysMsg').textContent = r.on ? 'Pop-ups and redirects to other sites are stopped' : 'Sites can open pop-ups and other sites';
    } catch { $('#sysMsg').textContent = 'The PC did not answer'; }
  });
  const loadGuard = async () => { try { drawGuard((await (await api('/api/guard', null, 'GET')).json()).on); } catch {} };
  const feedBtns = [...document.querySelectorAll('[data-feed]')];
  function drawFeed(b, on) {
    const name = b.dataset.feed === 'netflix' ? 'Netflix' : 'YouTube';
    b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', `${name} row on the TV's Home`);
    b.querySelector('small').textContent = on ? 'On' : 'Off';
    return on ? `${name} row is on. It updates each time ${name} opens` : `${name} row is off and its list is forgotten`;
  }
  const loadFeed = async () => { try { const f = await (await api('/api/feed', null, 'GET')).json(); feedBtns.forEach(b => drawFeed(b, f[b.dataset.feed].on)); } catch {} };
  feedBtns.forEach(b => { drawFeed(b, true); b.addEventListener('click', async () => {
    try { $('#sysMsg').textContent = drawFeed(b, (await (await api('/api/feed', { site: b.dataset.feed, on: b.getAttribute('aria-pressed') !== 'true' })).json()).on); } catch { $('#sysMsg').textContent = 'The TV did not answer'; }
  }); });

  $('#sysBtn').addEventListener('click', () => {
    loadScreens(); loadFeed(); loadGuard();
    document.querySelectorAll('.sheet').forEach(s => (s.hidden = true));
    $('#sysMsg').textContent = '';
    $('#sysSheet').hidden = false;
  });

  $('#appsBtn').addEventListener('click', () => { loadApps(); $('#kbSheet').hidden = true; $('#addSheet').hidden = true; $('#appsSheet').hidden = false; });

  $('#tUrl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#tOpen').click(); } });
  $('#tOpen').addEventListener('click', async () => {
    const url = $('#tUrl').value.trim();
    if (!url) { $('#tMsg').textContent = 'Type a web address or something to search'; return; }
    const r = await withPin('Open this site', pin => api('/api/open-url', { url, tv: $('#tTv').checked, pin })).catch(() => ({ error: 1 }));
    if (!r) return;
    if (r.error) { $('#tMsg').textContent = 'Type a web address or something to search'; return; }
    closeSheets();
  });
  $('#tSave').addEventListener('click', async () => {
    const url = $('#tUrl').value.trim();
    if (!url) { $('#tMsg').textContent = 'Type a web address or a name'; return; }
    try {
      const r = await fetch('/api/tiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Remote-Key': key },
        body: JSON.stringify({ name: $('#tName').value, url, icon: $('#tIcon').value.trim(), tv: $('#tTv').checked }),
      });
      if (!r.ok) throw new Error((await r.json()).error || r.status);
      $('#tMsg').textContent = 'Added - it is on the TV now';
      $('#tName').value = ''; $('#tUrl').value = ''; $('#tIcon').value = ''; $('#tTv').checked = false;
    } catch (err) { $('#tMsg').textContent = 'Failed: ' + err.message; }
  });

  Pattern.start();
})();
