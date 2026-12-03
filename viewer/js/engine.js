// Story engine: progress bars, timing, tap/hold/keyboard navigation,
// transitions and count-up numbers.
//
// URL hash options: #s=<slide id> start there · safe (names hidden) ·
// still (no motion, for screenshots) · record (hide controls, for screen
// recordings) · reel (the highlight reel for videos; reel=a,b,c picks slides) ·
// card (show only the share card) · nocost (hide the API estimate)

const STILL = PARAMS.has('still');
const REEL_MODE = STATE.reel;
const RECORD = PARAMS.has('record') || REEL_MODE;
if (STILL) document.body.classList.add('still');
if (RECORD) document.body.classList.add('record');

const frameEl = $('#frame');
const slidesEl = $('#slides');
const progressEl = $('#progress');
const btnSafe = $('#btn-safe');
const btnPause = $('#btn-pause');

function hasSlide(s) {
  try {
    return !s.when || !!s.when();
  } catch (e) {
    console.error('slide check failed:', s.id, e);
    return false;
  }
}

/** The full story, or the highlight reel: its own order and pace, ending on a held slide. */
function pickStory() {
  if (!REEL_MODE) return SLIDES.filter((s) => !s.reelOnly && hasSlide(s));
  const custom = PARAMS.get('reel');
  // reel=a,b,c or reel=a:3,b:4.5 (seconds per slide)
  const plan = custom ? custom.split(',').map((x) => [x.split(':')[0].trim(), Number(x.split(':')[1]) || 0]) : REEL;
  const out = [];
  for (const [id, sec] of plan) {
    const s = SLIDES.find((x) => x.id === id);
    if (s && hasSlide(s)) out.push({ ...s, dur: sec || Math.min(s.dur || 7, 5), hold: false });
  }
  if (out.length) out[out.length - 1].hold = true;
  return out;
}

const story = pickStory();

const segs = story.map(() => progressEl.appendChild(h('div', { class: 'seg' }, h('i'))));

let idx = -1;
let cur = null;
let elapsed = 0;
let lastTick = 0;
let paused = false;
let held = false;
let hiddenPause = false;

const HOLD_MS = 220;

// requestAnimationFrame can stall in headless browsers and some screen-capture
// setups, so every frame races it against a short timer; whichever fires first wins.
function nextFrame(fn) {
  let done = false;
  let timer = 0;
  const id = requestAnimationFrame((t) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    fn(t);
  });
  timer = setTimeout(() => {
    if (done) return;
    done = true;
    cancelAnimationFrame(id);
    fn(performance.now());
  }, 50);
}

function slideMs(s) {
  return (s.dur || 7) * 1000;
}

/** When a count-up should start: after its reveal transition begins. */
function revealDelay(el) {
  const host = el.closest('.r');
  if (!host) return 250;
  const i = Number(host.style.getPropertyValue('--i')) || 0;
  const base = host.classList.contains('later') ? 2600 : host.classList.contains('late') ? 1500 : 220;
  return i * 120 + base;
}

function runCounts(root, instant) {
  for (const el of $$('[data-count]', root)) {
    const target = Number(el.dataset.count) || 0;
    const f = FORMATS[el.dataset.fmt] || fmt;
    const pre = el.dataset.prefix || '';
    const suf = el.dataset.suffix || '';
    const set = (v) => {
      el.textContent = pre + f(v) + suf;
    };
    if (instant || !target) {
      set(target);
      continue;
    }
    const t0 = performance.now() + revealDelay(el) + (Number(el.dataset.delay) || 0);
    const dur = target > 50 ? 1800 : 1100;
    set(0);
    const tick = (now) => {
      if (!el.isConnected) return;
      const p = Math.min(1, Math.max(0, (now - t0) / dur));
      const eased = p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);
      set(Number.isInteger(target) ? Math.round(target * eased) : target * eased);
      if (p < 1) nextFrame(tick);
    };
    nextFrame(tick);
  }
}

function buildSlide(s) {
  const th = s.theme || {};
  return h('section', {
    class: 'slide',
    'data-id': s.id,
    'aria-roledescription': 'slide',
    style: { '--bg': th.bg, '--fg': th.fg, '--accent': th.accent },
  }, s.build());
}

function paintProgress() {
  segs.forEach((seg, i) => {
    const fill = i < idx ? 1 : i > idx ? 0 : Math.min(1, elapsed / slideMs(story[idx]));
    seg.firstChild.style.transform = `scaleX(${fill})`;
  });
}

/** Show slide n. origin: {x, y} in % for the wipe; back: going backwards. */
function show(n, origin, back) {
  if (n < 0 || n >= story.length) return;
  const s = story[n];
  let el;
  try {
    el = buildSlide(s);
  } catch (e) {
    console.error('slide failed:', s.id, e);
    story.splice(n, 1);
    segs.splice(n, 1)[0].remove();
    if (story.length) show(Math.min(n, story.length - 1), origin, back);
    return;
  }
  if (origin) {
    el.style.setProperty('--ox', `${origin.x}%`);
    el.style.setProperty('--oy', `${origin.y}%`);
  }
  const prev = cur;
  for (const old of $$('.slide.is-leaving', slidesEl)) old.remove();
  slidesEl.appendChild(el);
  void el.offsetWidth; // commit the hidden state so reveals transition in
  el.classList.add('is-active');
  if (prev) {
    prev.classList.add('is-leaving');
    if (STILL) prev.remove();
    else {
      el.classList.add('is-entering');
      if (back) el.classList.add('from-back');
      const done = () => {
        prev.remove();
        el.classList.remove('is-entering', 'from-back');
      };
      el.addEventListener('animationend', (e) => e.target === el && done(), { once: false });
      setTimeout(done, 900);
    }
  }
  cur = el;
  idx = n;
  elapsed = STILL ? slideMs(s) * 0.4 : 0;
  const th = s.theme || {};
  document.body.style.setProperty('--slide-bg', th.bg || C.clay);
  progressEl.classList.toggle('dark', !!th.dark);
  paintProgress();
  runCounts(el, STILL);
}

