// Shared helpers for the story viewer. Plain browser JS, no dependencies.

const DATA = JSON.parse(document.getElementById('wrapped-data').textContent);
const PARAMS = new URLSearchParams(location.hash.replace(/^#/, ''));
const STATE = {
  safe: PARAMS.has('safe'),
  showCost: !PARAMS.has('nocost'),
  // The highlight reel (for videos): aggregate slides only. Like the share card it
  // keeps your first name but hides custom agent and MCP tool names.
  reel: PARAMS.has('reel'),
};

const $ = (sel, el) => (el || document).querySelector(sel);
const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));

/** Tiny hyperscript: h('div', { class: 'x', style: {...}, html: '...' }, child, ...) */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const s in v) {
          if (s.startsWith('--')) el.style.setProperty(s, v[s]);
          else el.style[s] = v[s];
        }
      } else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
  }
  return el;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

function compact(n) {
  n = Number(n) || 0;
  const a = Math.abs(n);
  const f = (x, d) => {
    const s = x.toFixed(d);
    return s.replace(/\.0+$/, '');
  };
  if (a >= 1e12) return f(n / 1e12, a >= 1e13 ? 0 : 1) + 'T';
  if (a >= 1e9) return f(n / 1e9, a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return f(n / 1e6, a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return f(n / 1e3, a >= 1e5 ? 0 : 1) + 'K';
  return fmt(n);
}

const FORMATS = {
  fmt,
  compact,
  money: (n) => '$' + fmt(n),
  dec1: (n) => (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''),
};

const hoursOf = (min) => Math.round((min || 0) / 60);

function duration(min) {
  min = Math.round(min || 0);
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  if (!hh) return `${mm}m`;
  return mm ? `${hh}h ${mm}m` : `${hh}h`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function dateLong(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function dayKeyDate(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function dayKeyLong(k) {
  const d = dayKeyDate(k);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

const monthShort = (k) => MONTHS[Number(k.split('-')[1]) - 1].slice(0, 3);
const monthLong = (k) => MONTHS[Number(k.split('-')[1]) - 1];

function hourLabel(hh) {
  if (hh === 0) return 'midnight';
  if (hh === 12) return 'noon';
  return hh < 12 ? `${hh} AM` : `${hh - 12} PM`;
}

const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const plural = (n, one, many) => `${fmt(n)} ${Math.round(n) === 1 ? one : many || one + 's'}`;

/** Big number that counts up when its slide plays. */
function countEl(value, opts) {
  const o = opts || {};
  return h(o.tag || 'div', {
    class: o.class || 'mega',
    'data-count': String(value),
    'data-fmt': o.fmt || 'fmt',
    'data-delay': String(o.delay || 0),
    'data-prefix': o.prefix || '',
    'data-suffix': o.suffix || '',
    style: o.style,
  }, (o.prefix || '') + '0' + (o.suffix || ''));
}

/** Headline that reveals word by word. */
function wordsEl(text, cls) {
  const el = h('h1', { class: (cls || 'h1') + ' words' });
  text.split(/(\s+)/).forEach((part, i) => {
    if (/^\s+$/.test(part)) el.appendChild(document.createTextNode(' '));
    else el.appendChild(h('span', { class: 'w', style: { '--i': String(Math.floor(i / 2)) } }, part));
  });
  return el;
}

/** Reveal wrapper with a stagger index. */
function r(i, el, extra) {
  el.classList.add('r');
  if (extra) extra.split(' ').forEach((c) => c && el.classList.add(c));
  el.style.setProperty('--i', String(i));
  return el;
}

// Safe mode: stable placeholders for anything personal.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function mask(text, kind, i) {
  if (!STATE.safe) return text;
  const n = (i || 0) + 1;
  switch (kind) {
    case 'project': return `Project ${LETTERS[(i || 0) % 26]}`;
    case 'session': return `Session #${n}`;
    case 'chat': return `Conversation #${n}`;
    case 'domain': return `site-${n}.com`;
    case 'title': return 'something worth remembering';
    default: return '•••';
  }
}

function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}
