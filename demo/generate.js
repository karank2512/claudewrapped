// Made-up data for `--demo`, screenshots and tests. Nothing here comes from a
// real person: the name, projects, titles, sites and numbers are all invented.
// It goes through the same buildWrapped() as real data, so the demo always
// matches the real data model.

import { buildWrapped } from '../src/stats/build.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROJECTS = [
  ['orbit-api', 26], ['tidepool', 18], ['sunday-league', 13], ['pixel-garden', 10], ['ledger-lite', 9],
  ['trailhead-app', 8], ['thesis-notes', 6], ['dotfiles', 4], ['recipe-box', 3], ['infra', 3],
];
const SURFACES = [['cli', 40], ['claude-desktop', 21], ['claude-vscode', 17], ['sdk-cli', 14], ['remote', 8]];
const TITLES = [
  'Fix the flaky auth tests', 'Migrate billing to webhooks', 'Add dark mode to settings', 'Speed up the image pipeline',
  'Plan the v2 launch', 'Refactor the league scheduler', 'Write the onboarding emails', 'Debug the memory leak in workers',
  'Port the CLI to TypeScript', 'Set up preview deploys', 'Design the new dashboard', 'Clean up the data model',
  'Add offline sync', 'Ship the referral program', 'Untangle the CSS', 'Write chapter 3 notes',
];
const SUBAGENTS = [['general-purpose', 48], ['Explore', 22], ['code-reviewer', 14], ['test-runner', 9], ['Plan', 7]];
const ERAS = [[0, 'claude-sonnet-4-5'], [3, 'claude-opus-4-8'], [6, 'claude-fable-5'], [8, 'claude-opus-5-5']];