/** Rebuild the current slide in place (after toggling safe mode). */
function rebuild() {
  if (!cur) return;
  const el = buildSlide(story[idx]);
  el.classList.add('is-active');
  cur.replaceWith(el);
  cur = el;
  runCounts(el, true);
}

function next(origin) {
  if (idx < story.length - 1) show(idx + 1, origin || { x: 85, y: 55 }, false);
}

function prev(origin) {
  if (idx > 0) show(idx - 1, origin || { x: 15, y: 55 }, true);
  else {
    elapsed = 0;
    show(0);
  }
}

function setPaused(v) {
  paused = v;
  btnPause.setAttribute('aria-pressed', String(v));
  progressEl.classList.toggle('paused', v);
}

function toggleSafe() {
  STATE.safe = !STATE.safe;
  btnSafe.setAttribute('aria-pressed', String(STATE.safe));
  rebuild();
  toast(STATE.safe ? 'Safe mode on: names and titles hidden' : 'Safe mode off');
}

function restart() {
  setPaused(false);
  show(0);
}

function loop(now) {
  const dt = lastTick ? Math.min(100, now - lastTick) : 0;
  lastTick = now;
  if (idx >= 0 && !paused && !held && !STILL) {
    const s = story[idx];
    elapsed = Math.min(slideMs(s), elapsed + dt);
    paintProgress();
    if (elapsed >= slideMs(s) && !s.hold && idx < story.length - 1) next();
  }
  nextFrame(loop);
}

// ---------- input

let downAt = 0;
let holdTimer = null;

function releaseHold() {
  clearTimeout(holdTimer);
  holdTimer = null;
  held = false;
  progressEl.classList.toggle('paused', paused);
}

frameEl.addEventListener('pointerdown', (e) => {
  if (e.button > 0 || e.target.closest('button, a')) return;
  downAt = performance.now();
  holdTimer = setTimeout(() => {
    held = true;
    progressEl.classList.add('paused');
  }, HOLD_MS);
});

frameEl.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const long = performance.now() - downAt >= HOLD_MS;
  downAt = 0;
  releaseHold();
  if (long || e.target.closest('button, a')) return;
  document.body.classList.add('touched');
  const rect = frameEl.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 100;
  const y = ((e.clientY - rect.top) / rect.height) * 100;
  if (x < 30) prev({ x, y });
  else next({ x, y });
});

frameEl.addEventListener('pointercancel', () => {
  downAt = 0;
  releaseHold();
});
frameEl.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  e.stopPropagation();
  const a = b.dataset.action;
  if (a === 'share') saveCard();
  else if (a === 'copy') copyCard();
  else if (a === 'safe') toggleSafe();
  else if (a === 'replay') restart();
});

btnSafe.addEventListener('click', toggleSafe);
btnPause.addEventListener('click', () => setPaused(!paused));

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const onButton = e.target && e.target.closest && e.target.closest('button');
  switch (e.key) {
    case 'ArrowRight':
    case 'PageDown':
      e.preventDefault();
      document.body.classList.add('touched');
      next();
      break;
    case ' ':
    case 'Enter':
      if (onButton) return;
      e.preventDefault();
      document.body.classList.add('touched');
      next();
      break;
    case 'ArrowLeft':
    case 'PageUp':
      e.preventDefault();
      prev();
      break;
    case 'p':
    case 'P':
      setPaused(!paused);
      break;
    case 's':
    case 'S':
      toggleSafe();
      break;
    case 'r':
    case 'R':
      restart();
      break;
    case 'Home':
      show(0);
      break;
    case 'End':
      show(story.length - 1);
      break;
    default:
  }
});

document.addEventListener('visibilitychange', () => {
  if (RECORD) return;
  if (document.hidden && !paused) {
    hiddenPause = true;
    setPaused(true);
  } else if (!document.hidden && hiddenPause) {
    hiddenPause = false;
    setPaused(false);
  }
});

// ---------- start

function start() {
  if (PARAMS.has('card')) {
    showCardOnly();
    return;
  }
  btnSafe.setAttribute('aria-pressed', String(STATE.safe));
  const want = PARAMS.get('s');
  const first = Math.max(0, want ? story.findIndex((s) => s.id === want) : 0);
  show(first);
  if (STILL) setPaused(true);
  else if (document.hidden && !RECORD) {
    hiddenPause = true;
    setPaused(true);
  }
  nextFrame(loop);
  // For the video renderer: the story is running, and this is how long it plays.
  window.__wrapped = { ms: story.reduce((a, s) => a + slideMs(s), 0), slides: story.map((s) => s.id) };
}

if (document.fonts && document.fonts.ready) document.fonts.ready.then(start, start);
else start();
