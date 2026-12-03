// Share card: a 1080x1920 PNG drawn on a canvas from aggregate numbers only.
// Project names, session titles, prompts and domains never go on the card,
// so it is safe to post as-is.

const CARD_W = 1080;
const CARD_H = 1920;
const SPARKLE_D = 'M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z';

/** The two "top 5" lists for the card and the summary slide (aggregates only). */
function cardLists() {
  const opts = [];
  const langs = DATA.languages.slice(0, 5).map((l) => l.name);
  const tools = DATA.tools.filter((t) => !t.server).slice(0, 5).map((t) => t.label);
  const topics = DATA.chats ? DATA.chats.topics.slice(0, 5).map((t) => t.name) : [];
  const models = DATA.models.slice(0, 5).map((m) => m.label);
  const apps = DATA.surfaces.slice(0, 5).map((s) => s.label);
  if (langs.length >= 2) opts.push(['Top languages', langs]);
  if (tools.length >= 2) opts.push(['Top tools', tools]);
  if (topics.length >= 2) opts.push(['Top topics', topics]);
  if (models.length >= 2) opts.push(['Top models', models]);
  if (apps.length >= 2) opts.push(['Top apps', apps]);
  while (opts.length < 2) opts.push(['Claude', ['Claude']]);
  return opts.slice(0, 2);
}

/** Up to six headline numbers: [label, value]. */
function cardStats() {
  const out = [
    ['Hours with Claude', fmt(hoursOf(T.youMinutes || T.agentMinutes))],
    [T.youMessages ? 'Messages sent' : 'Agent prompts', compact(T.youMessages || T.agentPrompts)],
  ];
  if (DATA.models[0]) out.push(['Top model', DATA.models[0].label]);
  if (DATA.parallel.peak >= 3) out.push(['Claudes at once', fmt(DATA.parallel.peak)]);
  if (T.tokens && T.tokens.total > 0) out.push(['Tokens', compact(T.tokens.total)]);
  if (DATA.chats) out.push(['Conversations', fmt(DATA.chats.conversations)]);
  out.push(['Active days', fmt(DATA.days.activeDays)]);
  if (DATA.days.streak.days >= 2) out.push(['Longest streak', plural(DATA.days.streak.days, 'day')]);
  if (T.linesWritten) out.push(['Lines of code', compact(T.linesWritten)]);
  return out.slice(0, 6);
}

function cardTitle() {
  return !STATE.safe && DATA.name ? `${DATA.name}’s year` : 'My year with Claude';
}

function setSpacing(ctx, px) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
}

function fillShape(ctx, d, cx, cy, size, color, rot) {
  ctx.save();
  ctx.translate(cx, cy);
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  ctx.translate(-size / 2, -size / 2);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(d));
  ctx.restore();
}

function fillCircle(ctx, cx, cy, rad, color) {
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function pillPath(ctx, x, y, w, hh) {
  const rad = hh / 2;
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + hh, rad);
  ctx.arcTo(x + w, y + hh, x, y + hh, rad);
  ctx.arcTo(x, y + hh, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function ellipsize(ctx, text, maxW) {
  text = String(text);
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/** Largest font size (<= size) at which `text` fits maxW in at most maxLines lines. */
function fitLines(ctx, text, font, size, min, maxW, maxLines) {
  const words = String(text).split(/\s+/);
  for (let s = size; s >= min; s -= 4) {
    ctx.font = font(s);
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width <= maxW || !line) line = test;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW)) return { size: s, lines };
  }
  ctx.font = font(min);
  return { size: min, lines: [ellipsize(ctx, text, maxW)] };
}

function fitSingle(ctx, text, font, size, min, maxW) {
  let s = size;
  ctx.font = font(s);
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 2;
    ctx.font = font(s);
  }
  return ellipsize(ctx, text, maxW);
}

