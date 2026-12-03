// Finds Claude Code transcripts on this machine and scans them in parallel.
// Covers every surface that runs the Claude Code engine: the terminal CLI, the
// desktop app, IDE extensions, the Agent SDK / `claude -p`, and third-party
// apps built on it, since they all write to <config>/projects/.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { mergeCounts, mergeDeep, prune } from '../stats/counter.js';

const WORKER = fileURLToPath(new URL('./claude-code-worker.js', import.meta.url));

const DENIED = new Set(['EACCES', 'EPERM']);

function safeReaddir(dir, denied = null) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (denied && e && DENIED.has(e.code)) denied.push(dir);
    return [];
  }
}

function statOrNull(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function isDir(p) {
  const s = statOrNull(p);
  return !!s && s.isDirectory();
}

/**
 * The projects/ folder of a Claude Code config dir. A bare projects folder
 * (say, one copied from another computer) is accepted as is.
 */
export function projectsDirOf(dir) {
  const inner = path.join(dir, 'projects');
  if (isDir(inner)) return inner;
  if (isDir(dir) && (path.basename(dir) === 'projects' || safeReaddir(dir).some((e) => e.isDirectory() && e.name.startsWith('-')))) return dir;
  return null;
}

/**
 * Claude Code folders to scan: the ones passed in, $CLAUDE_CONFIG_DIR,
 * ~/.claude and ~/.config/claude. Each projects folder is listed once, however
 * it was reached. `warn(message)` hears about passed-in paths that can't be used.
 */
export function findClaudeDirs(extra = [], warn = null) {
  const home = os.homedir();
  const cands = extra.map((d) => ({ d, explicit: true }));
  if (process.env.CLAUDE_CONFIG_DIR) {
    for (const d of process.env.CLAUDE_CONFIG_DIR.split(',').map((x) => x.trim()).filter(Boolean)) cands.push({ d });
  }
  cands.push({ d: path.join(home, '.claude') });
  cands.push({ d: path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'claude') });
  const seen = new Set();
  const out = [];
  for (const { d, explicit } of cands) {
    const dir = d.replace(/^~(?=$|[\\/])/, home);
    let real = null;
    let proj = null;
    try {
      real = fs.realpathSync(dir);
      proj = projectsDirOf(real);
      if (proj) proj = fs.realpathSync(proj);
    } catch {
      /* missing or unreadable */
    }
    if (!proj) {
      if (explicit && warn) warn(real ? `No Claude Code history in ${dir}` : `Can't find ${dir}`);
      continue;
    }
    if (seen.has(proj)) continue;
    seen.add(proj);
    out.push(real);
  }
  return out;
}

/**
 * Claude Code history that belongs to other accounts on this computer and that
 * this account can read, such as a separate user an agent runs as. Only ever
 * suggested; it is scanned only when passed with --claude-dir.
 */
export function otherUsersClaudeDirs(dirs = []) {
  const home = path.resolve(os.homedir());
  const have = new Set();
  for (const d of dirs) {
    try {
      have.add(fs.realpathSync(projectsDirOf(d) || d));
    } catch {
      /* gone */
    }
  }
  const out = [];
  for (const e of safeReaddir(path.dirname(home))) {
    const userHome = path.join(path.dirname(home), e.name);
    if (!e.isDirectory() || userHome === home) continue;
    const proj = path.join(userHome, '.claude', 'projects');
    try {
      if (have.has(fs.realpathSync(proj)) || !fs.readdirSync(proj).length) continue;
    } catch {
      continue;
    }
    out.push(path.join(userHome, '.claude'));
  }
  return out;
}

