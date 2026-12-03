// Scans Claude Code transcripts (~/.claude/projects/**/*.jsonl) into mergeable
// aggregates. Pure Node, no dependencies. Used inside worker threads, and
// directly by tests.
//
// Transcript format notes (observed across Claude Code 1.x-2.x):
// - one JSON record per line; `type` is user | assistant | summary | system |
//   custom-title | ai-title | cost-state | attachment | api-request* | ...
// - an assistant API message is often split across several lines (one per
//   content block) that share message.id and repeat the same usage, so usage
//   must be counted once per message.id
// - resumed/forked sessions can copy earlier records; record `uuid` dedupes them
// - newer versions tag user records with promptSource / turnOrigin / origin,
//   which tell typed prompts apart from SDK, peer and system turns

import fs from 'node:fs';
import { inc, prune } from '../stats/counter.js';
import {
  countWords, interestingWords, YOU_PHRASES, CLAUDEISMS, countMatches, languageOf,
  commandHeads, RE_GIT_COMMIT, RE_PR_CREATE, RE_TESTS, hostOf, dayKey, monthKey, snippet, t3Key,
} from '../stats/text.js';

export const IDLE_MS = 10 * 60 * 1000; // a gap longer than this ends a burst of activity

const NL = 0x0a;

/** Yields each line of a file as a Buffer, reading in chunks (files can be GBs). */
export function* readLines(file, chunkSize = 1 << 20) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(chunkSize);
    let parts = []; // pieces of a line that spans chunks
    let n;
    while ((n = fs.readSync(fd, buf, 0, chunkSize, null)) > 0) {
      const view = buf.subarray(0, n);
      let start = 0;
      let idx;
      while ((idx = view.indexOf(NL, start)) !== -1) {
        if (parts.length) {
          parts.push(view.subarray(start, idx));
          yield Buffer.concat(parts);
          parts = [];
        } else {
          // A view into the reused chunk buffer: callers must consume it before
          // asking for the next line (the for...of loop in scanFile does).
          yield view.subarray(start, idx);
        }
        start = idx + 1;
      }
      if (start < n) parts.push(Buffer.from(view.subarray(start)));
    }
    if (parts.length) yield Buffer.concat(parts);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * range: { start, end } epoch ms. t3: optional { user: string[], agent: string[] }
 * of t3Key()s telling T3 Code prompts you typed from ones agents sent.
 */
export function createState(range, t3 = null) {
  let t3map = null;
  if (t3 && (t3.user.length || t3.agent.length)) {
    t3map = new Map();
    for (const k of t3.agent) t3map.set(k, 'agent');
    for (const k of t3.user) t3map.set(k, 'user');
  }
  return {
    range,
    t3: t3map,
    seenUuids: new Set(),
    seenMsgIds: new Set(),
    files: 0,
    bytes: 0,
    badLines: 0,
    sessions: [],
    hourHuman: new Array(24).fill(0),
    hourAll: new Array(24).fill(0),
    weekdayHuman: new Array(7).fill(0),
    days: {}, // 'YYYY-MM-DD' -> { h: typed prompts, d: delegated prompts, a: assistant msgs }
    months: {}, // 'YYYY-MM' -> same + s (sessions started)
    tools: {},
    bash: {},
    domains: {},
    langs: {},
    filesTouched: new Set(),
    models: {}, // id -> { msgs, inTok, out, cr, cw5, cw1h }
    modelMonths: {}, // 'YYYY-MM' -> { id: msgs }
    words: {},
    phrases: {},
    claudeisms: {},
    slash: {},
    permModes: {},
    subagentTypes: {},
    surfacePrompts: {},
    versions: {},
    limitTs: [], // when usage limits were hit
    n: {
      humanPrompts: 0, delegatedPrompts: 0, humanWords: 0, claudeWords: 0, longestPrompt: 0,
      questions: 0, interrupts: 0, images: 0, compactions: 0, apiErrors: 0, rateLimits: 0,
      thinking: 0, toolCalls: 0, linesWritten: 0, gitCommits: 0, prsOpened: 0, testRuns: 0,
      webSearches: 0, webFetches: 0, agentsSpawned: 0, plans: 0, todos: 0, browserActions: 0,
    },
  };
}

const HUMAN_SOURCES = new Set(['typed', 'suggestion_accepted', 'queued', 'paste', 'voice', 'dictation']);

