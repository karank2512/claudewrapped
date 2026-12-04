// The story. Each slide: { id, when(), dur (seconds), theme, build() }.
// Slides whose `when` is false (not enough data) are skipped.

const C = {
  clay: '#d97757', clayDeep: '#b5543a', ink: '#191715', ink2: '#2a2622', cream: '#f4eee4', paper: '#fbf8f3',
  sand: '#e8d9c4', sage: '#93a37d', sageDeep: '#4f5e3f', sky: '#a9c2e6', skyDeep: '#2f4c8f', night: '#1d2350',
  plum: '#7a3b5e', plumDeep: '#4a2238', butter: '#f2c14e', coral: '#ee8a6f', rose: '#f3b8a5',
};

const T = DATA.totals;

const content = (...kids) => h('div', { class: 'content' }, kids);
const grow = () => h('div', { class: 'grow' });
const gap = (s) => h('div', { class: `gap-${s}` });
const kicker = (text) => h('div', { class: 'kicker' }, text);
const stat = (num, label) => h('div', { class: 'stat' }, num, h('div', { class: 'lab' }, label));
const em = (text) => h('em', { class: 'hl' }, text);
const sumArr = (a) => (a || []).reduce((x, y) => x + y, 0);

/** Relative luminance of a #rrggbb color (0 = black, 1 = white). */
function luminance(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
/** Mix a #rrggbb color toward black (amt < 0) or white (amt > 0). */
function shade(hex, amt) {
  const t = amt < 0 ? 0 : 255;
  const k = Math.abs(amt);
  const ch = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + t * k));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}

/** In the reel, the opening title is on screen from the first frame (it becomes the thumbnail). */
function now(el) {
  if (STATE.reel) el.classList.add('now');
  return el;
}

/** Font size (cqw) so the longest unbreakable chunk of `text` fits the frame width. */
function fitSize(text, base, charW, width, min) {
  const chunks = String(text || '').split(/[\s\-_/.]+/);
  const longest = Math.max(1, ...chunks.map((w) => w.length));
  return Math.max(min || 5, Math.min(base, (width || 86) / (longest * (charW || 0.56))));
}
/** Built-in tool and subagent names are safe to show; MCP and custom ones may not be. */
const BUILTIN_AGENTS = new Set(['general-purpose', 'Explore', 'Plan', 'statusline-setup', 'output-style-setup', 'claude-code-guide']);
function toolName(t, i) {
  return (STATE.safe || STATE.reel) && t.server ? `mcp-tool-${i + 1}` : t.label;
}

/** Allow wrapping after hyphens, slashes and underscores in names. */
const breakable = (s) => String(s || '').replace(/([-_/.])/g, '$1​');

function projIdx(name) {
  const i = (DATA.projects || []).findIndex((p) => p.name === name);
  if (i >= 0) return i;
  let hsh = 0;
  for (const ch of String(name)) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  return 10 + (hsh % 16);
}

function barsEl(items, colors, opts) {
  const o = opts || {};
  return h('div', { class: 'bars' + (o.dark ? ' dark-track' : '') },
    items.map((it, i) => r((o.start || 2) + i, h('div', {
      class: 'bar-row',
      style: { '--w': String(Math.max(it.share, 0.015)), '--c': colors[i % colors.length] },
    }, h('span', { class: 'label' }, it.label), h('span', { class: 'val' }, it.value), h('div', { class: 'track' }, h('div', { class: 'fill' }))))));
}

function clockEl(byHour) {
  const max = Math.max(1, ...byHour);
  let spokes = '';
  for (let i = 0; i < 24; i++) {
    const len = 4 + 34 * (byHour[i] / max);
    const peak = byHour[i] === max;
    spokes += `<g transform="rotate(${i * 15})"><rect class="spoke" style="--i:${i}" x="-2.1" y="${-(18 + len)}" width="4.2" height="${len}" rx="2.1" fill="${peak ? 'var(--accent)' : 'currentColor'}" opacity="${peak ? 1 : 0.85}"/></g>`;
  }
  const labels = [[0, '12a'], [6, '6a'], [12, '12p'], [18, '6p']]
    .map(([hh, t]) => {
      const a = ((hh * 15 - 90) * Math.PI) / 180;
      return `<text class="label" x="${(61 * Math.cos(a)).toFixed(1)}" y="${(61 * Math.sin(a) + 1.8).toFixed(1)}" text-anchor="middle">${t}</text>`;
    })
    .join('');
  const el = h('div', { class: 'clock' });
  el.innerHTML = `<svg viewBox="-66 -66 132 132">${labels}<circle r="16" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="0.8"/>${spokes}</svg>`;
  return el;
}

function heatmapEl() {
  const year = DATA.year || Number(String(DATA.label).slice(0, 4)) || new Date().getFullYear();
  const cal = DATA.days.calendar || {};
  const vals = Object.values(cal).filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 1;
  const t1 = q(0.25);
  const t2 = q(0.5);
  const t3 = q(0.8);
  const best = DATA.days.busiest && DATA.days.busiest.date;
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let idx = 0;
  // One block per half year: weeks are columns, weekdays are rows.
  const half = (m0) => {
    const first = new Date(year, m0, 1);
    const last = new Date(year, m0 + 6, 0);
    const d = new Date(first);
    d.setDate(d.getDate() - d.getDay());
    const grid = h('div', { class: 'heat' });
    for (; d <= last || d.getDay() !== 0; d.setDate(d.getDate() + 1)) {
      const k = key(d);
      const v = cal[k] || 0;
      let cls = '';
      if (d < first || d > last) cls = 'out';
      else if (k === best) cls = 'best';
      else if (v > 0) cls = v >= t3 ? 'l4' : v >= t2 ? 'l3' : v >= t1 ? 'l2' : 'l1';
      grid.appendChild(h('i', { class: cls, style: { '--d': String(idx++) } }));
    }
    const months = h('div', { class: 'heat-months' }, MONTHS.slice(m0, m0 + 6).map((m) => h('span', {}, m.slice(0, 3))));
    return h('div', { class: 'heat-half' }, grid, months);
  };
  return h('div', { class: 'heat-wrap' }, half(0), half(6));
}