function collectJsonl(dir, out, denied, depth = 0) {
  if (depth > 4) return;
  for (const e of safeReaddir(dir, denied)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectJsonl(p, out, denied, depth + 1);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
}

/**
 * Returns transcript groups: one main session file plus its subagent files.
 * Files last modified before `sinceMs` cannot hold records in range and are skipped.
 * A session found in two places (a backup and the live folder, say) is read
 * once, from the bigger copy. Folders that can't be read are listed in `unreadable`.
 */
export function discoverTranscripts(dirs, sinceMs = 0) {
  const byKey = new Map();
  const unreadable = [];
  let duplicates = 0;
  for (const d of dirs) {
    const projects = projectsDirOf(d);
    if (!projects) continue;
    for (const pe of safeReaddir(projects, unreadable)) {
      if (!pe.isDirectory()) continue;
      const pdir = path.join(projects, pe.name);
      const bySession = new Map();
      const group = (sid) => {
        let g = bySession.get(sid);
        if (!g) {
          g = { project: pe.name, session: sid, files: [], size: 0 };
          bySession.set(sid, g);
        }
        return g;
      };
      for (const e of safeReaddir(pdir, unreadable)) {
        const p = path.join(pdir, e.name);
        if (e.isFile() && e.name.endsWith('.jsonl')) {
          const s = statOrNull(p);
          if (!s || s.mtimeMs < sinceMs) continue;
          const g = group(e.name.slice(0, -6));
          g.files.push({ path: p, size: s.size, sub: false, parent: null });
          g.size += s.size;
        } else if (e.isDirectory()) {
          const found = [];
          collectJsonl(path.join(p, 'subagents'), found, unreadable);
          for (const f of found) {
            const s = statOrNull(f);
            if (!s || s.mtimeMs < sinceMs) continue;
            const g = group(e.name);
            g.files.push({ path: f, size: s.size, sub: true, parent: e.name });
            g.size += s.size;
          }
        }
      }
      for (const g of bySession.values()) {
        const key = `${g.project}/${g.session}`;
        const prev = byKey.get(key);
        if (prev) {
          duplicates++;
          if (prev.size >= g.size) continue;
        }
        byKey.set(key, g);
      }
    }
  }
  const groups = [...byKey.values()];
  let files = 0;
  let bytes = 0;
  for (const g of groups) {
    files += g.files.length;
    bytes += g.size;
  }
  return { groups, files, bytes, unreadable, duplicates };
}

/** Greedy largest-first bin packing so workers finish at about the same time. */
/**
 * Split work across n workers. A resumed session can repeat records from an
 * earlier session in the same project, and duplicates are only caught inside
 * one worker, so whole projects go to one worker. Only a project far bigger
 * than a fair share is split up by session.
 */
export function binPack(groups, n) {
  const total = groups.reduce((a, g) => a + g.size, 0);
  const limit = (total / n) * 1.5;
  const byProject = new Map();
  for (const g of groups) {
    const u = byProject.get(g.project) || { size: 0, groups: [] };
    u.groups.push(g);
    u.size += g.size;
    byProject.set(g.project, u);
  }
  const units = [];
  for (const u of byProject.values()) {
    if (u.size > limit && u.groups.length > 1) for (const g of u.groups) units.push({ size: g.size, groups: [g] });
    else units.push(u);
  }
  const bins = Array.from({ length: n }, () => ({ size: 0, groups: [] }));
  for (const u of units.sort((a, b) => b.size - a.size)) {
    let best = bins[0];
    for (const b of bins) if (b.size < best.size) best = b;
    best.groups.push(...u.groups);
    best.size += u.size;
  }
  return bins.filter((b) => b.groups.length);
}

export function mergePartials(parts) {
  const out = {
    files: 0, bytes: 0, badLines: 0, sessions: [], hourHuman: new Array(24).fill(0),
    hourAll: new Array(24).fill(0), weekdayHuman: new Array(7).fill(0), days: {}, months: {},
    tools: {}, bash: {}, domains: {}, langs: {}, filesTouched: 0, models: {}, modelMonths: {},
    words: {}, phrases: {}, claudeisms: {}, slash: {}, permModes: {}, subagentTypes: {},
    surfacePrompts: {}, versions: {}, n: {}, limitTs: [],
  };
  const files = new Set();
  for (const p of parts) {
    out.files += p.files;
    out.bytes += p.bytes;
    out.badLines += p.badLines;
    for (const s of p.sessions) out.sessions.push(s);
    for (let i = 0; i < 24; i++) {
      out.hourHuman[i] += p.hourHuman[i];
      out.hourAll[i] += p.hourAll[i];
    }
    for (let i = 0; i < 7; i++) out.weekdayHuman[i] += p.weekdayHuman[i];
    mergeDeep(out.days, p.days);
    mergeDeep(out.months, p.months);
    mergeDeep(out.models, p.models);
    mergeDeep(out.modelMonths, p.modelMonths);
    for (const k of ['tools', 'bash', 'domains', 'langs', 'words', 'phrases', 'claudeisms', 'slash',
      'permModes', 'subagentTypes', 'surfacePrompts', 'versions', 'n']) mergeCounts(out[k], p[k]);
    for (const f of p.filesTouched) files.add(f);
    for (const t of p.limitTs || []) out.limitTs.push(t);
  }
  out.filesTouched = files.size;
  out.words = prune(out.words, 3000);
  out.n.longestPrompt = Math.max(0, ...parts.map((p) => p.n.longestPrompt || 0));
  return out;
}

/** Days Claude Code keeps transcripts: cleanupPeriodDays in settings.json, else 30. */
export function retentionDays(dirs) {
  let days = null;
  for (const d of dirs) {
    try {
      const v = Number(JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')).cleanupPeriodDays);
      if (Number.isFinite(v) && v > 0) days = Math.max(days || 0, v);
    } catch {
      /* no settings file: Claude Code's default applies */
    }
  }
  return { days: days || 30, configured: days !== null };
}

/**
 * Scan everything. range: { start, end } in epoch ms.
 * onProgress(doneBytes, totalBytes) is called as workers report.
 */
export async function scanClaudeCode({ dirs, range, onProgress, threads, t3 = null } = {}) {
  const found = discoverTranscripts(dirs, range.start);
  if (!found.groups.length) return { ...mergePartials([]), dirs, discovered: found };
  const cpu = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const n = Math.max(1, Math.min(threads || cpu, 12, found.groups.length));
  const bins = binPack(found.groups, n);
  const progress = new Array(bins.length).fill(0);
  const parts = await Promise.all(
    bins.map(
      (bin, i) =>
        new Promise((resolve, reject) => {
          const w = new Worker(WORKER, { workerData: { groups: bin.groups, range, t3 } });
          w.on('message', (m) => {
            if (m.type === 'progress') {
              progress[i] = m.bytes;
              if (onProgress) onProgress(progress.reduce((a, b) => a + b, 0), found.bytes);
            } else if (m.type === 'done') resolve(m.partial);
          });
          w.on('error', reject);
          w.on('exit', (code) => {
            if (code !== 0) reject(new Error(`scanner worker exited with code ${code}`));
          });
        }),
    ),
  );
  return { ...mergePartials(parts), dirs, discovered: found };
}