export function isHeadlessEntry(e) {
  return typeof e === 'string' && (e.startsWith('sdk') || e === 'mcp' || e === 'github-action' || e === 'headless');
}

/** 'human' | 'agent' | 'system' for a user record that carries prompt text. */
export function classifyPrompt(rec, text = '', t3 = null) {
  if (rec.isSidechain) return 'agent';
  // T3 Code labels messages its agents/tools send into a thread.
  if (text.startsWith('[T3 Code:')) return 'agent';
  if (t3 && rec.entrypoint === 't3-code') {
    const cb = t3.get(t3Key(text));
    if (cb === 'agent') return 'agent';
    if (cb === 'user') return 'human';
  }
  const headless = isHeadlessEntry(rec.entrypoint);
  const to = rec.turnOrigin;
  if (to) {
    if (to === 'human') return 'human';
    if (to === 'sdk') return headless ? 'agent' : 'human';
    if (to === 'task_notification') return 'system';
    return 'agent'; // peer, scheduled, ...
  }
  const ps = rec.promptSource;
  if (ps) {
    if (HUMAN_SOURCES.has(ps)) return 'human';
    if (ps === 'sdk') return headless ? 'agent' : 'human';
    return 'system';
  }
  const ok = rec.origin && rec.origin.kind;
  if (ok) {
    if (ok === 'human') return 'human';
    if (ok === 'task-notification') return 'system';
    return 'agent';
  }
  return headless ? 'agent' : 'human';
}

const COMMAND_RE = /<command-name>\s*\/?([\w:.-]+)\s*<\/command-name>/;
const WRAPPER_RE = /^<(local-command-|bash-stdout|bash-stderr|task-notification|system-reminder|command-message|command-args|user-memory-input|tick|teammate-message)/;

function lineCount(s) {
  if (typeof s !== 'string' || !s.length) return 0;
  let n = 1;
  let i = -1;
  while ((i = s.indexOf('\n', i + 1)) !== -1) n++;
  return n;
}

function dayBucket(st, ms) {
  const k = dayKey(ms);
  return st.days[k] || (st.days[k] = { h: 0, d: 0, a: 0 });
}

function monthBucket(st, ms) {
  const k = monthKey(ms);
  return st.months[k] || (st.months[k] = { h: 0, d: 0, a: 0, s: 0 });
}

function analyzeHumanText(st, text) {
  const n = countWords(text);
  st.n.humanWords += n;
  if (n > st.n.longestPrompt) st.n.longestPrompt = n;
  for (const w of interestingWords(text)) inc(st.words, w);
  const head = text.length > 4000 ? text.slice(0, 4000) : text;
  for (const k in YOU_PHRASES) {
    const c = countMatches(YOU_PHRASES[k], head);
    if (c) inc(st.phrases, k, c);
  }
  if (head.includes('?')) st.n.questions++;
}

function analyzeClaudeText(st, text) {
  if (!text || typeof text !== 'string') return;
  st.n.claudeWords += countWords(text);
  for (const k in CLAUDEISMS) {
    const c = countMatches(CLAUDEISMS[k], text);
    if (c) inc(st.claudeisms, k, c);
  }
}

function handleTool(st, sess, name, input) {
  st.n.toolCalls++;
  sess.tools++;
  if (typeof name !== 'string') return;
  inc(st.tools, name);
  input = input && typeof input === 'object' ? input : {};
  switch (name) {
    case 'Bash': {
      const cmd = input.command;
      if (typeof cmd === 'string') {
        for (const h of commandHeads(cmd)) inc(st.bash, h);
        if (RE_GIT_COMMIT.test(cmd)) st.n.gitCommits++;
        if (RE_PR_CREATE.test(cmd)) st.n.prsOpened++;
        if (RE_TESTS.test(cmd)) st.n.testRuns++;
      }
      break;
    }
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit': {
      const fp = input.file_path || input.notebook_path;
      if (typeof fp === 'string') {
        st.filesTouched.add(fp);
        const lang = languageOf(fp);
        if (lang) inc(st.langs, lang);
      }
      let lines = 0;
      if (name === 'Write') lines = lineCount(input.content);
      else if (name === 'Edit') lines = lineCount(input.new_string);
      else if (name === 'NotebookEdit') lines = lineCount(input.new_source);
      else if (Array.isArray(input.edits)) for (const e of input.edits) lines += lineCount(e && e.new_string);
      st.n.linesWritten += lines;
      sess.writtenLines += lines;
      break;
    }
    case 'WebFetch': {
      st.n.webFetches++;
      const h = typeof input.url === 'string' ? hostOf(input.url) : null;
      if (h) inc(st.domains, h);
      break;
    }
    case 'WebSearch':
      st.n.webSearches++;
      break;
    case 'Task':
    case 'Agent':
      st.n.agentsSpawned++;
      inc(st.subagentTypes, typeof input.subagent_type === 'string' ? input.subagent_type : 'general-purpose');
      break;
    case 'ExitPlanMode':
      st.n.plans++;
      break;
    case 'TodoWrite':
      st.n.todos++;
      break;
    default:
      if (/browser|chrome|playwright|puppeteer|computer/i.test(name)) st.n.browserActions++;
  }
}