async function renderCard() {
  try {
    await Promise.all([document.fonts.load('800 100px Fraunces'), document.fonts.load('700 40px Bricolage')]);
  } catch (_) {
    /* fall back to whatever is available */
  }
  const cv = document.createElement('canvas');
  cv.width = CARD_W;
  cv.height = CARD_H;
  const ctx = cv.getContext('2d');
  const P = 88;
  const W = CARD_W - 2 * P;
  const serif = (s) => `800 ${s}px Fraunces, Georgia, serif`;
  const sans = (wt, s) => `${wt} ${s}px Bricolage, system-ui, sans-serif`;

  const stats = cardStats();
  const lists = cardLists();
  const footY = CARD_H - 150; // footer text baseline
  const footLine = footY - 62;

  // Background and shapes (kept clear of the text columns)
  ctx.fillStyle = C.clay;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  fillShape(ctx, starPath(16, 0.74), 1035, 150, 400, C.butter, 8);
  fillCircle(ctx, 1010, 1830, 210, C.clayDeep);
  fillShape(ctx, SPARKLE_D, 840, 1690, 120, C.paper);
  fillShape(ctx, SPARKLE_D, 950, 1600, 46, C.ink);

  ctx.fillStyle = C.ink;
  ctx.textBaseline = 'alphabetic';

  // Kicker + title
  ctx.font = sans(700, 32);
  setSpacing(ctx, 5);
  ctx.fillText(`CLAUDE WRAPPED ${DATA.label}`.toUpperCase(), P, 176);
  setSpacing(ctx, 0);
  const title = fitLines(ctx, cardTitle(), serif, 128, 72, W - 180, 2);
  ctx.font = serif(title.size);
  let y = 176 + 26 + title.size * 0.9;
  title.lines.forEach((line, i) => {
    if (i) y += title.size * 0.98;
    ctx.fillText(line, P - 4, y);
  });

  // Personality badge
  const p = DATA.personality;
  y += 48;
  if (p) {
    ctx.font = sans(700, 40);
    const label = ellipsize(ctx, p.name, W - 140);
    const tw = ctx.measureText(label).width;
    const bh = 88;
    const bw = 36 + 40 + 20 + tw + 40;
    pillPath(ctx, P, y, bw, bh);
    ctx.fillStyle = C.ink;
    ctx.fill();
    const g = ctx.createConicGradient ? ctx.createConicGradient(0, P + 56, y + bh / 2) : ctx.createLinearGradient(P + 36, y, P + 76, y + bh);
    g.addColorStop(0, p.colors[0]);
    g.addColorStop(0.5, p.colors[1]);
    g.addColorStop(1, p.colors[0]);
    fillCircle(ctx, P + 56, y + bh / 2, 20, g);
    ctx.fillStyle = C.paper;
    ctx.fillText(label, P + 36 + 40 + 20, y + bh / 2 + 14);
    ctx.fillStyle = C.ink;
    y += bh;
  }

  // Two top-5 lists
  y += 92;
  const colW = (W - 48) / 2;
  lists.forEach(([head, items], col) => {
    const x = P + col * (colW + 48);
    ctx.font = sans(700, 28);
    setSpacing(ctx, 4);
    ctx.globalAlpha = 0.85;
    ctx.fillText(head.toUpperCase(), x, y);
    ctx.globalAlpha = 1;
    setSpacing(ctx, 0);
    items.slice(0, 5).forEach((item, i) => {
      const iy = y + 74 + i * 66;
      ctx.font = serif(44);
      ctx.globalAlpha = 0.55;
      ctx.fillText(String(i + 1), x, iy);
      ctx.globalAlpha = 1;
      ctx.font = sans(700, 44);
      ctx.fillText(ellipsize(ctx, item, colW - 52), x + 52, iy);
    });
  });
  const longest = Math.max(...lists.map(([, items]) => Math.min(5, items.length)));
  y += 74 + (longest - 1) * 66;

  // Headline numbers, spread over the space left above the footer
  const rows = Math.ceil(stats.length / 2);
  const top = y + 112;
  const rowH = rows > 1 ? Math.max(150, Math.min(210, (footLine - 70 - 100 - top) / (rows - 1))) : 0;
  stats.forEach(([label, value], i) => {
    const x = P + (i % 2) * (colW + 48);
    const sy = top + Math.floor(i / 2) * rowH;
    ctx.font = sans(700, 26);
    setSpacing(ctx, 4);
    ctx.globalAlpha = 0.8;
    ctx.fillText(ellipsize(ctx, label.toUpperCase(), colW), x, sy);
    ctx.globalAlpha = 1;
    setSpacing(ctx, -2);
    const v = fitSingle(ctx, value, serif, 100, 52, colW);
    ctx.fillText(v, x - 3, sy + 100);
    setSpacing(ctx, 0);
  });

  // Footer
  const fy = footY;
  ctx.globalAlpha = 0.3;
  ctx.fillRect(P, footLine, 640, 3);
  ctx.globalAlpha = 1;
  ctx.font = sans(700, 34);
  ctx.fillText(DATA.cta ? `Get yours: ${DATA.cta}` : 'Claude Wrapped', P, fy);
  ctx.font = sans(500, 24);
  ctx.globalAlpha = 0.75;
  ctx.fillText('Unofficial fan project. Not affiliated with Anthropic.', P, fy + 46);
  ctx.globalAlpha = 1;
  return cv;
}

function cardBlob() {
  return renderCard().then((cv) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png')));
}

async function saveCard() {
  try {
    const blob = await cardBlob();
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `claude-wrapped-${DATA.label}.png` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('Share card saved to your downloads');
  } catch (e) {
    console.error(e);
    toast('Could not save the image');
  }
}

function copyCard() {
  try {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('clipboard unavailable');
    // Pass the promise straight in: Safari needs write() to start inside the click.
    navigator.clipboard
      .write([new ClipboardItem({ 'image/png': cardBlob() })])
      .then(() => toast('Copied. Paste it anywhere.'), () => toast('Copy failed here. Use Save instead.'));
  } catch (_) {
    toast('Copy is not supported here. Use Save instead.');
  }
}

/** #card: show the share card on its own (handy for checking it). */
async function showCardOnly() {
  const cv = await renderCard();
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#191715;display:grid;place-items:center;height:100vh;overflow:hidden';
  cv.style.cssText = 'height:100vh;width:auto;max-width:100vw;object-fit:contain';
  document.body.appendChild(cv);
}
