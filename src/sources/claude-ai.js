// Reads a claude.ai data export (Settings > Privacy > Export data). The export
// is a zip holding conversations.json (an array of conversations, each with
// chat_messages), plus users.json / projects.json in most exports. Everything is
// parsed locally and streamed, so large exports are fine.
//
// The format isn't formally documented, so every field is read defensively:
// message text can live in `text` or in `content[]` blocks; timestamps are ISO.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listZip, openEntry } from './zip.js';
import { splitJsonArrayStream } from './json-stream.js';
import { toBursts } from './claude-code-scan.js';
import { firstName } from './identity.js';
import { inc, prune } from '../stats/counter.js';
import { countWords, interestingWords, YOU_PHRASES, CLAUDEISMS, countMatches, dayKey, monthKey, snippet } from '../stats/text.js';

const EXPORT_FILE = 'conversations.json';

function safeStat(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

/** Describe a path the user gave us: zip, folder, or conversations.json. */
export function describeExport(p) {
  const st = safeStat(p);
  if (!st) return null;
  if (st.isDirectory()) {
    const direct = path.join(p, EXPORT_FILE);
    if (fs.existsSync(direct)) return { kind: 'dir', path: p, mtime: st.mtimeMs };
    // one level down (an extracted folder inside a folder)
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory() && fs.existsSync(path.join(p, e.name, EXPORT_FILE))) {
        return { kind: 'dir', path: path.join(p, e.name), mtime: st.mtimeMs };
      }
    }
    return null;
  }
  if (p.toLowerCase().endsWith('.zip')) {
    try {
      const entries = listZip(p);
      if (entries.some((e) => e.name.split('/').pop() === EXPORT_FILE)) return { kind: 'zip', path: p, mtime: st.mtimeMs };
    } catch {
      return null;
    }
    return null;
  }
  if (path.basename(p) === EXPORT_FILE) return { kind: 'json', path: p, mtime: st.mtimeMs };
  return null;
}