function processUser(st, sess, rec, ms) {
  const c = rec.message && rec.message.content;
  let text = '';
  let images = 0;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    for (const b of c) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'tool_result') return; // tool output, not a prompt
      if (b.type === 'text' && typeof b.text === 'string') text += (text ? '\n' : '') + b.text;
      else if (b.type === 'image') images++;
    }
  }
  if (rec.isCompactSummary) {
    st.n.compactions++;
    return;
  }
  if (rec.isMeta || rec.isVisibleInTranscriptOnly) return;
  const t = text.trimStart();
  if (t.startsWith('[Request interrupted by user')) {
    if (!rec.isSidechain) st.n.interrupts++;
    return;
  }
  if (t.startsWith('This session is being continued from a previous conversation')) {
    st.n.compactions++;
    return;
  }
  const cmd = COMMAND_RE.exec(t.slice(0, 400));
  if (cmd) {
    if (!rec.isSidechain) inc(st.slash, '/' + cmd[1]);
    return;
  }
  if (WRAPPER_RE.test(t) || t.startsWith('Caveat:')) return;
  if (!t && !images) return;

  const who = classifyPrompt(rec, t, st.t3);
  if (who === 'system') return;
  const D = dayBucket(st, ms);
  const M = monthBucket(st, ms);
  if (who === 'human') {
    sess.human++;
    st.n.humanPrompts++;
    D.h++;
    M.h++;
    const d = new Date(ms);
    st.hourHuman[d.getHours()]++;
    st.weekdayHuman[d.getDay()]++;
    if (!sess.firstPrompt && t) sess.firstPrompt = snippet(t.replace(/<\/?bash-input>/g, ''), 140);
    st.n.images += images;
    analyzeHumanText(st, text);
    if (rec.permissionMode) inc(st.permModes, rec.permissionMode);
    inc(st.surfacePrompts, rec.entrypoint || 'cli');
  } else {
    sess.delegated++;
    st.n.delegatedPrompts++;
    D.d++;
    M.d++;
    if (!sess.firstDelegated && t) sess.firstDelegated = snippet(t, 140);
  }
}

