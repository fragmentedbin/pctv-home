// The living background: one set of soft shapes that keeps rearranging itself into different patterns.
// It glides for a few seconds, then rests: at rest nothing is drawn, so it costs an old PC next to nothing.
(() => {
  const N = 40, P = 60, TAU = Math.PI * 2, FRAME = 1000 / 31, REST = 8000;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
  canvas.className = 'pattern'; canvas.setAttribute('aria-hidden', 'true');
  const probe = document.createElement('i'); probe.hidden = true;
  const rnd = (a, b) => a + Math.random() * (b - a), mix = (a, b, t) => a + (b - a) * t;

  // ---------- shapes, as a radius for every angle ----------
  const round = () => 1;
  const petals = (n, a) => t => 1 - a + a * Math.cos(n * t);            // flower, scallop, clover
  const pill = (len, th) => t => {                                      // a bar with round ends
    const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t)), d = len - th;
    if (s * d <= th * c) { const q = th * th - d * d * s * s; if (q >= 0) return d * c + Math.sqrt(q); }
    return th / s;
  };
  const squircle = t => 1 / Math.pow(Math.abs(Math.cos(t)) ** 4 + Math.abs(Math.sin(t)) ** 4, 1 / 4);
  const FORMS = [petals(8, .09), petals(4, .2), squircle, petals(12, .06), round, petals(6, .14), petals(5, .16), pill(1.25, .55)];
  const pick = a => a[Math.random() * a.length | 0];
  const gone = i => ({ x: (i * .618) % 1, y: (i * .381) % 1, r: 0, form: round, turn: 0, line: 0, c: i % 4 });

  // ---------- patterns: where the shapes go. w/h: the screen in units of its own size ----------
  const SCENES = [
    function garden(i, w, h) {                                          // a few big ones, spread out
      const cols = w > h ? 4 : 2, rows = w > h ? 2 : 4; if (i >= cols * rows) return i < 14 ? { ...gone(i), x: rnd(0, 1), y: rnd(0, 1), r: rnd(.02, .045), form: pick(FORMS) } : gone(i);
      return { x: (i % cols + rnd(.2, .8)) / cols, y: ((i / cols | 0) + rnd(.15, .85)) / rows, r: rnd(.13, .24), form: FORMS[(i + (Math.random() * 3 | 0)) % FORMS.length], turn: rnd(-1, 1), line: i % 3 === 2 ? .022 : 0, c: i % 4 };
    },
    function dots(i, w, h, k) {                                         // a grid whose dots swell in a wave
      const cols = w > h ? 8 : 5, rows = w > h ? 5 : 8, x = i % cols, y = i / cols | 0;
      const s = .5 + .5 * Math.sin(x * .9 + y * 1.2 + k); return { x: (x + .5) / cols, y: (y + .5) / rows, r: .012 + .058 * s * s, form: s > .6 ? petals(8, .09) : round, turn: k, line: 0, c: (x + y) % 4 };
    },
    function rings(i, w, h, k) {                                        // ripples from two corners
      if (i > 13) return gone(i); const b = i % 2, j = i >> 1;
      return { x: b ? .06 : .9, y: b ? 1.02 : .12, r: .09 + j * .115, form: petals(b ? 10 : 8, .05), turn: (j % 2 ? 1 : -1) * k * .3 + j * .15, line: .034, c: j % 4 };
    },
    function rain(i, w, h, k) {                                         // slanted pills
      if (i > 25) return gone(i); const cols = w > h ? 9 : 5, x = i % cols, y = i / cols | 0;
      return { x: (x + .5 + (y % 2) * .5) / cols, y: ((y + .5) / Math.ceil(26 / cols)) + .06 * Math.sin(x * 2 + k), r: .1 + .035 * Math.sin(i * 2.4 + k), form: pill(1, .3), turn: -Math.PI / 4, line: i % 5 === 3 ? .012 : 0, c: (i * 3) % 4 };
    },
  ];

  // ---------- state ----------
  const live = Array.from({ length: N }, (_, i) => { const g = gone(i); return { x: g.x, y: g.y, r: 0, turn: 0, line: 0, c: i % 4, pts: new Float32Array(P).fill(1) }; });
  let from = null, goal = null, start = 0, span = 0, raf = 0, last = 0, timer = 0, scene = Math.random() * SCENES.length | 0, step = 0, W = 1, H = 1, scale = 1, opts = {};
  let ink = null, inkFrom = null, inkGoal = null, nudge = { x: 0, y: 0 };
  const busy = () => document.hidden || document.documentElement.classList.contains('saving') || !!opts.paused?.();

  function colours() {
    const one = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    return [1, 2, 3, 4].map(n => { probe.style.color = `var(--pat-${n})`; one.fillStyle = '#000'; one.fillStyle = getComputedStyle(probe).color; one.fillRect(0, 0, 1, 1); return [...one.getImageData(0, 0, 1, 1).data].slice(0, 3); });
  }
  function draw() {
    cx.clearRect(0, 0, W, H); const u = Math.sqrt(W * H);
    for (const [i, b] of live.entries()) {
      if (b.r < .002) continue;
      const depth = .4 + (i % 5) * .15, X = b.x * W + nudge.x * depth * u, Y = b.y * H + nudge.y * depth * u, R = b.r * u;
      cx.beginPath();
      for (let k = 0; k <= P; k++) { // through the midpoints, so 60 points look like a curve
        const a = k % P, n = (k + 1) % P, ta = a / P * TAU + b.turn, tn = n / P * TAU + b.turn;
        const ax = X + Math.cos(ta) * b.pts[a] * R, ay = Y + Math.sin(ta) * b.pts[a] * R, mx = (ax + X + Math.cos(tn) * b.pts[n] * R) / 2, my = (ay + Y + Math.sin(tn) * b.pts[n] * R) / 2;
        if (k) cx.quadraticCurveTo(ax, ay, mx, my); else cx.moveTo(mx, my);
      }
      const rgb = `rgb(${ink[b.c].map(Math.round).join()})`;
      if (b.line > .001) { cx.strokeStyle = rgb; cx.lineWidth = b.line * u; cx.stroke(); } else { cx.fillStyle = rgb; cx.fill(); }
    }
  }
  const snapshot = () => live.map(b => ({ ...b, pts: b.pts.slice() }));
  function frame(now) {
    raf = 0; if (busy()) { rest(); return; }
    if (now - last < FRAME - 4 && now - start < span) { raf = requestAnimationFrame(frame); return; }
    last = now; const q = span ? Math.min(1, (now - start) / span) : 1, e = q < .5 ? 4 * q ** 3 : 1 - (-2 * q + 2) ** 3 / 2;
    live.forEach((b, i) => { const f = from[i], g = goal[i];
      for (const key of ['x', 'y', 'r', 'turn', 'line']) b[key] = mix(f[key], g[key], e);
      for (let k = 0; k < P; k++) b.pts[k] = mix(f.pts[k], g.pts[k], e); });
    nudge.x = mix(nudge.fx || 0, nudge.gx || 0, e); nudge.y = mix(nudge.fy || 0, nudge.gy || 0, e);
    ink = inkFrom.map((c, i) => c.map((v, k) => mix(v, inkGoal[i][k], e)));
    draw(); if (q < 1) raf = requestAnimationFrame(frame); else rest();
  }
  function rest() { clearTimeout(timer); if (!still.matches) timer = setTimeout(next, REST); }
  function glide(ms) { // from wherever everything is now, to the goal
    from = snapshot(); inkFrom = ink || colours(); inkGoal = colours(); ink ||= inkFrom; nudge.fx = nudge.x; nudge.fy = nudge.y;
    clearTimeout(timer); start = performance.now(); last = 0; span = still.matches ? 0 : ms; if (!raf) raf = requestAnimationFrame(frame);
  }
  function arrange() {
    const k = step * .9;
    goal = Array.from({ length: N }, (_, i) => { const s = SCENES[scene](i, W, H, k); return { ...s, pts: Float32Array.from({ length: P }, (_, a) => s.form(a / P * TAU)) }; });
    live.forEach((b, i) => { if (b.r < .002) { b.c = goal[i].c; b.x = goal[i].x; b.y = goal[i].y; } });
  }
  function next() { // two variations of a pattern, then the next pattern
    if (busy()) return rest();
    if (++step % 3 === 0) scene = (scene + 1) % SCENES.length;
    arrange(); glide(3600);
  }
  function size() {
    scale = Math.min(devicePixelRatio || 1, 1.25); W = canvas.width = Math.max(1, Math.round(innerWidth * scale)); H = canvas.height = Math.max(1, Math.round(innerHeight * scale));
    arrange(); glide(0);
  }
  window.Pattern = {
    // host: where the canvas goes; paused(): true while something covers it
    start(host = document.body, o = {}) {
      opts = o; host.append(canvas); document.body.append(probe); size(); let t = 0;
      addEventListener('resize', () => { clearTimeout(t); t = setTimeout(size, 150); });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) rest(); });
      still.addEventListener('change', () => (still.matches ? clearTimeout(timer) : rest()));
      new MutationObserver(() => { if (goal && ink) glide(900); }).observe(document.documentElement, { attributeFilter: ['style'] }); // new colours
    },
    // the shapes lean away from where you go (0..1), like looking around a corner
    lean(x, y) { if (!goal || still.matches || busy()) return; nudge.gx = (.5 - x) * .09; nudge.gy = (.5 - y) * .06; goal.forEach((g, i) => { g.turn += i % 2 ? .22 : -.22; }); glide(1100); },
    show(n) { scene = n % SCENES.length; step++; arrange(); glide(0); },
    get drawing() { return !!raf; },
  };
})();