/** Look for exports in the usual places (Downloads, Desktop, Documents). */
export function findChatExports(extraDirs = []) {
  const home = os.homedir();
  const dirs = [...extraDirs, path.join(home, 'Downloads'), path.join(home, 'Desktop'), path.join(home, 'Documents')];
  const found = [];
  const seen = new Set();
  for (const d of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    let zips = 0;
    for (const e of entries) {
      const p = path.join(d, e.name);
      let desc = null;
      if (e.isFile() && e.name.toLowerCase().endsWith('.zip')) {
        if (++zips > 400) continue;
        desc = describeExport(p);
      } else if (e.isDirectory() && (/^data-/i.test(e.name) || /claude/i.test(e.name) || /export/i.test(e.name))) {
        desc = describeExport(p);
      } else if (e.isFile() && e.name === EXPORT_FILE) {
        desc = describeExport(p);
      }
      if (desc && !seen.has(desc.path)) {
        seen.add(desc.path);
        found.push(desc);
      }
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime);
}

/** Open a named JSON file from an export as a stream (or null). */
function openExportFile(src, name) {
  if (src.kind === 'zip') {
    const entry = listZip(src.path).find((e) => e.name.split('/').pop() === name);
    return entry ? openEntry(src.path, entry) : null;
  }
  const dir = src.kind === 'dir' ? src.path : path.dirname(src.path);
  const p = path.join(dir, name);
  return fs.existsSync(p) ? fs.createReadStream(p, { highWaterMark: 1 << 20 }) : null;
}

async function readSmallJson(src, name) {
  const s = openExportFile(src, name);
  if (!s) return null;
  const chunks = [];
  let size = 0;
  for await (const c of s) {
    chunks.push(c);
    size += c.length;
    if (size > 64 * 1024 * 1024) {
      s.destroy();
      return null;
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

// Conversation titles -> "genres". First match wins, so order matters.
export const TOPICS = [
  ['Code & debugging', /\b(code|coding|bug|debug|error|exception|python|javascript|typescript|react|next\.?js|node|api|function|script|sql|css|html|regex|docker|kubernetes|deploy|git|github|database|backend|frontend|compile|rust|java|swift|kotlin|golang|c\+\+|programming|refactor|endpoint|server|app)\b/i],
  ['Startups & business', /\b(startup|business|market|pricing|strategy|investor|pitch|product|customer|revenue|yc|y combinator|founder|competitor|sales|marketing|growth|saas|go-to-market|gtm|fundraising|venture|b2b|brand)\b/i],
  ['Career & jobs', /\b(resume|cv|cover letter|interview|job|career|salary|offer|recruiter|internship|hiring|application|linkedin|promotion|portfolio)\b/i],
  ['Writing & editing', /\b(write|writing|essay|email|letter|rewrite|edit|draft|blog|story|poem|copy|proofread|post|tweet|article|speech|caption|wording|tone|grammar)\b/i],
  ['Data & analysis', /\b(data|dataset|analysis|analy[sz]e|chart|excel|spreadsheet|csv|statistic|regression|dashboard|metrics|forecast|model(ing)?)\b/i],
  ['Learning & ideas', /\b(explain|explanation|what is|how does|learn|understand|concept|history|science|math|physics|chemistry|biology|philosophy|theory|economics|psychology|research|paper)\b/i],
  ['School & study', /\b(homework|exam|assignment|class|course|lecture|quiz|study|university|college|thesis|professor|syllabus|grade)\b/i],
  ['Money', /\b(budget|tax|taxes|invest|investing|stock|finance|financial|loan|mortgage|savings|crypto|retirement|bank)\b/i],
  ['Health & fitness', /\b(health|workout|diet|nutrition|sleep|symptom|exercise|gym|meal|calorie|doctor|medical|fitness|running|protein|injury|therapy)\b/i],
  ['Travel & life', /\b(travel|trip|itinerary|flight|hotel|vacation|recipe|cook|cooking|gift|wedding|party|apartment|house|car|move|moving|dating|relationship|birthday|restaurant)\b/i],
  ['Creative', /\b(design|logo|art|music|song|lyrics|game|brainstorm|name ideas|naming|character|novel|screenplay|poster|illustration|video)\b/i],
];

export function topicOf(title) {
  if (!title) return null;
  for (const [name, re] of TOPICS) if (re.test(title)) return name;
  return null;
}

function messageText(m) {
  let t = '';
  if (Array.isArray(m.content)) {
    for (const b of m.content) {
      if (b && b.type === 'text' && typeof b.text === 'string') t += (t ? '\n' : '') + b.text;
    }
  }
  if (!t && typeof m.text === 'string') t = m.text;
  return t;
}

export function createChatState(range) {
  return {
    range,
    seen: new Set(),
    exports: [],
    convs: 0,
    shaped: 0, // conversations in claude.ai's format (vs. e.g. a ChatGPT export)
    humanMsgs: 0,
    assistantMsgs: 0,
    humanWords: 0,
    claudeWords: 0,
    longestMsg: 0,
    questions: 0,
    hourHuman: new Array(24).fill(0),
    weekdayHuman: new Array(7).fill(0),
    days: {},
    months: {},
    bursts: [],
    convList: [], // { title, msgs, humanMsgs, start, end, activeDays, topic }
    topics: {},
    words: {},
    phrases: {},
    claudeisms: {},
    tools: {},
    attachments: 0,
    files: 0,
    thinking: 0,
    name: null,
    projects: 0,
    projectNames: [],
  };
}

/** Fold one conversation object into the state. */
export function addConversation(st, conv) {
  if (!conv || typeof conv !== 'object') return;
  const id = conv.uuid || conv.id;
  if (id) {
    if (st.seen.has(id)) return;
    st.seen.add(id);
  }
  if (Array.isArray(conv.chat_messages)) st.shaped++;
  const msgs = Array.isArray(conv.chat_messages) ? conv.chat_messages : [];
  const convFallback = Date.parse(conv.created_at || conv.updated_at || '');
  const ts = [];
  const days = new Set();
  let human = 0;
  let total = 0;
  for (const m of msgs) {
    if (!m || typeof m !== 'object') continue;
    let ms = Date.parse(m.created_at || m.updated_at || '');
    if (!Number.isFinite(ms)) ms = convFallback;
    if (!(ms >= st.range.start && ms < st.range.end)) continue;
    const sender = m.sender || m.role;
    const isHuman = sender === 'human' || sender === 'user';
    const text = messageText(m);
    ts.push(ms);
    total++;
    const dk = dayKey(ms);
    days.add(dk);
    const D = st.days[dk] || (st.days[dk] = { c: 0, a: 0 });
    const M = st.months[monthKey(ms)] || (st.months[monthKey(ms)] = { c: 0, a: 0, n: 0 });
    if (Array.isArray(m.content)) {
      for (const b of m.content) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'tool_use' && typeof b.name === 'string') inc(st.tools, b.name);
        else if (b.type === 'thinking') st.thinking++;
      }
    }
    if (isHuman) {
      human++;
      st.humanMsgs++;
      D.c++;
      M.c++;
      const d = new Date(ms);
      st.hourHuman[d.getHours()]++;
      st.weekdayHuman[d.getDay()]++;
      const w = countWords(text);
      st.humanWords += w;
      if (w > st.longestMsg) st.longestMsg = w;
      if (text.includes('?')) st.questions++;
      for (const word of interestingWords(text)) inc(st.words, word);
      const head = text.length > 4000 ? text.slice(0, 4000) : text;
      for (const k in YOU_PHRASES) {
        const c = countMatches(YOU_PHRASES[k], head);
        if (c) inc(st.phrases, k, c);
      }
      if (Array.isArray(m.attachments)) st.attachments += m.attachments.length;
      if (Array.isArray(m.files)) st.files += m.files.length;
    } else {
      st.assistantMsgs++;
      D.a++;
      M.a++;
      st.claudeWords += countWords(text);
      for (const k in CLAUDEISMS) {
        const c = countMatches(CLAUDEISMS[k], text);
        if (c) inc(st.claudeisms, k, c);
      }
    }
  }
  if (!total) return;
  st.convs++;
  const start = Math.min(...ts);
  const M = st.months[monthKey(start)];
  if (M) M.n++;
  for (const b of toBursts(ts)) st.bursts.push(b);
  const title = (conv.name || conv.title || '').trim();
  const topic = topicOf(title);
  if (topic) inc(st.topics, topic);
  st.convList.push({
    title: title ? snippet(title, 80) : null,
    msgs: total,
    humanMsgs: human,
    start,
    end: Math.max(...ts),
    activeDays: days.size,
    topic,
  });
}

/** Scan one export into the state. Returns the number of conversations read. */
export async function scanChatExport(st, src) {
  const stream = openExportFile(src, EXPORT_FILE);
  if (!stream) throw new Error(`no ${EXPORT_FILE} in ${src.path}`);
  const before = st.convs;
  const shapedBefore = st.shaped;
  const res = await splitJsonArrayStream(stream, (conv) => addConversation(st, conv));
  if (res.count > 0 && st.shaped === shapedBefore) {
    st.exports.push({ path: src.path, kind: src.kind, conversations: res.count, inRange: 0, parseErrors: res.errors, foreign: true });
    return 0;
  }
  // Best-effort extras: your first name and claude.ai Projects.
  const users = await readSmallJson(src, 'users.json').catch(() => null);
  const u = Array.isArray(users) ? users[0] : users;
  const full = u && (u.full_name || u.name || u.display_name);
  if (full && !st.name) st.name = firstName(String(full));
  const projects = await readSmallJson(src, 'projects.json').catch(() => null);
  if (Array.isArray(projects)) {
    for (const p of projects) {
      const created = Date.parse((p && p.created_at) || '');
      if (Number.isFinite(created) && !(created >= st.range.start && created < st.range.end)) continue;
      st.projects++;
      if (p && p.name && st.projectNames.length < 50) st.projectNames.push(snippet(p.name, 60));
    }
  }
  st.exports.push({ path: src.path, kind: src.kind, conversations: res.count, inRange: st.convs - before, parseErrors: res.errors });
  return res.count;
}

export function finalizeChats(st) {
  const { seen, ...rest } = st;
  rest.convList.sort((a, b) => b.msgs - a.msgs);
  const first = rest.convList.reduce((a, c) => (!a || c.start < a.start ? c : a), null);
  return {
    ...rest,
    first: first ? { title: first.title, start: first.start } : null,
    topConvs: rest.convList.slice(0, 25),
    convList: undefined,
    words: prune(rest.words, 3000),
  };
}