function processAssistant(st, sess, rec, ms) {
  const msg = rec.message || {};
  if (rec.isApiErrorMessage || rec.error) {
    st.n.apiErrors++;
    const c = msg.content;
    const txt = Array.isArray(c) ? c.map((b) => (b && b.text) || '').join(' ') : String(c || '');
    if (rec.error === 'rate_limit' || rec.apiErrorStatus === 429 || /usage limit|rate limit|limit reached|hit your limit/i.test(txt)) {
      st.n.rateLimits++;
      if (ms) st.limitTs.push(ms);
    }
    return;
  }
  const model = msg.model;
  if (model === '<synthetic>') return;
  const id = msg.id;
  const firstSight = !id || !st.seenMsgIds.has(id);
  if (firstSight) {
    if (id) st.seenMsgIds.add(id);
    sess.msgs++;
    dayBucket(st, ms).a++;
    monthBucket(st, ms).a++;
    const u = msg.usage || {};
    const inTok = u.input_tokens || 0;
    const out = u.output_tokens || 0;
    const cr = u.cache_read_input_tokens || 0;
    let cw5 = 0;
    let cw1h = 0;
    const cc = u.cache_creation;
    if (cc && typeof cc === 'object' && (cc.ephemeral_5m_input_tokens || cc.ephemeral_1h_input_tokens)) {
      cw5 = cc.ephemeral_5m_input_tokens || 0;
      cw1h = cc.ephemeral_1h_input_tokens || 0;
    } else {
      cw5 = u.cache_creation_input_tokens || 0;
    }
    sess.inTok += inTok;
    sess.out += out;
    sess.cr += cr;
    sess.cw += cw5 + cw1h;
    if (model) {
      const m = st.models[model] || (st.models[model] = { msgs: 0, inTok: 0, out: 0, cr: 0, cw5: 0, cw1h: 0 });
      m.msgs++;
      m.inTok += inTok;
      m.out += out;
      m.cr += cr;
      m.cw5 += cw5;
      m.cw1h += cw1h;
      inc(sess.models, model);
      const mk = monthKey(ms);
      inc(st.modelMonths[mk] || (st.modelMonths[mk] = {}), model);
    }
  }
  const c = msg.content;
  if (typeof c === 'string') {
    analyzeClaudeText(st, c);
    return;
  }
  if (!Array.isArray(c)) return;
  for (const b of c) {
    if (!b || typeof b !== 'object') continue;
    switch (b.type) {
      case 'text':
        analyzeClaudeText(st, b.text);
        break;
      case 'thinking':
      case 'redacted_thinking':
        st.n.thinking++;
        break;
      case 'tool_use':
        handleTool(st, sess, b.name, b.input);
        break;
      case 'server_tool_use':
        st.n.toolCalls++;
        sess.tools++;
        if (b.name === 'web_search') {
          st.n.webSearches++;
          inc(st.tools, 'WebSearch');
        } else if (b.name === 'web_fetch') {
          st.n.webFetches++;
          inc(st.tools, 'WebFetch');
          const h = b.input && typeof b.input.url === 'string' ? hostOf(b.input.url) : null;
          if (h) inc(st.domains, h);
        } else if (typeof b.name === 'string') inc(st.tools, b.name);
        break;
      default:
        break;
    }
  }
}

function processRecord(st, sess, rec) {
  switch (rec.type) {
    case 'user':
    case 'assistant':
      break;
    case 'custom-title':
      if (typeof rec.customTitle === 'string' && rec.customTitle.trim()) sess.title = rec.customTitle.trim();
      return;
    case 'ai-title':
      if (typeof rec.aiTitle === 'string' && rec.aiTitle.trim()) sess.aiTitle = rec.aiTitle.trim();
      return;
    case 'summary':
      if (!sess.summaryTitle && typeof rec.summary === 'string') sess.summaryTitle = rec.summary.trim();
      return;
    case 'cost-state':
      if (typeof rec.totalCostUSD === 'number') sess.costUSD = Math.max(sess.costUSD || 0, rec.totalCostUSD);
      if (typeof rec.totalLinesAdded === 'number') sess.linesAdded = Math.max(sess.linesAdded || 0, rec.totalLinesAdded);
      if (typeof rec.totalLinesRemoved === 'number') sess.linesRemoved = Math.max(sess.linesRemoved || 0, rec.totalLinesRemoved);
      return;
    default:
      return;
  }
  if (rec.uuid) {
    if (st.seenUuids.has(rec.uuid)) return;
    st.seenUuids.add(rec.uuid);
  }
  if (!sess.id && rec.sessionId) sess.id = rec.sessionId;
  if (!sess.agentId && rec.agentId) sess.agentId = rec.agentId;
  if (!sess.cwd && rec.cwd) sess.cwd = rec.cwd;
  if (!sess.branch && rec.gitBranch && rec.gitBranch !== 'HEAD') sess.branch = rec.gitBranch;
  if (rec.entrypoint) inc(sess.entryCounts, rec.entrypoint);
  if (rec.version) sess.version = rec.version;

  const ms = typeof rec.timestamp === 'string' ? Date.parse(rec.timestamp) : NaN;
  if (!(ms >= st.range.start && ms < st.range.end)) return;
  sess.ts.push(ms);
  st.hourAll[new Date(ms).getHours()]++;
  if (rec.version) inc(st.versions, rec.version);
  if (rec.type === 'user') processUser(st, sess, rec, ms);
  else processAssistant(st, sess, rec, ms);
}