function sparksEl(n) {
  const el = h('div', { class: 'sparks', 'aria-hidden': 'true' });
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const colors = [C.clay, C.butter, C.coral, C.paper, C.rose];
  const size = Math.max(1.4, Math.min(5.2, 9 - Math.sqrt(n) * 0.8));
  for (let i = 0; i < n; i++) {
    const w = size * (0.7 + rnd() * 0.6);
    el.appendChild(h('b', {
      style: {
        left: `${6 + rnd() * 86}%`,
        top: `${33 + rnd() * 20}%`,
        width: `${w}cqw`,
        height: `${w}cqw`,
        '--d': String(i),
        '--c': colors[i % colors.length],
        '--o': String(0.6 + rnd() * 0.4),
      },
    }));
  }
  return el;
}

function bandsEl(words) {
  const line = (arr) => {
    const txt = arr.join('  •  ') + '  •  ';
    return txt + txt;
  };
  const a = words.slice();
  const b = words.slice().reverse();
  const c = words.slice(Math.floor(words.length / 2)).concat(words.slice(0, Math.floor(words.length / 2)));
  return h('div', { class: 'bands', 'aria-hidden': 'true' },
    h('div', { class: 'band' }, h('span', {}, line(a))),
    h('div', { class: 'band rev alt' }, h('span', {}, line(b))),
    h('div', { class: 'band' }, h('span', { style: { animationDuration: '28s' } }, line(c))));
}