function pickWeighted(r, list) {
  const total = list.reduce((a, [, w]) => a + w, 0);
  let x = r() * total;
  for (const [k, w] of list) if ((x -= w) < 0) return k;
  return list[list.length - 1][0];
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const monthKey = (ms) => dayKey(ms).slice(0, 7);

// Hour-of-day weights: a late-morning peak, a mid-afternoon peak and a night tail.
const HOUR_W = [3, 2, 1, 0, 0, 0, 1, 2, 5, 9, 12, 11, 7, 9, 12, 12, 10, 8, 6, 6, 7, 7, 6, 4];

function demoCode(year, r) {
  const yearStart = new Date(year, 0, 1).getTime();
  const yearEnd = Math.min(new Date(year + 1, 0, 1).getTime(), Math.max(Date.now(), new Date(year, 2, 1).getTime()));
  const st = {
    files: 1840, bytes: 2.7e9, badLines: 0, sessions: [],
    hourHuman: new Array(24).fill(0), hourAll: new Array(24).fill(0), weekdayHuman: new Array(7).fill(0),
    days: {}, months: {}, tools: {}, bash: {}, domains: {}, langs: {}, filesTouched: 2316,
    models: {}, modelMonths: {}, words: {}, phrases: {}, claudeisms: {}, slash: {}, permModes: {},
    subagentTypes: {}, surfacePrompts: {}, versions: { '2.1.0': 1, '2.1.200': 1, '2.1.335': 1 }, limitTs: [],
    n: {},
  };
  const D = (ms) => st.days[dayKey(ms)] || (st.days[dayKey(ms)] = { h: 0, d: 0, a: 0 });
  const M = (ms) => st.months[monthKey(ms)] || (st.months[monthKey(ms)] = { h: 0, d: 0, a: 0, s: 0 });
  const modelFor = (ms) => {
    const m = new Date(ms).getMonth();
    return ERAS.filter(([from]) => m >= from).pop()[1];
  };
  let human = 0;
  let delegated = 0;
  let msgsTotal = 0;
  let sid = 0;

  const addSession = (s) => {
    st.sessions.push(s);
    if (!s.sub) M(s.start).s++;
  };
  const spread = (bursts, n, fn) => {
    for (let i = 0; i < n; i++) {
      const [a, b] = bursts[Math.floor(r() * bursts.length)];
      fn(a + r() * (b - a));
    }
  };

  for (let day = yearStart; day < yearEnd; day += DAY) {
    const date = new Date(day);
    const progress = (day - yearStart) / (365 * DAY);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const octoberStreak = date.getMonth() === 9 && date.getDate() >= 3 && date.getDate() <= 26;
    let p = (0.3 + 0.5 * progress) * (weekend ? 0.5 : 1);
    if (octoberStreak || (date.getMonth() === 10 && date.getDate() === 12)) p = 1;
    if (r() > p) continue;
    const count = 1 + Math.floor(r() * (2 + 3 * progress));
    for (let k = 0; k < count; k++) {
      const hour = Number(pickWeighted(r, HOUR_W.map((w, i) => [i, w])));
      const start = day + hour * HOUR + Math.floor(r() * 50) * MIN;
      if (start >= yearEnd) continue;
      const entry = pickWeighted(r, SURFACES);
      const headless = entry === 'sdk-cli';
      let len = Math.round(8 + Math.pow(r(), 2.2) * 170);
      if (date.getMonth() === 9 && date.getDate() === 14 && k === 0) len = 341; // the marathon
      const bursts = [[start, start + len * MIN]];
      if (!headless && r() < 0.3) {
        const b2 = start + (len + 20 + Math.floor(r() * 90)) * MIN;
        bursts.push([b2, b2 + Math.round(10 + r() * 60) * MIN]);
      }
      const minutes = bursts.reduce((a, [x, y]) => a + (y - x) / MIN, 0);
      const h = headless ? 0 : Math.max(1, Math.round(minutes / (6 + r() * 6)));
      const d = headless ? Math.max(1, Math.round(minutes / 4)) : Math.round(r() < 0.2 ? minutes / 10 : 0);
      const msgs = Math.round((h + d) * (7 + r() * 6));
      const project = pickWeighted(r, PROJECTS);
      const s = {
        id: `demo-${++sid}`, sub: false, parent: null, entry, cwd: `/home/alex/code/${project}`, project,
        title: TITLES[Math.floor(r() * TITLES.length)], start: bursts[0][0], end: bursts[bursts.length - 1][1], bursts,
        human: h, delegated: d, msgs, linesAdded: Math.round(minutes * (4 + r() * 20)),
      };
      if (len === 341) s.title = 'Rebuild the sync engine from scratch';
      addSession(s);
      human += h;
      delegated += d;
      msgsTotal += msgs;
      spread(bursts, h, (t) => {
        const dt = new Date(t);
        st.hourHuman[dt.getHours()]++;
        st.weekdayHuman[dt.getDay()]++;
        D(t).h++;
        M(t).h++;
      });
      spread(bursts, d, (t) => {
        D(t).d++;
        M(t).d++;
      });
      spread(bursts, msgs, (t) => {
        st.hourAll[new Date(t).getHours()]++;
        D(t).a++;
        M(t).a++;
        const model = modelFor(t);
        const u = st.models[model] || (st.models[model] = { msgs: 0, inTok: 0, out: 0, cr: 0, cw5: 0, cw1h: 0 });
        u.msgs++;
        u.inTok += 40 + Math.round(r() * 400);
        u.out += 300 + Math.round(r() * 900);
        u.cr += 30000 + Math.round(r() * 60000);
        u.cw5 += 1500 + Math.round(r() * 4000);
        const mm = st.modelMonths[monthKey(t)] || (st.modelMonths[monthKey(t)] = {});
        mm[model] = (mm[model] || 0) + 1;
      });
      // Subagents, and one big fan-out to set the "Claudes at once" record.
      const fanOut = date.getMonth() === 10 && date.getDate() === 12 && k === 0 ? 16 : 0;
      const subs = fanOut || (r() < 0.35 ? 1 + Math.floor(r() * 5) : 0);
      for (let j = 0; j < subs; j++) {
        const a = start + (fanOut ? 30 * MIN + j * 9000 : r() * len * 0.8 * MIN);
        const sl = fanOut ? 18 + r() * 10 : 2 + r() * 22;
        addSession({
          id: s.id, sub: true, parent: s.id, entry, cwd: s.cwd, project, start: a, end: a + sl * MIN,
          bursts: [[a, a + sl * MIN]], human: 0, delegated: 1, msgs: Math.round(sl * 2), linesAdded: 0,
        });
        const kind = pickWeighted(r, SUBAGENTS);
        st.subagentTypes[kind] = (st.subagentTypes[kind] || 0) + 1;
        delegated++;
        D(a).d++;
        M(a).d++;
      }
      st.surfacePrompts[entry] = (st.surfacePrompts[entry] || 0) + h;
    }
  }
  for (const k of [2, 4, 5, 7, 8, 10, 11]) st.limitTs.push(new Date(year, k, 9 + k, 16).getTime());

  st.tools = {
    Bash: 21480, Read: 16120, Edit: 11930, Write: 3210, Grep: 5170, Glob: 2240, WebSearch: 640, WebFetch: 1480,
    Agent: 690, TodoWrite: 2100, ExitPlanMode: 74, mcp__github__create_pull_request: 96,
  };
  st.bash = { git: 6120, npm: 3980, pytest: 1210, ls: 1980, grep: 1640, python3: 1530, docker: 610, go: 540, curl: 420, make: 310 };
  st.langs = { TypeScript: 6210, Python: 4380, Markdown: 2150, Go: 1290, SQL: 720, CSS: 640, Rust: 310, 'Plain text': 200 };
  st.domains = {
    'github.com': 412, 'developer.mozilla.org': 233, 'docs.python.org': 181, 'stackoverflow.com': 160,
    'react.dev': 118, 'postgresql.org': 95, 'arxiv.org': 71, 'news.ycombinator.com': 44,
  };
  st.words = { tests: 1210, deploy: 840, api: 1430, auth: 960, dashboard: 610, schema: 590, users: 720, pipeline: 480, bug: 880, launch: 350, design: 520, sync: 450, refactor: 690, league: 310 };
  st.phrases = { please: 312, thanks: 254, sorry: 12, wow: 9, no: 260, why: 140, ultrathink: 18, swears: 3 };
  st.claudeisms = { absolutelyRight: 61, perfect: 210, excellent: 48, greatQuestion: 14, greatCatch: 37, apologies: 22, letMe: 3412 };
  st.slash = { '/clear': 410, '/compact': 96, '/review': 58, '/init': 12, '/model': 40 };
  st.permModes = { default: Math.round(human * 0.55), acceptEdits: Math.round(human * 0.3), plan: Math.round(human * 0.1), bypassPermissions: Math.round(human * 0.05) };
  const toolCalls = Object.values(st.tools).reduce((a, b) => a + b, 0);
  st.n = {
    humanPrompts: human, delegatedPrompts: delegated, humanWords: human * 23, claudeWords: msgsTotal * 61,
    longestPrompt: 2140, questions: Math.round(human * 0.31), interrupts: 140, images: 88, compactions: 64,
    apiErrors: 31, rateLimits: 7, thinking: Math.round(msgsTotal * 0.4), toolCalls, linesWritten: 182400,
    gitCommits: 410, prsOpened: 96, testRuns: 1250, webSearches: 640, webFetches: 1480, agentsSpawned: 690,
    plans: 74, todos: 2100, browserActions: 0,
  };
  return st;
}

const CHAT_TITLES = [
  ['Planning ten days in Japan', 'Travel & life', 64, 5], ['Explain transformers like I am five', 'Learning & ideas', 51, 3],
  ['Rewrite my cover letter', 'Career & jobs', 38, 2], ['Sourdough starter troubleshooting', 'Health & fitness', 33, 4],
  ['Marathon training plan', 'Health & fitness', 29, 6], ['Negotiating a raise', 'Career & jobs', 27, 2],
];

function demoChats(year, r) {
  const yearStart = new Date(year, 0, 1).getTime();
  const yearEnd = Math.min(new Date(year + 1, 0, 1).getTime(), Math.max(Date.now(), new Date(year, 2, 1).getTime()));
  const st = {
    range: { start: yearStart, end: yearEnd }, exports: [{ path: 'demo.zip', kind: 'zip', conversations: 388, inRange: 388, parseErrors: 0 }],
    convs: 0, shaped: 0, humanMsgs: 0, assistantMsgs: 0, humanWords: 0, claudeWords: 0, longestMsg: 1880, questions: 0,
    hourHuman: new Array(24).fill(0), weekdayHuman: new Array(7).fill(0), days: {}, months: {}, bursts: [], topics: {},
    words: { recipe: 120, trip: 95, essay: 88, budget: 70 }, phrases: { please: 210, thanks: 302, why: 96 },
    claudeisms: { absolutelyRight: 12, perfect: 40, letMe: 220 }, tools: { web_search: 214, artifacts: 131, repl: 22 },
    attachments: 143, files: 61, thinking: 512, name: null, projects: 6, projectNames: [],
  };
  const topicW = [['Code & debugging', 22], ['Learning & ideas', 18], ['Writing & editing', 16], ['Career & jobs', 10], ['Travel & life', 9], ['Health & fitness', 7], ['Money', 5]];
  for (let i = 0; i < 388; i++) {
    const t = yearStart + r() * (yearEnd - yearStart);
    const day = new Date(t);
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(pickWeighted(r, HOUR_W.map((w, k) => [k, w]))), Math.floor(r() * 60)).getTime();
    const msgs = 2 + Math.floor(Math.pow(r(), 2) * 30);
    const hm = Math.ceil(msgs / 2);
    const len = msgs * (1 + r() * 2);
    st.convs++;
    st.shaped++;
    st.humanMsgs += hm;
    st.assistantMsgs += msgs - hm;
    st.humanWords += hm * 41;
    st.claudeWords += (msgs - hm) * 260;
    st.questions += Math.round(hm * 0.5);
    st.bursts.push([start, start + len * MIN]);
    const topic = pickWeighted(r, topicW);
    st.topics[topic] = (st.topics[topic] || 0) + 1;
    const dk = dayKey(start);
    const D = st.days[dk] || (st.days[dk] = { c: 0, a: 0 });
    D.c += hm;
    D.a += msgs - hm;
    const M = st.months[monthKey(start)] || (st.months[monthKey(start)] = { c: 0, a: 0, n: 0 });
    M.c += hm;
    M.a += msgs - hm;
    M.n++;
    const sd = new Date(start);
    st.hourHuman[sd.getHours()] += hm;
    st.weekdayHuman[sd.getDay()] += hm;
  }
  return {
    ...st,
    first: { title: 'Help me plan my year', start: new Date(year, 0, 2, 9, 14).getTime() },
    topConvs: CHAT_TITLES.map(([title, topic, msgs, activeDays], i) => ({
      title, topic, msgs, humanMsgs: Math.ceil(msgs / 2), activeDays,
      start: new Date(year, 1 + i, 3).getTime(), end: new Date(year, 1 + i, 3 + activeDays).getTime(),
    })),
  };
}

/** A complete WrappedData object for an invented person. */
export function demoWrapped({ year = new Date().getFullYear(), seed = 2026 } = {}) {
  const r = rng(seed);
  const code = demoCode(year, r);
  const chats = demoChats(year, r);
  return buildWrapped({ code, chats, opts: { year, label: String(year), name: 'Alex', demo: true } });
}