function newSession(file, meta) {
  return {
    file, sub: !!meta.sub, parent: meta.parent || null, id: null, agentId: null, cwd: null, branch: null,
    entryCounts: {}, version: null, title: null, aiTitle: null, summaryTitle: null, firstPrompt: null,
    firstDelegated: null, ts: [], human: 0, delegated: 0, msgs: 0, tools: 0, inTok: 0, out: 0, cr: 0, cw: 0,
    models: {}, writtenLines: 0, linesAdded: null, linesRemoved: null, costUSD: null,
  };
}

/**
 * Group timestamps into bursts separated by more than IDLE_MS. Bursts are raw
 * [first, last] pairs; the one-minute floor for time totals is applied in
 * build.js so that overlap (Claudes at once) is measured on real spans.
 */
export function toBursts(ts) {
  if (!ts.length) return [];
  ts.sort((a, b) => a - b);
  const out = [];
  let s = ts[0];
  let e = s;
  for (let i = 1; i < ts.length; i++) {
    const t = ts[i];
    if (t - e > IDLE_MS) {
      out.push([s, e]);
      s = t;
    }
    e = t;
  }
  out.push([s, e]);
  return out;
}

function finishSession(st, sess) {
  if (!sess.ts.length) return;
  const bursts = toBursts(sess.ts);
  let entry = null;
  let best = -1;
  for (const k in sess.entryCounts) if (sess.entryCounts[k] > best) { best = sess.entryCounts[k]; entry = k; }
  const start = bursts[0][0];
  if (!sess.sub) monthBucket(st, start).s++;
  st.sessions.push({
    id: sess.id, file: sess.file, sub: sess.sub, parent: sess.parent, agentId: sess.agentId,
    entry, cwd: sess.cwd, branch: sess.branch, version: sess.version,
    title: sess.title || sess.aiTitle || sess.summaryTitle || null,
    firstPrompt: sess.firstPrompt || null, firstDelegated: sess.firstDelegated || null,
    start, end: bursts[bursts.length - 1][1], bursts,
    human: sess.human, delegated: sess.delegated, msgs: sess.msgs, tools: sess.tools,
    inTok: sess.inTok, out: sess.out, cr: sess.cr, cw: sess.cw, models: sess.models,
    writtenLines: sess.writtenLines, linesAdded: sess.linesAdded, linesRemoved: sess.linesRemoved, costUSD: sess.costUSD,
  });
}

const SKIP_PREFIX = '{"type":"api-request';

/** Scan one transcript file into the state. meta: { sub, parent } */
export function scanFile(st, file, meta = {}) {
  const sess = newSession(file, meta);
  let bytes = 0;
  try {
    for (const line of readLines(file)) {
      bytes += line.length + 1;
      if (line.length < 2) continue;
      const head = line.toString('latin1', 0, Math.min(line.length, 200));
      if (head.startsWith(SKIP_PREFIX)) continue;
      // Hook/attachment rows are large and never needed.
      if (head.includes('"attachment":{') && !head.includes('"message":')) continue;
      let rec;
      try {
        rec = JSON.parse(line.toString('utf8'));
      } catch {
        st.badLines++;
        continue;
      }
      if (rec && typeof rec === 'object') processRecord(st, sess, rec);
    }
  } catch (err) {
    st.badLines++;
    if (process.env.CLAUDE_WRAPPED_DEBUG) console.error('scan failed', file, err);
  }
  st.files++;
  st.bytes += bytes;
  finishSession(st, sess);
}

/** Convert a state into a structured-clone-friendly partial. */
export function finalize(st) {
  return {
    files: st.files, bytes: st.bytes, badLines: st.badLines, sessions: st.sessions,
    hourHuman: st.hourHuman, hourAll: st.hourAll, weekdayHuman: st.weekdayHuman,
    days: st.days, months: st.months, tools: st.tools, bash: st.bash, domains: st.domains,
    langs: st.langs, filesTouched: [...st.filesTouched], models: st.models, modelMonths: st.modelMonths,
    words: prune(st.words, 4000), phrases: st.phrases, claudeisms: st.claudeisms, slash: st.slash,
    permModes: st.permModes, subagentTypes: st.subagentTypes, surfacePrompts: st.surfacePrompts,
    versions: st.versions, n: st.n, limitTs: st.limitTs,
  };
}
