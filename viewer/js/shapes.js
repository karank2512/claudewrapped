// Decorative SVG shapes for slide backgrounds (bold, flat, poster-like).

function starPath(points, inner) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? 50 : 50 * inner;
    const a = (Math.PI * i) / points - Math.PI / 2;
    out.push(`${(50 + rad * Math.cos(a)).toFixed(2)},${(50 + rad * Math.sin(a)).toFixed(2)}`);
  }
  return `M${out.join('L')}Z`;
}

function flowerPath(petals) {
  let d = '';
  for (let i = 0; i < petals; i++) {
    const a = (Math.PI * 2 * i) / petals;
    const cx = 50 + 24 * Math.cos(a);
    const cy = 50 + 24 * Math.sin(a);
    d += `M${(cx + 26).toFixed(2)},${cy.toFixed(2)}a26,26 0 1,0 -52,0a26,26 0 1,0 52,0`;
  }
  return d;
}

function blobPath(seed) {
  // Smooth closed curve through jittered points around a circle.
  let s = seed || 1;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const n = 7;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n;
    const rad = 36 + rnd() * 14;
    pts.push([50 + rad * Math.cos(a), 50 + rad * Math.sin(a)]);
  }
  let d = '';
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    if (i === 0) d += `M${p1[0].toFixed(2)},${p1[1].toFixed(2)}`;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(2)},${c1[1].toFixed(2)} ${c2[0].toFixed(2)},${c2[1].toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d + 'Z';
}

const SHAPES = {
  circle: (c) => `<circle cx="50" cy="50" r="50" fill="${c}"/>`,
  ring: (c) => `<circle cx="50" cy="50" r="42" fill="none" stroke="${c}" stroke-width="14"/>`,
  star: (c) => `<path d="${starPath(10, 0.62)}" fill="${c}"/>`,
  burst: (c) => `<path d="${starPath(16, 0.74)}" fill="${c}"/>`,
  sparkle: (c) => `<path d="M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z" fill="${c}"/>`,
  flower: (c) => `<path d="${flowerPath(6)}" fill="${c}" fill-rule="nonzero"/>`,
  blob: (c, seed) => `<path d="${blobPath(seed)}" fill="${c}"/>`,
  half: (c) => `<path d="M0 50A50 50 0 0 1 100 50Z" fill="${c}"/>`,
  pill: (c) => `<rect x="0" y="30" width="100" height="40" rx="20" fill="${c}"/>`,
  squiggle: (c) => `<path d="M2 50 Q14 20 26 50 T50 50 T74 50 T98 50" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round"/>`,
  dots: (c) => {
    let s = '';
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) s += `<circle cx="${10 + x * 20}" cy="${10 + y * 20}" r="5" fill="${c}"/>`;
    return s;
  },
  arch: (c) => `<path d="M10 100V50a40 40 0 0 1 80 0v50H70V50a20 20 0 0 0-40 0v50Z" fill="${c}"/>`,
};

/**
 * shape(kind, { color, size (cqw), x, y (percent of slide), rot, anim, i, seed, opacity })
 * Returns a positioned element; anim is a space-separated class list
 * (spin | spin rev | float | drift | pulse).
 */
function shape(kind, o) {
  const opts = o || {};
  const size = opts.size || 30;
  const outer = h('div', {
    class: 'shape shape-in',
    style: {
      left: `calc(${opts.x == null ? 50 : opts.x}% - ${size / 2}cqw)`,
      top: `calc(${opts.y == null ? 50 : opts.y}% - ${size / 2}cqw)`,
      width: `${size}cqw`,
      height: `${size}cqw`,
      '--i': String(opts.i || 0),
      opacity: opts.opacity == null ? '' : String(opts.opacity),
    },
  });
  const inner = h('div', { class: opts.anim || '', style: { width: '100%', height: '100%', transform: opts.rot ? `rotate(${opts.rot}deg)` : '' } });
  inner.innerHTML = `<svg viewBox="0 0 100 100" width="100%" height="100%" style="overflow:visible;display:block">${SHAPES[kind](opts.color || 'currentColor', opts.seed)}</svg>`;
  outer.appendChild(inner);
  return outer;
}

function shapes(...list) {
  return h('div', { class: 'shapes', 'aria-hidden': 'true' }, list);
}
