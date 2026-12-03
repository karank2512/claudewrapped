// Turns raw scan results (Claude Code + claude.ai chats) into the data model the
// story viewer renders. Pure apart from the optional project-name resolver.

import { top, sum, mergeCounts } from './counter.js';
import { costOf, modelLabel, modelFamily } from './models.js';
import { personality } from './personality.js';
import { snippet } from './text.js';

const SURFACES = {
  cli: 'Terminal',
  'claude-desktop': 'Claude Desktop',
  'claude-vscode': 'VS Code',
  'claude-jetbrains': 'JetBrains',
  'sdk-cli': 'Headless agents',
  'sdk-ts': 'Agent SDK',
  'sdk-py': 'Agent SDK',
  't3-code': 'T3 Code',
  remote: 'Claude Code on the web',
  'claude-ai': 'claude.ai',
};

export function surfaceLabel(key) {
  if (!key) return 'Terminal';
  if (SURFACES[key]) return SURFACES[key];
  return key.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const HEADLESS = (e) => typeof e === 'string' && (e.startsWith('sdk') || e === 'mcp' || e === 'github-action' || e === 'headless');

const MIN = 60000;
export const MIN_BURST_MS = MIN; // every burst of activity counts for at least a minute
const pad = ([s, e]) => [s, Math.max(e, s + MIN_BURST_MS)];

/** Folder names like "2026-11-18-fix-login-f95ed883" -> "fix-login". */
export function prettyProject(name) {
  if (!name) return 'Unknown';
  const out = String(name).replace(/^\d{4}-\d{2}-\d{2}[-_]/, '').replace(/[-_](?=[0-9a-f]*\d)[0-9a-f]{6,}$/i, '');
  return out || String(name);
}

export function unionMinutes(bursts) {
  if (!bursts.length) return 0;
  const b = bursts.map(pad).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let [s, e] = b[0];
  for (let i = 1; i < b.length; i++) {
    const [s2, e2] = b[i];
    if (s2 <= e) e = Math.max(e, e2);
    else {
      total += e - s;
      s = s2;
      e = e2;
    }
  }
  total += e - s;
  return total / MIN;
}

const burstMinutes = (bursts) => bursts.reduce((a, b) => {
  const [s, e] = pad(b);
  return a + (e - s);
}, 0) / MIN;

/** Most Claudes running at the same moment, and when (on raw, unpadded spans). */
export function peakConcurrency(bursts) {
  const ev = [];
  for (const [s, e] of bursts) {
    ev.push([s, 1]);
    ev.push([e, -1]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let peak = 0;
  let at = null;
  for (const [t, d] of ev) {
    cur += d;
    if (cur > peak) {
      peak = cur;
      at = t;
    }
  }
  return { peak, at };
}

function dateFromKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function nextDayKey(k) {
  const d = dateFromKey(k);
  d.setDate(d.getDate() + 1);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
}

export function longestStreak(dayKeys) {
  const days = [...dayKeys].sort();
  let best = { days: 0, start: null, end: null };
  let run = 0;
  let start = null;
  let prev = null;
  for (const d of days) {
    if (prev && nextDayKey(prev) === d) run++;
    else {
      run = 1;
      start = d;
    }
    if (run > best.days) best = { days: run, start, end: d };
    prev = d;
  }
  return best;
}

function share(n, total) {
  return total > 0 ? n / total : 0;
}

/** Tool names: "mcp__github__create_pr" -> { label: "create_pr", server: "github" } */
export function toolLabel(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (m) return { label: m[2], server: m[1].replace(/^claude_ai_/, '').replace(/_/g, ' ') };
  return { label: name, server: null };
}

const NOT_LANGUAGES = new Set(['Plain text', 'Other']);
const LIMIT_WINDOW_MS = 5 * 60 * 60 * 1000; // plan limits reset in 5-hour windows

/** Usage-limit errors arrive once per running agent; count distinct 5-hour windows instead. */
export function limitEvents(ts) {
  const t = (ts || []).slice().sort((a, b) => a - b);
  let n = 0;
  let windowStart = -Infinity;
  for (const x of t) {
    if (x - windowStart >= LIMIT_WINDOW_MS) {
      n++;
      windowStart = x;
    }
  }
  return n;
}

const NOVEL_WORDS = 90000; // a typical novel
const WIKIPEDIA_TOKENS = 6e9; // English Wikipedia's text, very roughly, in tokens
const WAR_AND_PEACE_TOKENS = 780000;

/**
 * code: merged Claude Code scan (or null); chats: finalized chat state (or null).
 * opts: { year, label, name, projectOf(cwd), demo, t3 }
 */
export function buildWrapped({ code, chats, opts = {} }) {
  const projectOf = opts.projectOf || ((cwd) => (cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() || '/' : 'Unknown'));
  const sessions = code ? code.sessions : [];
  const main = sessions.filter((s) => !s.sub);
  const subs = sessions.filter((s) => s.sub);
  const n = (code && code.n) || {};

  // ---- per-session derived fields
  const byId = new Map();
  for (const s of main) {
    s.project = prettyProject(s.project || projectOf(s.cwd));
    s.minutes = burstMinutes(s.bursts);
    s.headless = HEADLESS(s.entry);
    if (s.id) byId.set(s.id, s);
  }
  for (const s of subs) {
    const parent = byId.get(s.parent) || byId.get(s.id);
    s.project = s.project || (parent ? parent.project : prettyProject(projectOf(s.cwd)));
    s.minutes = burstMinutes(s.bursts);
  }

  // ---- time
  const chatBursts = chats ? chats.bursts : [];
  const interactiveBursts = [];
  for (const s of main) if (!s.headless || s.human > 0) for (const b of s.bursts) interactiveBursts.push(b);
  const allMainBursts = main.flatMap((s) => s.bursts);
  const allBursts = sessions.flatMap((s) => s.bursts);
  const youMinutes = unionMinutes([...interactiveBursts, ...chatBursts]);
  const wallMinutes = unionMinutes([...allMainBursts, ...chatBursts]);
  const agentMinutes = burstMinutes(allBursts);
  const codeWall = unionMinutes(allBursts);
  const par = peakConcurrency(allBursts);

  // ---- surfaces
  const surf = new Map();
  for (const s of main) {
    const key = s.entry || 'cli';
    const g = surf.get(key) || { key, label: surfaceLabel(key), sessions: 0, prompts: 0, agentPrompts: 0, bursts: [] };
    g.sessions++;
    g.prompts += s.human;
    g.agentPrompts += s.delegated;
    for (const b of s.bursts) g.bursts.push(b);
    surf.set(key, g);
  }
  if (chats && chats.convs) {
    surf.set('claude-ai', { key: 'claude-ai', label: 'claude.ai', sessions: chats.convs, prompts: chats.humanMsgs, agentPrompts: 0, bursts: chatBursts });
  }
  const surfaceList = [...surf.values()].map((g) => ({ key: g.key, label: g.label, sessions: g.sessions, prompts: g.prompts, agentPrompts: g.agentPrompts, minutes: Math.round(unionMinutes(g.bursts)) }));
  const surfaceMinutes = sum(Object.fromEntries(surfaceList.map((s) => [s.key, s.minutes])));
  // Merge surfaces that share a label (e.g. sdk-ts + sdk-py).
  const merged = new Map();
  for (const s of surfaceList) {
    const m = merged.get(s.label);
    if (m) {
      m.sessions += s.sessions;
      m.prompts += s.prompts;
      m.agentPrompts += s.agentPrompts;
      m.minutes += s.minutes;
    } else merged.set(s.label, { ...s });
  }
  const surfaces = [...merged.values()]
    .map((s) => ({ ...s, share: share(s.minutes, surfaceMinutes) }))
    .sort((a, b) => b.minutes - a.minutes);

  // ---- projects
  const proj = new Map();
  for (const s of main) {
    const g = proj.get(s.project) || { name: s.project, sessions: 0, prompts: 0, agentPrompts: 0, subagents: 0, bursts: [], start: s.start, end: s.end };
    g.sessions++;
    g.prompts += s.human;
    g.agentPrompts += s.delegated;
    for (const b of s.bursts) g.bursts.push(b);
    g.start = Math.min(g.start, s.start);
    g.end = Math.max(g.end, s.end);
    proj.set(s.project, g);
  }
  for (const s of subs) {
    const g = proj.get(s.project);
    if (g) g.subagents++;
  }
  const projects = [...proj.values()]
    .map((g) => ({ name: g.name, sessions: g.sessions, prompts: g.prompts, agentPrompts: g.agentPrompts, subagents: g.subagents, minutes: Math.round(unionMinutes(g.bursts)), start: g.start, end: g.end }))
    .sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts)
    .slice(0, 10);

  // ---- top sessions & the marathon
  const titleOf = (s) => s.title || s.firstPrompt || s.firstDelegated || s.project;
  const sessionsTop = main
    .slice()
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 5)
    .map((s) => ({ title: snippet(titleOf(s), 80), project: s.project, minutes: Math.round(s.minutes), start: s.start, surface: surfaceLabel(s.entry), titled: !!s.title }));
  let marathon = null;
  for (const s of main) {
    for (const [a, b] of s.bursts) {
      if (!marathon || b - a > marathon.end - marathon.start) marathon = { start: a, end: b, title: snippet(titleOf(s), 80), project: s.project, surface: surfaceLabel(s.entry) };
    }
  }
  if (marathon) marathon.minutes = Math.round((marathon.end - marathon.start) / MIN);

  // ---- models & tokens
  const modelsRaw = (code && code.models) || {};
  const totalModelMsgs = sum(Object.fromEntries(Object.entries(modelsRaw).map(([k, v]) => [k, v.msgs])));
  let apiCost = 0;
  let costKnown = false;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const byLabel = new Map();
  for (const [id, u] of Object.entries(modelsRaw)) {
    tokens.input += u.inTok;
    tokens.output += u.out;
    tokens.cacheRead += u.cr;
    tokens.cacheWrite += u.cw5 + u.cw1h;
    const c = costOf(id, u);
    if (c !== null) {
      apiCost += c;
      costKnown = true;
    }
    const label = modelLabel(id);
    const m = byLabel.get(label) || { id, label, family: modelFamily(id), msgs: 0, output: 0 };
    m.msgs += u.msgs;
    m.output += u.out;
    byLabel.set(label, m);
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  const models = [...byLabel.values()].map((m) => ({ ...m, share: share(m.msgs, totalModelMsgs) })).sort((a, b) => b.msgs - a.msgs);

  // Model eras: the top model each month, merged into runs.
  const mm = (code && code.modelMonths) || {};
  const eras = [];
  for (const month of Object.keys(mm).sort()) {
    const counts = {};
    for (const [id, c] of Object.entries(mm[month])) counts[modelLabel(id)] = (counts[modelLabel(id)] || 0) + c;
    const [label] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || [];
    if (!label) continue;
    const last = eras[eras.length - 1];
    if (last && last.label === label) last.to = month;
    else eras.push({ label, from: month, to: month });
  }

  // ---- tools, commands, languages, web
  const tools = top((code && code.tools) || {}, 10).map(({ key, count }) => ({ name: key, ...toolLabel(key), count }));
  const commands = top((code && code.bash) || {}, 10).map(({ key, count }) => ({ name: key, count }));
  const langs = Object.fromEntries(Object.entries((code && code.langs) || {}).filter(([k]) => !NOT_LANGUAGES.has(k)));
  const langTotal = sum(langs);
  const languages = top(langs, 8).map(({ key, count }) => ({ name: key, count, share: share(count, langTotal) }));
  const domains = top((code && code.domains) || {}, 8).map(({ key, count }) => ({ name: key, count }));
  const subagents = top((code && code.subagentTypes) || {}, 8).map(({ key, count }) => ({ name: key, count }));
  const slash = top((code && code.slash) || {}, 8).map(({ key, count }) => ({ name: key, count }));
  const permModes = (code && code.permModes) || {};
  const permTotal = sum(permModes);

  // ---- clock
  const hourYou = new Array(24).fill(0);
  const weekYou = new Array(7).fill(0);
  if (code) code.hourHuman.forEach((v, i) => (hourYou[i] += v));
  if (chats) chats.hourHuman.forEach((v, i) => (hourYou[i] += v));
  if (code) code.weekdayHuman.forEach((v, i) => (weekYou[i] += v));
  if (chats) chats.weekdayHuman.forEach((v, i) => (weekYou[i] += v));
  let basis = 'prompts';
  let byHour = hourYou;
  if (sum(Object.assign({}, hourYou)) < 25 && code) {
    basis = 'activity';
    byHour = code.hourAll.slice();
  }
  const hourTotal = byHour.reduce((a, b) => a + b, 0);
  const nightShare = share([22, 23, 0, 1, 2, 3, 4].reduce((a, h) => a + byHour[h], 0), hourTotal);
  const morningShare = share([5, 6, 7, 8].reduce((a, h) => a + byHour[h], 0), hourTotal);
  const peakHour = byHour.indexOf(Math.max(...byHour));
  const peakWeekday = weekYou.indexOf(Math.max(...weekYou));

  // ---- days, streaks, months
  const calendar = {};
  const dayYou = {};
  const dayClaude = {};
  const addDay = (k, you, claude) => {
    const total = you + claude;
    if (!total) return;
    calendar[k] = (calendar[k] || 0) + total;
    dayYou[k] = (dayYou[k] || 0) + you;
    dayClaude[k] = (dayClaude[k] || 0) + claude;
  };
  if (code) for (const [k, v] of Object.entries(code.days)) addDay(k, v.h, v.a + v.d);
  if (chats) for (const [k, v] of Object.entries(chats.days)) addDay(k, v.c, v.a);
  const activeDays = Object.keys(calendar).length;
  const streak = longestStreak(Object.keys(calendar));
  let busiest = null;
  for (const k of Object.keys(calendar)) {
    const cand = { date: k, you: dayYou[k] || 0, claude: dayClaude[k] || 0 };
    if (!busiest || cand.you > busiest.you || (cand.you === busiest.you && cand.claude > busiest.claude)) busiest = cand;
  }
  const monthMap = {};
  const mget = (k) => monthMap[k] || (monthMap[k] = { month: k, you: 0, agents: 0, claude: 0, sessions: 0, chats: 0 });
  if (code) for (const [k, v] of Object.entries(code.months)) {
    const m = mget(k);
    m.you += v.h;
    m.agents += v.d;
    m.claude += v.a;
    m.sessions += v.s || 0;
  }
  if (chats) for (const [k, v] of Object.entries(chats.months)) {
    const m = mget(k);
    m.you += v.c;
    m.claude += v.a;
    m.chats += v.n || 0;
  }
  const months = Object.values(monthMap).sort((a, b) => (a.month < b.month ? -1 : 1));
  const topMonth = months.reduce((a, m) => (!a || m.you + m.agents > a.you + a.agents ? m : a), null);

  // ---- words & phrases
  const words = mergeCounts(mergeCounts({}, code ? code.words : {}), chats ? chats.words : {});
  const phrases = mergeCounts(mergeCounts({}, code ? code.phrases : {}), chats ? chats.phrases : {});
  const claudeisms = mergeCounts(mergeCounts({}, code ? code.claudeisms : {}), chats ? chats.claudeisms : {});
  const nameLc = (opts.name || '').toLowerCase();
  const topWords = top(words, 30)
    .filter(({ key }) => key !== nameLc && key !== 'claude')
    .slice(0, 12)
    .map(({ key, count }) => ({ word: key, count }));

  // ---- chats
  let chatOut = null;
  if (chats && chats.convs) {
    const topicTotal = sum(chats.topics);
    const toolCounts = chats.tools || {};
    const artifacts = Object.entries(toolCounts).filter(([k]) => /artifact|create_file|str_replace|repl/i.test(k)).reduce((a, [, v]) => a + v, 0);
    const webSearches = Object.entries(toolCounts).filter(([k]) => /search|fetch/i.test(k)).reduce((a, [, v]) => a + v, 0);
    chatOut = {
      conversations: chats.convs,
      messagesYou: chats.humanMsgs,
      messagesClaude: chats.assistantMsgs,
      minutes: Math.round(unionMinutes(chatBursts)),
      topics: top(chats.topics, 6).map(({ key, count }) => ({ name: key, count, share: share(count, topicTotal) })),
      top: (chats.topConvs || []).slice(0, 5),
      artifacts,
      webSearches,
      attachments: (chats.attachments || 0) + (chats.files || 0),
      projects: chats.projects || 0,
      thinking: chats.thinking || 0,
      first: chats.first,
      longestMsg: chats.longestMsg,
    };
  }

  // ---- totals
  const codePrompts = n.humanPrompts || 0;
  const chatMessages = chats ? chats.humanMsgs : 0;
  const codeReplies = sessions.reduce((a, s) => a + s.msgs, 0);
  const claudeReplies = codeReplies + (chats ? chats.assistantMsgs : 0);
  const wordsYou = (n.humanWords || 0) + (chats ? chats.humanWords : 0);
  const wordsClaude = (n.claudeWords || 0) + (chats ? chats.claudeWords : 0);
  const linesAdded = main.reduce((a, s) => a + (s.linesAdded || 0), 0);
  const totals = {
    youMessages: codePrompts + chatMessages,
    codePrompts,
    chatMessages,
    agentPrompts: n.delegatedPrompts || 0,
    claudeReplies,
    sessions: main.length,
    subagentRuns: subs.length,
    conversations: chats ? chats.convs : 0,
    youMinutes: Math.round(youMinutes),
    wallMinutes: Math.round(wallMinutes),
    agentMinutes: Math.round(agentMinutes),
    activeDays,
    wordsYou,
    wordsClaude,
    tokens,
    apiCost: costKnown ? Math.round(apiCost) : null,
    toolCalls: n.toolCalls || 0,
    linesWritten: n.linesWritten || 0,
    linesAdded,
    filesTouched: (code && code.filesTouched) || 0,
    gitCommits: n.gitCommits || 0,
    prsOpened: n.prsOpened || 0,
    testRuns: n.testRuns || 0,
    webSearches: (n.webSearches || 0) + (chatOut ? chatOut.webSearches : 0),
    webFetches: n.webFetches || 0,
    browserActions: n.browserActions || 0,
    images: n.images || 0,
    interrupts: n.interrupts || 0,
    rateLimits: code && code.limitTs ? limitEvents(code.limitTs) : n.rateLimits || 0,
    compactions: n.compactions || 0,
    plans: n.plans || 0,
    thinking: (n.thinking || 0) + (chats ? chats.thinking || 0 : 0),
    questions: (n.questions || 0) + (chats ? chats.questions || 0 : 0),
    versions: code ? Object.keys(code.versions).length : 0,
    longestPrompt: Math.max(n.longestPrompt || 0, chats ? chats.longestMsg || 0 : 0),
  };

  // ---- the first thing you did this year
  let firsts = null;
  const firstCode = main.filter((s) => s.human > 0).sort((a, b) => a.start - b.start)[0] || main.slice().sort((a, b) => a.start - b.start)[0];
  const firstChat = chats && chats.first;
  if (firstChat && (!firstCode || firstChat.start <= firstCode.start)) firsts = { kind: 'chat', start: firstChat.start, title: firstChat.title };
  else if (firstCode) firsts = { kind: 'code', start: firstCode.start, title: snippet(titleOf(firstCode), 80), project: firstCode.project, surface: surfaceLabel(firstCode.entry) };

  // ---- personality
  const edits = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].reduce((a, k) => a + (((code && code.tools) || {})[k] || 0), 0);
  const avgSessionMin = main.length ? main.reduce((a, s) => a + s.minutes, 0) / main.length : 0;
  const learning = chatOut ? chatOut.topics.filter((t) => /Learning|School/.test(t.name)).reduce((a, t) => a + t.share, 0) : 0;
  const pers = personality({
    agentToYou: youMinutes > 0 ? agentMinutes / youMinutes : agentMinutes > 0 ? 8 : 0,
    peakParallel: par.peak,
    delegatedShare: share(totals.agentPrompts, totals.agentPrompts + totals.youMessages),
    nightShare,
    morningShare,
    editShare: share(edits, totals.toolCalls),
    linesWritten: totals.linesWritten,
    webShare: share((n.webSearches || 0) + (n.webFetches || 0), totals.toolCalls),
    learningShare: learning,
    chatShare: share(chatMessages, totals.youMessages),
    longestBurstMin: marathon ? marathon.minutes : 0,
    avgSessionMin,
    sessionsPerDay: share(main.length, activeDays),
    languages: languages.filter((l) => l.share >= 0.03).length,
  });

  // ---- fun comparisons
  const comparisons = {
    novelsClaude: wordsClaude / NOVEL_WORDS,
    novelsYou: wordsYou / NOVEL_WORDS,
    wikipedias: tokens.total / WIKIPEDIA_TOKENS,
    warAndPeace: tokens.total / WAR_AND_PEACE_TOKENS,
    hoursPerActiveDay: activeDays ? youMinutes / 60 / activeDays : 0,
    claudesWhileActive: codeWall > 0 ? agentMinutes / codeWall : 0,
  };

  return {
    v: 1,
    year: opts.year,
    label: opts.label || String(opts.year),
    generatedAt: new Date().toISOString(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    name: opts.name || null,
    demo: !!opts.demo,
    sources: {
      code: code ? { files: code.files, bytes: code.bytes, sessions: main.length, subagents: subs.length } : null,
      chats: chats ? { exports: chats.exports.length, conversations: chats.convs } : null,
      t3: !!opts.t3,
    },
    totals,
    firsts,
    surfaces,
    projects,
    sessionsTop,
    marathon,
    parallel: { peak: par.peak, at: par.at, avg: comparisons.claudesWhileActive },
    models,
    modelEras: eras,
    tools,
    commands,
    languages,
    domains,
    subagents,
    slash,
    permissionModes: permModes,
    yoloShare: share((permModes.bypassPermissions || 0), permTotal),
    autoShare: share((permModes.auto || 0) + (permModes.acceptEdits || 0), permTotal),
    clock: { byHour, byWeekday: weekYou, basis, peakHour, peakWeekday, nightShare, morningShare },
    days: { calendar, busiest, streak, activeDays },
    months,
    topMonth,
    words: { top: topWords, phrases },
    claudeisms,
    chats: chatOut,
    personality: pers,
    comparisons,
  };
}