function timeOfDay(ms) {
  const d = new Date(ms);
  const hh = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh % 12 || 12}:${mm} ${hh < 12 ? 'AM' : 'PM'}`;
}

// The highlight reel that --video records: [slide id, seconds]. Aggregate slides
// only, under the same privacy rules as the share card, at a quicker pace.
// Slides a story doesn't have are skipped.
const REEL = [
  ['intro', 3.4],
  ['messages', 5],
  ['time', 5],
  ['clock', 4.6],
  ['models', 5],
  ['code', 5],
  ['agents', 5.2],
  ['tokens', 5.2],
  ['personality', 6.2],
  ['summary', 5.4],
  ['cta', 5.6],
];

const SLIDES = [
  {
    id: 'intro',
    dur: 6,
    theme: { bg: C.clay, fg: C.paper, accent: C.butter },
    build: () => [
      content(
        now(r(0, kicker(DATA.name && !STATE.safe ? `Hey ${DATA.name}` : 'Hey you'))),
        DATA.demo ? now(r(1, h('div', { class: 'small', style: { marginTop: '1cqh' } }, 'Demo data · not a real person'))) : null,
        gap('m'),
        now(wordsEl(`Your ${DATA.label} with Claude`, 'h1 xl')),
        grow(),
        r(6, h('p', { class: 'body lg', style: { maxWidth: '72cqw' } }, 'Every prompt, every session, every late night. Let’s unwrap it.')),
        gap('m'),
        r(8, h('div', { class: 'small tap-hint' }, 'Tap to start  →')),
      ),
      shapes(
        shape('burst', { color: C.butter, size: 54, x: 88, y: 52, anim: 'spin', i: 1 }),
        shape('circle', { color: C.ink, size: 30, x: 14, y: 56, anim: 'float', i: 2 }),
        shape('squiggle', { color: C.paper, size: 34, x: 78, y: 92, anim: 'drift', i: 3 }),
        shape('sparkle', { color: C.paper, size: 11, x: 84, y: 11, anim: 'pulse', i: 4 }),
        shape('ring', { color: C.clayDeep, size: 22, x: 46, y: 60, anim: 'drift', i: 5 }),
      ),
    ],
  },
  {
    id: 'first',
    when: () => !!DATA.firsts,
    dur: 7,
    theme: { bg: C.paper, fg: C.ink, accent: C.clay, dark: true },
    build: () => {
      const f = DATA.firsts;
      const where = f.kind === 'chat' ? 'in a claude.ai chat' : `in ${f.surface}${f.project ? ' · ' + mask(f.project, 'project', projIdx(f.project)) : ''}`;
      return [
        content(
          r(0, kicker(DATA.trimmed ? 'As far back as it goes' : 'Where it all began')),
          gap('m'),
          DATA.trimmed
            ? r(1, h('h1', { class: 'h1 sm' }, `Your ${DATA.label} story starts on `, em(dateLong(f.start)), '.'))
            : r(1, h('h1', { class: 'h1 sm' }, `Your ${DATA.label} with Claude started on `, em(dateLong(f.start)), '.')),
          DATA.trimmed ? r(2, h('p', { class: 'small', style: { marginTop: '1.6cqh', opacity: 0.75 } }, 'Claude Code had already cleaned up older sessions.')) : null,
          grow(),
          f.title ? r(3, h('div', { class: 'quote' }, `“${mask(f.title, 'title')}”`), 'late') : null,
          gap('s'),
          r(4, h('div', { class: 'small' }, where), 'late'),
          gap('l'),
        ),
        shapes(
          shape('flower', { color: C.clay, size: 34, x: 84, y: 40, anim: 'spin', i: 1 }),
          shape('half', { color: C.butter, size: 40, x: 18, y: 100, rot: 0, anim: 'float', i: 2 }),
        ),
      ];
    },
  },
  {
    id: 'messages',
    when: () => T.youMessages > 0 || T.agentPrompts > 0,
    dur: 8,
    theme: { bg: C.ink, fg: C.paper, accent: C.clay },
    build: () => {
      const parts = [];
      if (T.codePrompts) parts.push(`${fmt(T.codePrompts)} in Claude Code`);
      if (T.chatMessages) parts.push(`${fmt(T.chatMessages)} in claude.ai`);
      const mine = T.youMessages > 0;
      return [
        content(
          r(0, kicker(mine ? 'This year you sent' : 'This year your agents sent')),
          grow(),
          countEl(mine ? T.youMessages : T.agentPrompts, { class: 'mega', style: { color: C.clay } }),
          r(1, h('div', { class: 'unit' }, mine ? 'messages to Claude' : 'prompts to Claude')),
          gap('m'),
          parts.length > 1 ? r(2, h('p', { class: 'body' }, parts.join('  ·  ')), 'late') : null,
          grow(),
          mine && T.agentPrompts > 0 ? r(3, h('p', { class: 'body lg' }, '…and your agents sent ', em(fmt(T.agentPrompts)), ' more.'), 'later') : null,
          gap('m'),
        ),
        shapes(
          shape('star', { color: C.clayDeep, size: 30, x: 86, y: 26, anim: 'spin', i: 1, opacity: 0.9 }),
          shape('dots', { color: C.ink2, size: 26, x: 88, y: 64, i: 2 }),
        ),
      ];
    },
  },
  {
    id: 'time',
    when: () => T.youMinutes >= 30 || T.agentMinutes >= 30,
    dur: 8,
    theme: { bg: C.sageDeep, fg: C.cream, accent: C.butter },
    build: () => {
      const mine = T.youMinutes >= 30;
      const youH = hoursOf(mine ? T.youMinutes : T.agentMinutes);
      const days = (mine ? T.youMinutes : T.agentMinutes) / 1440;
      const agentH = hoursOf(T.agentMinutes);
      const perDay = DATA.comparisons.hoursPerActiveDay;
      return [
        content(
          r(0, kicker('Time together')),
          grow(),
          r(1, h('p', { class: 'body lg' }, mine ? 'You spent' : 'Claude spent')),
          countEl(youH, { class: 'mega' }),
          r(2, h('div', { class: 'unit' }, mine ? 'hours with Claude' : 'hours working for you')),
          gap('m'),
          days >= 1
            ? r(3, h('p', { class: 'body' }, `That’s ${FORMATS.dec1(days)} full days${mine && perDay >= 0.3 ? `, or about ${FORMATS.dec1(perDay)} hours on every day you showed up` : ''}.`), 'late')
            : null,
          grow(),
          mine && agentH > youH * 1.2
            ? r(4, h('p', { class: 'body lg' }, 'Meanwhile, Claude clocked ', em(`${fmt(agentH)} hours`), ' of work' + (DATA.parallel.peak > 1 ? `, sometimes ${DATA.parallel.peak} at a time.` : '.')), 'later')
            : null,
          gap('m'),
        ),
        shapes(
          shape('blob', { color: C.sage, size: 70, x: 96, y: 8, seed: 3, anim: 'drift', i: 1 }),
          shape('sparkle', { color: C.butter, size: 12, x: 80, y: 38, anim: 'pulse', i: 2 }),
        ),
      ];
    },
  },
  {
    id: 'surfaces',
    when: () => DATA.surfaces.length >= 1,
    dur: 8,
    theme: { bg: C.cream, fg: C.ink, accent: C.clay, dark: true },
    build: () => {
      const list = DATA.surfaces.slice(0, 6);
      const topS = list[0];
      const headline = list.length === 1 ? `A ${topS.label} purist.` : `${topS.label} was home base.`;
      return [
        content(
          r(0, kicker('Where you Claude’d')),
          gap('s'),
          wordsEl(headline, 'h1 sm'),
          grow(),
          barsEl(list.map((s) => ({ label: s.label, value: pct(s.share), share: s.share })), [C.clay, C.plum, C.skyDeep, C.sageDeep, C.butter, C.coral]),
          gap('m'),
          r(9, h('div', { class: 'small' }, 'Share of your time with Claude, by app.'), 'late'),
        ),
      ];
    },
  },
  {
    id: 'top-project',
    when: () => DATA.projects.length > 0,
    dur: 8,
    theme: { bg: C.plum, fg: C.rose, accent: C.butter },
    build: () => {
      const p = DATA.projects[0];
      const name = mask(p.name, 'project', 0);
      const size = fitSize(name, 17, 0.5, 86, 7);
      return [
        content(
          r(0, kicker('Your top project')),
          gap('s'),
          r(1, h('p', { class: 'body lg' }, 'The one you kept coming back to:')),
          grow(),
          r(2, h('h2', { class: 'poster', style: { color: C.paper, fontSize: `${size}cqw` } }, breakable(name)), 'pop late'),
          gap('m'),
          r(3, h('p', { class: 'body' }, [`${fmt(hoursOf(p.minutes))} hours`, plural(p.sessions, 'session'), p.prompts ? plural(p.prompts, 'prompt') : null].filter(Boolean).join('  ·  ')), 'later'),
          grow(),
        ),
        shapes(
          shape('burst', { color: C.plumDeep, size: 80, x: 50, y: 48, anim: 'spin', i: 0 }),
          shape('circle', { color: C.butter, size: 14, x: 14, y: 86, anim: 'float', i: 2 }),
        ),
      ];
    },
  },
  {
    id: 'projects',
    when: () => DATA.projects.length >= 3,
    dur: 8,
    theme: { bg: C.rose, fg: C.plumDeep, accent: C.plum, dark: true },
    build: () => [
      content(
        r(0, kicker('Your top projects')),
        gap('m'),
        h('ol', { class: 'rank' }, DATA.projects.slice(0, 5).map((p, i) => r(i + 1, h('li', {},
          h('span', { class: 'n' }, String(i + 1)),
          h('span', { class: 't' }, breakable(mask(p.name, 'project', i)), h('small', {}, [plural(p.sessions, 'session'), p.subagents ? plural(p.subagents, 'subagent') : null].filter(Boolean).join(' · '))),
          h('span', { class: 'v' }, `${fmt(hoursOf(p.minutes))}h`))))),
        grow(),
      ),
      shapes(shape('arch', { color: C.coral, size: 36, x: 90, y: 92, i: 2, opacity: 0.9 })),
    ],
  },
  {
    id: 'sessions',
    when: () => DATA.sessionsTop.length >= 3,
    dur: 8,
    theme: { bg: C.ink, fg: C.paper, accent: C.coral },
    build: () => [
      content(
        r(0, kicker('On repeat')),
        gap('s'),
        wordsEl('Your top sessions', 'h1 sm'),
        gap('m'),
        h('ol', { class: 'rank' }, DATA.sessionsTop.map((s, i) => r(i + 2, h('li', {},
          h('span', { class: 'n' }, String(i + 1)),
          h('span', { class: 't' }, mask(s.title, 'session', i), h('small', {}, `${mask(s.project, 'project', projIdx(s.project))} · ${s.surface}`)),
          h('span', { class: 'v' }, duration(s.minutes)))))),
        grow(),
      ),
      shapes(shape('ring', { color: C.coral, size: 40, x: 96, y: 96, anim: 'spin', i: 1, opacity: 0.5 })),
    ],
  },
  {
    id: 'marathon',
    when: () => DATA.marathon && DATA.marathon.minutes >= 45,
    dur: 7,
    theme: { bg: C.clayDeep, fg: C.cream, accent: C.butter },
    build: () => {
      const m = DATA.marathon;
      return [
        content(
          r(0, kicker('The marathon')),
          grow(),
          r(1, h('p', { class: 'body lg' }, 'Your longest unbroken stretch:')),
          r(2, h('div', { class: 'mega md' }, duration(m.minutes)), 'pop'),
          gap('m'),
          r(3, h('p', { class: 'body' }, `${dateLong(m.start)}, in ${mask(m.project, 'project', projIdx(m.project))}.`)),
          gap('s'),
          r(4, h('div', { class: 'quote' }, `“${mask(m.title, 'session', 0)}”`), 'late'),
          grow(),
          r(5, h('div', { class: 'small' }, 'No break longer than 10 minutes.'), 'later'),
        ),
        shapes(
          shape('squiggle', { color: C.butter, size: 38, x: 76, y: 23, anim: 'drift', i: 1 }),
          shape('circle', { color: C.clay, size: 50, x: 100, y: 92, anim: 'pulse', i: 2 }),
        ),
      ];
    },
  },
  {
    id: 'clock',
    when: () => sumArr(DATA.clock.byHour) > 0,
    dur: 8,
    theme: (() => {
      const c = DATA.clock;
      if (c.nightShare >= 0.25) return { bg: C.night, fg: C.cream, accent: C.butter };
      if (c.morningShare >= 0.2) return { bg: C.butter, fg: C.ink, accent: C.clayDeep, dark: true };
      return { bg: C.skyDeep, fg: C.cream, accent: C.butter };
    })(),
    build: () => {
      const c = DATA.clock;
      const ph = c.peakHour;
      const part = ph < 5 ? 'the middle of the night' : ph < 12 ? 'the morning' : ph < 17 ? 'the afternoon' : ph < 21 ? 'the evening' : 'late at night';
      const headline = c.nightShare >= 0.25 ? 'You’re a night owl.' : c.morningShare >= 0.2 ? 'You’re an early bird.' : `You peak in ${part}.`;
      return [
        content(
          r(0, kicker('Your Claude clock')),
          gap('s'),
          wordsEl(headline, 'h1 sm'),
          grow(),
          r(2, clockEl(c.byHour), 'fade'),
          grow(),
          r(3, h('p', { class: 'body' }, `Peak hour: ${hourLabel(ph)}. Favorite day: ${WEEKDAYS[c.peakWeekday]}.`), 'late'),
          c.nightShare >= 0.12 ? r(4, h('div', { class: 'small', style: { marginTop: '1cqh' } }, `${pct(c.nightShare)} of your ${c.basis === 'prompts' ? 'messages' : 'activity'} happened between 10 PM and 5 AM.`), 'late') : null,
        ),
      ];
    },
  },
  {
    id: 'days',
    when: () => DATA.days.activeDays > 0,
    dur: 9,
    theme: { bg: C.clay, fg: C.ink, accent: C.paper, dark: true },
    build: () => {
      const b = DATA.days.busiest;
      return [
        content(
          r(0, kicker('Your year, day by day')),
          gap('m'),
          h('div', { class: 'stats' },
            r(1, stat(countEl(DATA.days.activeDays, { class: 'num' }), 'days with Claude')),
            r(2, stat(countEl(DATA.days.streak.days, { class: 'num' }), 'day streak, your longest'))),
          grow(),
          r(3, heatmapEl(), 'fade'),
          grow(),
          b ? r(4, h('p', { class: 'body' }, 'Biggest day: ', h('b', {}, dayKeyLong(b.date)), b.you ? `. ${fmt(b.you)} messages from you, ${fmt(b.claude)} from Claude and your agents.` : `. ${fmt(b.claude)} messages from Claude.`), 'late') : null,
        ),
      ];
    },
  },
  {
    id: 'models',
    when: () => DATA.models.length > 0,
    dur: 8,
    theme: { bg: C.skyDeep, fg: C.paper, accent: C.butter },
    build: () => {
      const top1 = DATA.models[0];
      const eras = DATA.modelEras.slice(-5);
      const multi = eras.length > 1;
      return [
        content(
          r(0, kicker(multi ? 'Your model eras' : 'Your model')),
          gap('s'),
          wordsEl(multi ? `${eras.length} eras. One year.` : `Loyal to ${top1.label}.`, 'h1 sm'),
          grow(),
          multi ? h('div', { class: 'eras' }, eras.map((e, i) => r(i + 2, h('div', { class: 'era' },
            h('div', { class: 'when' }, e.from === e.to ? monthLong(e.from) : `${monthShort(e.from)} – ${monthShort(e.to)}`),
            h('div', { class: 'what' }, e.label))))) : null,
          grow(),
          r(8, h('p', { class: 'body' }, 'Your #1: ', h('b', {}, top1.label), `, with ${pct(top1.share)} of Claude’s replies.`), 'late'),
          DATA.models.length > 2 ? r(9, h('div', { class: 'small', style: { marginTop: '1cqh' } }, `${DATA.models.length} different models answered you this year.`), 'late') : null,
        ),
        shapes(shape('sparkle', { color: C.butter, size: 16, x: 88, y: 16, anim: 'spin', i: 1 })),
      ];
    },
  },
  {
    id: 'tools',
    when: () => DATA.tools.length >= 3,
    dur: 8,
    theme: { bg: C.paper, fg: C.ink, accent: C.clay, dark: true },
    build: () => [
      content(
        r(0, kicker('Claude’s toolbox')),
        gap('s'),
        wordsEl(`${toolName(DATA.tools[0], 0)} did the heavy lifting.`, 'h1 sm'),
        gap('m'),
        h('ol', { class: 'rank' }, DATA.tools.slice(0, 6).map((t, i) => r(i + 2, h('li', {},
          h('span', { class: 'n' }, String(i + 1)),
          h('span', { class: 't mono', style: { fontSize: '4.6cqw' } }, breakable(toolName(t, i)), t.server && !STATE.safe ? h('small', {}, `${t.server} MCP`) : null),
          h('span', { class: 'v' }, compact(t.count)))))),
        grow(),
        r(9, h('div', { class: 'small' }, `${fmt(T.toolCalls)} tool calls in total.`), 'late'),
      ),
    ],
  },
  {
    id: 'code',
    when: () => T.linesWritten > 0 || DATA.languages.length > 0,
    dur: 9,
    theme: { bg: C.sage, fg: C.ink, accent: C.paper, dark: true },
    build: () => {
      const extras = [];
      if (T.gitCommits) extras.push([T.gitCommits, 'commits']);
      if (T.prsOpened) extras.push([T.prsOpened, 'pull requests']);
      if (T.testRuns) extras.push([T.testRuns, 'test runs']);
      const langs = DATA.languages.slice(0, 5);
      return [
        content(
          r(0, kicker('What got built')),
          gap('s'),
          countEl(T.linesWritten, { class: 'mega sm', fmt: 'compact' }),
          r(1, h('div', { class: 'unit' }, 'lines of code written')),
          r(2, h('p', { class: 'body', style: { marginTop: '0.6cqh' } }, `across ${fmt(T.filesTouched)} files`)),
          grow(),
          langs.length ? r(3, h('div', { class: 'kicker', style: { marginBottom: '1.6cqh' } }, 'Top languages')) : null,
          langs.length ? barsEl(langs.map((l) => ({ label: l.name, value: pct(l.share), share: l.share })), [C.ink, C.sageDeep, C.clayDeep, C.plum, C.skyDeep], { start: 4 }) : null,
          grow(),
          extras.length ? h('div', { class: 'stats', style: { gridTemplateColumns: `repeat(${extras.length}, 1fr)` } }, extras.map(([v, l], i) => r(10 + i, stat(countEl(v, { class: 'num', fmt: 'compact' }), l), 'late'))) : null,
        ),
      ];
    },
  },
  {
    id: 'agents',
    when: () => T.subagentRuns > 0 || DATA.parallel.peak >= 3 || T.agentPrompts > 20,
    dur: 9,
    theme: { bg: C.ink, fg: C.paper, accent: C.butter },
    build: () => {
      const peak = DATA.parallel.peak;
      const fav0 = DATA.subagents[0];
      const fav = fav0 && { name: (STATE.safe || STATE.reel) && !BUILTIN_AGENTS.has(fav0.name) ? 'custom agent' : fav0.name };
      const cells = [];
      if (T.subagentRuns) cells.push(stat(countEl(T.subagentRuns, { class: 'num', fmt: 'compact' }), 'subagents spawned'));
      if (T.agentPrompts) cells.push(stat(countEl(T.agentPrompts, { class: 'num', fmt: 'compact' }), 'prompts written by your agents'));
      if (DATA.parallel.avg >= 1.2) cells.push(stat(h('div', { class: 'num' }, FORMATS.dec1(DATA.parallel.avg) + '×'), 'Claudes at once, on average, when any were working'));
      if (fav && cells.length < 4) cells.push(stat(h('div', { class: 'num mono', style: { fontSize: `${fitSize(fav.name, 7, 0.62, 40, 3.6)}cqw`, fontFamily: '"JetBrains Mono", monospace', fontWeight: 700, letterSpacing: '-0.02em' } }, breakable(fav.name)), 'favorite subagent'));
      return [
        content(
          r(0, kicker('You became a manager')),
          gap('s'),
          peak >= 2 ? r(1, h('h1', { class: 'h1 sm' }, 'At your peak, ', em(fmt(peak)), ' Claudes were working at once.')) : wordsEl('Claude had backup.', 'h1 sm'),
          grow(),
          h('div', { class: 'stats' }, cells.map((c, i) => r(3 + i, c, 'late'))),
          gap('m'),
          DATA.parallel.at && peak >= 3 ? r(8, h('div', { class: 'small' }, `Peak: ${dateLong(DATA.parallel.at)}, ${timeOfDay(DATA.parallel.at)}.`), 'later') : null,
        ),
        sparksEl(Math.min(Math.max(peak, 6), 140)),
      ];
    },
  },
  {
    id: 'web',
    when: () => T.webFetches + T.webSearches >= 20,
    dur: 7,
    theme: { bg: C.sky, fg: C.ink, accent: C.skyDeep, dark: true },
    build: () => [
      content(
        r(0, kicker('Down the rabbit hole')),
        gap('s'),
        r(1, h('h1', { class: 'h1 sm' }, 'Claude read ', em(compact(T.webFetches)), ' web pages and ran ', em(compact(T.webSearches)), ' searches for you.')),
        grow(),
        DATA.domains.length ? r(3, h('div', { class: 'kicker', style: { marginBottom: '1.6cqh' } }, 'Most visited'), 'late') : null,
        h('div', { class: 'chips' }, DATA.domains.slice(0, 8).map((d, i) => r(4 + i, h('span', { class: 'chip' }, mask(d.name, 'domain', i), h('b', {}, compact(d.count))), 'late'))),
        gap('m'),
      ),
      shapes(shape('ring', { color: C.skyDeep, size: 46, x: 92, y: 40, anim: 'spin', i: 1, opacity: 0.35 })),
    ],
  },
  {
    id: 'words',
    when: () => T.wordsYou > 0,
    dur: 8,
    theme: { bg: C.butter, fg: C.ink, accent: C.clayDeep, dark: true },
    build: () => {
      const topWords = (DATA.words.top || []).slice(0, 10).map((w) => w.word);
      const showWords = !STATE.safe && topWords.length >= 3;
      const novels = DATA.comparisons.novelsClaude;
      return [
        content(
          r(0, kicker('In other words')),
          gap('s'),
          r(1, h('p', { class: 'body lg' }, 'You typed')),
          countEl(T.wordsYou, { class: 'mega md', fmt: 'compact' }),
          r(2, h('div', { class: 'unit' }, 'words')),
          gap('s'),
          r(3, h('p', { class: 'body', style: { maxWidth: '80cqw' } }, `Claude wrote ${compact(T.wordsClaude)} back. ` + (novels >= 1.5 ? `That’s about ${fmt(novels)} novels.` : 'That’s a whole novel.')), 'late'),
          showWords ? r(4, h('div', { class: 'small', style: { marginTop: '2cqh' } }, 'Your most-used words:'), 'later') : null,
          grow(),
        ),
        showWords ? bandsEl(topWords) : shapes(shape('burst', { color: C.clay, size: 50, x: 80, y: 84, anim: 'spin', i: 1 })),
      ];
    },
  },
  {
    id: 'manners',
    when: () => {
      const p = DATA.words.phrases || {};
      return (p.please || 0) + (p.thanks || 0) + T.interrupts + T.rateLimits + Object.values(DATA.claudeisms || {}).reduce((a, b) => a + b, 0) > 0;
    },
    dur: 8,
    theme: { bg: C.coral, fg: C.ink, accent: C.paper, dark: true },
    build: () => {
      const p = DATA.words.phrases || {};
      const ci = DATA.claudeisms || {};
      const cand = [
        [ci.absolutelyRight >= 3 ? ci.absolutelyRight : 0, 'times Claude said “You’re absolutely right!”'],
        [p.please, 'times you said please'],
        [p.thanks, 'times you said thanks'],
        [T.interrupts, 'times you hit Esc mid-answer'],
        [T.rateLimits, T.rateLimits === 1 ? 'time you hit a usage limit' : 'times you hit a usage limit'],
        [ci.letMe, '“Let me…”s from Claude'],
        [p.why, 'times you asked why'],
        [p.swears, 'times you lost your cool'],
        [T.compactions, 'times the context filled up'],
        [p.ultrathink, 'times you said “think harder”'],
      ].filter(([v]) => v > 0).slice(0, 4);
      const polite = (p.please || 0) + (p.thanks || 0);
      const headline = polite >= Math.max(20, T.youMessages * 0.08) ? 'Polite. Claude noticed.' : T.interrupts >= 50 ? 'Patience is overrated.' : 'Manners & quirks.';
      return [
        content(
          r(0, kicker('The little things')),
          gap('s'),
          wordsEl(headline, 'h1 sm'),
          grow(),
          h('div', { class: 'stats' }, cand.map(([v, l], i) => r(2 + i, stat(countEl(v, { class: 'num', fmt: 'compact' }), l)))),
          grow(),
        ),
        shapes(shape('flower', { color: C.rose, size: 40, x: 92, y: 90, anim: 'spin', i: 1 })),
      ];
    },
  },
  {
    id: 'chats',
    when: () => !!DATA.chats,
    dur: 9,
    theme: { bg: C.plumDeep, fg: C.paper, accent: C.rose },
    build: () => {
      const c = DATA.chats;
      const topC = c.top && c.top[0];
      const extras = [];
      if (c.artifacts) extras.push(plural(c.artifacts, 'artifact'));
      if (c.attachments) extras.push(`${fmt(c.attachments)} files shared`);
      if (c.webSearches) extras.push(plural(c.webSearches, 'web search', 'web searches'));
      return [
        content(
          r(0, kicker('Over in claude.ai')),
          gap('s'),
          countEl(c.conversations, { class: 'mega md' }),
          r(1, h('div', { class: 'unit' }, 'conversations')),
          gap('m'),
          c.topics.length ? barsEl(c.topics.slice(0, 4).map((t) => ({ label: t.name, value: pct(t.share), share: t.share })), [C.rose, C.coral, C.butter, C.sky], { dark: true, start: 2 }) : null,
          grow(),
          topC && topC.msgs >= 6 ? r(8, h('p', { class: 'body' }, 'Most replayed: ', h('b', {}, `“${mask(topC.title || 'Untitled', 'chat', 0)}”`), `, ${fmt(topC.msgs)} messages over ${plural(topC.activeDays, 'day')}.`), 'late') : null,
          extras.length ? r(9, h('div', { class: 'small', style: { marginTop: '1.4cqh' } }, extras.join('  ·  ')), 'late') : null,
        ),
      ];
    },
  },
  {
    id: 'tokens',
    when: () => T.tokens && T.tokens.total > 0,
    dur: 8,
    theme: { bg: C.ink, fg: C.butter, accent: C.clay },
    build: () => {
      const w = DATA.comparisons.wikipedias;
      const comp = w >= 0.3 ? `That’s roughly ${FORMATS.dec1(w)}× the entire text of English Wikipedia.` : `That’s about ${fmt(Math.max(1, DATA.comparisons.warAndPeace))} copies of War and Peace.`;
      const cost = STATE.showCost && !DATA.hideCost && T.apiCost;
      return [
        content(
          r(0, kicker(DATA.chats ? 'Claude Code, by the numbers' : 'By the numbers')),
          grow(),
          r(1, h('p', { class: 'body lg', style: { color: C.paper } }, 'Claude processed')),
          countEl(T.tokens.total, { class: 'mega md', fmt: 'compact' }),
          r(2, h('div', { class: 'unit' }, 'tokens')),
          gap('m'),
          r(3, h('p', { class: 'body', style: { color: C.paper } }, comp), 'late'),
          grow(),
          cost ? r(4, h('p', { class: 'body lg', style: { color: C.paper } }, 'At API prices, that’s about ', em('$' + fmt(T.apiCost)), ' of Claude.'), 'later') : null,
          cost ? r(5, h('div', { class: 'small', style: { color: C.paper, marginTop: '1cqh' } }, 'Estimated from list prices. Plans bill differently.'), 'later') : null,
        ),
        shapes(shape('burst', { color: C.ink2, size: 90, x: 80, y: 30, anim: 'spin rev', i: 0 })),
      ];
    },
  },
  {
    id: 'personality',
    when: () => !!DATA.personality,
    dur: 11,
    theme: (() => {
      const p = DATA.personality || { colors: [C.clay, C.plum] };
      const light = luminance(p.colors[0]) > 0.4;
      return { bg: p.colors[0], fg: light ? C.ink : C.paper, accent: light ? C.ink : C.paper, dark: light };
    })(),
    build: () => {
      const p = DATA.personality;
      const nameSize = fitSize(p.name, 15, 0.6, 86, 8);
      // The aura swirls between shades of the main color so text stays readable;
      // the second color shows up as an accent blob.
      const light = luminance(p.colors[0]) > 0.4;
      const aura = h('div', { class: 'aura', style: { '--a1': p.colors[0], '--a2': shade(p.colors[0], light ? -0.14 : -0.38) } });
      return [
        content(
          r(0, kicker('Your Claude personality')),
          grow(),
          r(1, h('p', { class: 'body lg' }, 'This year, you were')),
          gap('s'),
          r(2, h('h1', { class: 'h1', style: { fontSize: `${nameSize}cqw` } }, p.name), 'pop late'),
          gap('m'),
          r(3, h('div', { class: 'quote' }, p.tagline), 'later'),
          gap('s'),
          r(4, h('p', { class: 'body', style: { opacity: 0.92 } }, p.blurb), 'later'),
          grow(),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '1.6cqh' } }, p.traits.slice(1, 4).map((t, i) => r(5 + i, h('div', { class: 'trait', style: { '--w': String(t.score / 100), '--i': String(i) } },
            h('span', { class: 'label' }, `Also: ${t.name}`), h('span', { class: 'val' }, `${t.score}%`), h('div', { class: 'track' }, h('div', { class: 'fill' }))), 'later'))),
        ),
        h('div', { class: 'shapes' }, aura, h('div', { class: 'aura-core' }),
          shape('blob', { color: p.colors[1], size: 40, x: 102, y: 25, seed: 5, anim: 'drift', i: 1, opacity: 0.9 }),
          shape('sparkle', { color: p.colors[1], size: 9, x: 88, y: 69, anim: 'pulse', i: 2 })),
      ];
    },
  },
  {
    id: 'summary',
    dur: 14,
    hold: true,
    theme: { bg: C.clay, fg: C.ink, accent: C.paper, dark: true },
    build: () => {
      // Same content as the share card: aggregates only, nothing identifying.
      const p = DATA.personality;
      const list = (items) => h('ol', {}, items.map((t, i) => h('li', {}, h('span', {}, String(i + 1)), t)));
      const [a, b] = cardLists();
      const stats = cardStats();
      const big = ([label, value]) => h('div', { class: 'big' }, h('small', {}, label), value);
      return [
        h('div', { class: 'content summary' },
          r(0, h('div', {},
            h('div', { class: 'kicker' }, `Claude Wrapped ${DATA.label}`),
            h('h1', { class: 'h1 sm', style: { marginTop: '0.8cqh' } }, cardTitle()))),
          p ? r(1, h('div', { class: 'badge', style: { '--a1': p.colors[0], '--a2': p.colors[1] } }, h('i'), p.name)) : null,
          r(2, h('div', { class: 'grid2' },
            h('div', {}, h('h4', {}, a[0]), list(a[1])),
            h('div', {}, h('h4', {}, b[0]), list(b[1])))),
          ...[0, 2, 4].filter((k) => stats[k]).map((k, j) => r(3 + j, h('div', { class: 'grid2' }, big(stats[k]), stats[k + 1] ? big(stats[k + 1]) : h('div')))),
          h('div', { class: 'grow' }),
          r(6, h('div', { class: 'actions' },
            h('button', { class: 'btn', 'data-action': 'share', type: 'button' }, 'Save share card'),
            h('button', { class: 'btn ghost', 'data-action': 'copy', type: 'button' }, 'Copy image'))),
          r(7, h('div', { class: 'foot no-record' }, 'The card shows totals only. No project names, titles or prompts.')),
          r(6, h('div', { class: 'record-only card-foot' },
            h('div', { class: 'cta-line' }, `Get yours: ${DATA.cta || 'npx my-claude-wrapped@1.0.1'}`),
            h('div', { class: 'foot' }, 'Unofficial fan project. Not affiliated with Anthropic.'))),
        ),
      ];
    },
  },
  {
    id: 'outro',
    dur: 8,
    hold: true,
    theme: { bg: C.ink, fg: C.paper, accent: C.clay },
    build: () => [
      content(
        grow(),
        wordsEl('That’s a wrap.', 'h1 xl'),
        gap('m'),
        r(3, h('p', { class: 'body lg', style: { maxWidth: '78cqw' } }, `Thanks for an incredible ${DATA.label}. Same time next year?`)),
        grow(),
        r(4, h('div', { class: 'actions' },
          h('button', { class: 'btn', style: { background: C.clay, color: C.ink }, 'data-action': 'replay', type: 'button' }, 'Watch again'),
          h('button', { class: 'btn ghost', 'data-action': 'share', type: 'button' }, 'Save share card'))),
        gap('m'),
        r(5, h('p', { class: 'foot' }, 'Claude Wrapped is an unofficial fan project, not affiliated with Anthropic. Everything here was computed on your computer. Nothing was uploaded.')),
      ),
      shapes(
        shape('burst', { color: C.clay, size: 34, x: 88, y: 24, anim: 'spin', i: 1 }),
        shape('circle', { color: C.butter, size: 13, x: 70, y: 36, anim: 'float', i: 2 }),
      ),
    ],
  },
  {
    // End card for videos: how to get your own.
    id: 'cta',
    reelOnly: true,
    dur: 5,
    hold: true,
    theme: { bg: C.ink, fg: C.paper, accent: C.clay },
    build: () => [
      content(
        r(0, kicker('Claude Wrapped')),
        grow(),
        wordsEl('Get yours.', 'h1 xl'),
        gap('m'),
        r(3, h('div', { class: 'cmd mono' }, h('span', { class: 'prompt' }, '$'), DATA.cta || 'npx my-claude-wrapped@1.0.1'), 'pop late'),
        gap('m'),
        r(4, h('p', { class: 'body lg', style: { maxWidth: '80cqw' } }, 'Your year in Claude Code and claude.ai. It runs on your computer and uploads nothing.'), 'late'),
        grow(),
        r(5, h('p', { class: 'foot' }, 'Unofficial fan project. Not affiliated with Anthropic.'), 'late'),
      ),
      shapes(
        shape('burst', { color: C.clay, size: 46, x: 94, y: 20, anim: 'spin', i: 1 }),
        shape('circle', { color: C.butter, size: 15, x: 84, y: 79, anim: 'float', i: 2 }),
        shape('sparkle', { color: C.paper, size: 9, x: 14, y: 17, anim: 'pulse', i: 3 }),
      ),
    ],
  },
];
