#!/usr/bin/env node
// Claude Wrapped: your year with Claude, Spotify Wrapped style.
// Reads Claude Code transcripts and claude.ai exports on this computer and
// writes a single self-contained HTML story. Nothing is uploaded anywhere.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findClaudeDirs, scanClaudeCode, retentionDays, otherUsersClaudeDirs, projectsDirOf } from '../src/sources/claude-code.js';
import { describeExport, findChatExports, createChatState, scanChatExport, finalizeChats } from '../src/sources/claude-ai.js';
import { loadT3Authorship } from '../src/sources/t3code.js';
import { makeProjectResolver } from '../src/sources/projects.js';
import { claudeCodeFirstName, claudeCodeFirstStart, firstName } from '../src/sources/identity.js';
import { buildWrapped } from '../src/stats/build.js';
import { writeHtml } from '../src/render/html.js';
import { renderVideo } from '../src/render/video.js';

const PKG = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
const tty = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint('1');
const dim = paint('2');
const clay = paint('38;2;217;119;87');
const log = (...a) => console.error(...a);

const HELP = `
${bold('claudewrapped')} ${dim('v' + PKG.version)}
Your year with Claude, Spotify Wrapped style. Runs entirely on your computer.

${bold('Usage')}
  npx claudewrapped [options]

${bold('Options')}
  --year <yyyy>        Year to wrap (default: this year)
  --all-time           Everything, not just one year
  --chats <path>       A claude.ai export: .zip, folder or conversations.json.
                       Repeat for more accounts. Default: look in Downloads,
                       Desktop and Documents.
  --no-chats           Leave claude.ai chats out
  --claude-dir <dir>   Another Claude Code folder to read, such as another
                       account's ~/.claude or a copy from another computer
                       (repeatable)
  --name <name>        First name for your story (default: from your account)
  --no-name            Don't show a name
  --out <file>         Where to write the story (default: a private temp file)
  --video              Also save a video of your highlight reel to post
                       (totals only; needs Chrome and ffmpeg)
  --json               Also write the raw stats as JSON next to the story
  --no-cost            Leave out the "at API prices" estimate
  --no-open            Don't open the browser
  --threads <n>        Scanner threads (default: one per CPU, max 12)
  --demo               Show a story made from made-up data
  -h, --help           Show this help
  -v, --version        Show the version

${bold('Add your claude.ai chats')}
  claude.ai > Settings > Privacy > Export data. The zip arrives by email;
  save it to Downloads and run this again.

${bold('In the story')}
  tap / →  next      ←  back      hold / P  pause      S  safe mode (hide names)
`;

function parseArgs(argv) {
  const o = { chats: [], claudeDirs: [], open: true, useChats: true, useName: true };
  const need = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let inline = null;
    if (a.startsWith('--') && a.includes('=')) {
      inline = a.slice(a.indexOf('=') + 1);
      a = a.slice(0, a.indexOf('='));
    }
    const val = () => {
      if (inline !== null) return inline;
      const v = need(i, a);
      i++;
      return v;
    };
    switch (a) {
      case '-h':
      case '--help':
        o.help = true;
        break;
      case '-v':
      case '--version':
        o.version = true;
        break;
      case '--year': {
        const y = Number(val());
        if (!Number.isInteger(y) || y < 2023 || y > 2100) throw new Error('--year must be a year like 2026');
        o.year = y;
        break;
      }
      case '--all-time':
        o.allTime = true;
        break;
      case '--chats':
        o.chats.push(val());
        break;
      case '--no-chats':
        o.useChats = false;
        break;
      case '--claude-dir':
        o.claudeDirs.push(val());
        break;
      case '--name':
        o.name = val();
        break;
      case '--no-name':
        o.useName = false;
        break;
      case '--out':
        o.out = val();
        break;
      case '--json':
        o.json = true;
        break;
      case '--video':
        o.video = true;
        break;
      case '--no-cost':
        o.noCost = true;
        break;
      case '--no-open':
        o.open = false;
        break;
      case '--threads': {
        const n = Number(val());
        if (!Number.isInteger(n) || n < 1) throw new Error('--threads must be a positive number');
        o.threads = n;
        break;
      }
      case '--demo':
        o.demo = true;
        break;
      default:
        throw new Error(`unknown option: ${argv[i]}`);
    }
  }
  return o;
}

const expand = (p) => path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));
const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const num = (n) => Math.round(n).toLocaleString('en-US');

function progressBar(label, unit = gb) {
  if (!tty) return { update() {}, done() {} };
  let lastDraw = 0;
  return {
    update(done, total) {
      const now = Date.now();
      if (now - lastDraw < 80 && done < total) return;
      lastDraw = now;
      const p = total ? Math.min(1, done / total) : 0;
      const w = 24;
      const fill = Math.round(p * w);
      process.stderr.write(`\r  ${label}  ${clay('█'.repeat(fill))}${dim('░'.repeat(w - fill))}  ${String(Math.round(p * 100)).padStart(3)}%  ${dim(`${unit(done)} / ${unit(total)}`)}   `);
    },
    done() {
      process.stderr.write('\r\x1b[2K');
    },
  };
}

function tilde(p) {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}

function openInBrowser(file) {
  const cmd = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', file]] : ['xdg-open', [file]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => log(dim(`  Open it in your browser: ${file}`)));
    child.unref();
  } catch {
    log(dim(`  Open it in your browser: ${file}`));
  }
}

function defaultOut(label) {
  const dir = path.join(os.tmpdir(), 'claude-wrapped');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, `claude-wrapped-${String(label).replace(/[^\w-]+/g, '-')}.html`);
}

/** Pick the label and range for an all-time run once we know which years have data. */
function allTimeLabel(data) {
  const keys = Object.keys(data.days.calendar).sort();
  if (!keys.length) return { label: 'All time', year: new Date().getFullYear() };
  const a = keys[0].slice(0, 4);
  const b = keys[keys.length - 1].slice(0, 4);
  return { label: a === b ? a : `${a}–${b}`, year: Number(b) };
}

function teaser(d) {
  const T = d.totals;
  const lines = [];
  const hours = Math.round((T.youMinutes || T.agentMinutes) / 60);
  if (T.youMessages) lines.push(`${bold(num(T.youMessages))} messages from you${T.agentPrompts ? ` · ${num(T.agentPrompts)} from your agents` : ''}`);
  else if (T.agentPrompts) lines.push(`${bold(num(T.agentPrompts))} prompts from your agents`);
  if (hours) lines.push(`${bold(num(hours))} hours together · ${num(T.activeDays)} active days`);
  if (d.models[0]) lines.push(`Top model: ${bold(d.models[0].label)}`);
  if (d.personality) lines.push(`You're ${clay(bold(d.personality.name))}`);
  return lines.map((l) => `  ${l}`).join('\n');
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    log(`claudewrapped: ${e.message}\nRun with --help to see the options.`);
    process.exit(2);
  }
  if (o.help) return void console.log(HELP);
  if (o.version) return void console.log(PKG.version);

  const year = o.year || new Date().getFullYear();
  const cta = `npx ${PKG.name}`;
  log('');
  log(`  ${clay(bold('Claude Wrapped'))} ${dim(o.allTime ? 'all time' : year)}`);
  log('');

  let data;
  if (o.demo) {
    const { demoWrapped } = await import('../demo/generate.js');
    data = demoWrapped({ year });
    data.cta = cta;
    log(dim('  Demo mode: everything in this story is made up.'));
  } else {
    const range = o.allTime ? { start: 0, end: Date.now() + 864e5 } : { start: new Date(year, 0, 1).getTime(), end: new Date(year + 1, 0, 1).getTime() };

    // ---- Claude Code (terminal, desktop app, IDEs, T3 Code, headless agents)
    const dirs = findClaudeDirs(o.claudeDirs.map(expand), (msg) => log(`  ${clay('!')} ${msg}`));
    let code = null;
    let trimmed = false; // older transcripts were deleted before this run
    let t3 = { found: false, user: [], agent: [] };
    if (dirs.length) {
      t3 = await loadT3Authorship().catch(() => t3);
      const bar = progressBar('Reading Claude Code history');
      const t0 = Date.now();
      code = await scanClaudeCode({ dirs, range, threads: o.threads, t3, onProgress: (a, b) => bar.update(a, b) });
      bar.done();
      const disc = code.discovered || {};
      const oldestDay = Object.keys(code.days || {}).sort()[0];
      const main = code.sessions.filter((s) => !s.sub).length;
      if (main) {
        log(`  ${clay('✓')} Claude Code: ${num(main)} sessions, ${num(code.sessions.length - main)} subagent runs ${dim(`(${gb(code.bytes)} in ${((Date.now() - t0) / 1000).toFixed(1)}s)`)}`);
        if (t3.found) log(`  ${clay('✓')} T3 Code: ${t3.readable ? 'told your messages apart from agent messages' : dim('found, but its database could not be read')}`);
      } else {
        log(`  ${dim('·')} Claude Code: nothing in ${o.allTime ? 'your history' : year}`);
        code = null;
      }
      for (const d of dirs) {
        const proj = projectsDirOf(d);
        const n = (disc.unreadable || []).filter((p) => p === proj || p.startsWith(proj + path.sep)).length;
        if (n) log(`  ${clay('!')} ${n} ${n === 1 ? 'folder' : 'folders'} in ${tilde(d)} couldn't be read (no permission), so ${n === 1 ? "it's" : "they're"} left out.`);
      }
      const others = otherUsersClaudeDirs(dirs);
      if (others.length) log(dim(`    Other accounts here have Claude Code history too: ${others.join(', ')}. Add with --claude-dir.`));
      // Transcripts older than the retention window are gone for good. Say so when
      // Claude Code was first opened well before the oldest transcript left.
      const firstStart = claudeCodeFirstStart();
      if (firstStart && oldestDay) {
        const oldest = new Date(`${oldestDay}T00:00:00`).getTime();
        const from = Math.max(firstStart, range.start);
        if (oldest - from > 30 * 864e5) {
          trimmed = true;
          const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
          log(dim(`    The oldest transcript left is from ${fmtDay(oldest)}${firstStart >= range.start ? `, though you first opened Claude Code on ${fmtDay(firstStart)}` : ''}.`));
          log(dim(`    Claude Code deletes old transcripts (after 30 days unless cleanupPeriodDays is raised), so earlier sessions can't be counted.`));
        }
      }
      const keep = retentionDays(dirs);
      const keptFrom = Date.now() - keep.days * 864e5;
      if (keptFrom > range.start + 7 * 864e5) {
        const since = new Date(keptFrom).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
        log(dim(`    Claude Code deletes transcripts after ${keep.days} days${keep.configured ? '' : ' by default'}, so this covers about ${since} onward.`));
        log(dim(`    To keep a full year for next time, add "cleanupPeriodDays": 365 to ~/.claude/settings.json`));
      }
    } else {
      log(`  ${dim('·')} Claude Code: no history found ${dim('(use --claude-dir if it lives somewhere unusual)')}`);
    }

    // ---- claude.ai chats
    let chats = null;
    if (o.useChats) {
      const sources = [];
      for (const p of o.chats) {
        const d = describeExport(expand(p));
        if (!d) {
          log(`  ${clay('!')} ${p} doesn't look like a claude.ai export (no conversations.json inside)`);
          continue;
        }
        sources.push(d);
      }
      if (!o.chats.length) sources.push(...findChatExports());
      if (sources.length) {
        const st = createChatState(range);
        for (const src of sources) {
          try {
            await scanChatExport(st, src);
          } catch (e) {
            log(`  ${clay('!')} Could not read ${src.path}: ${e.message}`);
          }
        }
        for (const ex of st.exports.filter((x) => x.foreign)) log(`  ${dim('·')} Skipped ${path.basename(ex.path)} ${dim("(not a claude.ai export)")}`);
        const used = st.exports.filter((x) => !x.foreign);
        if (st.convs) {
          chats = finalizeChats(st);
          log(`  ${clay('✓')} claude.ai: ${num(st.convs)} conversations from ${used.length === 1 ? path.basename(used[0].path) : `${used.length} exports`}`);
        } else if (used.length) log(`  ${dim('·')} claude.ai: no conversations in ${o.allTime ? 'your export' : year}`);
      } else {
        log(`  ${dim('·')} claude.ai: no export found. ${dim('Settings > Privacy > Export data, then save the zip to Downloads.')}`);
      }
    }

    if (!code && !chats) {
      log('');
      log(`  Nothing to wrap ${o.allTime ? 'yet' : `for ${year}`}. Try ${bold('--all-time')}, or ${bold('--demo')} to see what it looks like.`);
      log('');
      process.exit(1);
    }

    let name = null;
    if (o.useName) name = o.name ? o.name.trim() || null : (chats && chats.name) || claudeCodeFirstName();
    if (name && !o.name) name = firstName(name);

    data = buildWrapped({ code, chats, opts: { year, label: String(year), name, projectOf: makeProjectResolver(), t3: !!(code && t3.found) } });
    // Only Claude Code deletes old history; a claude.ai export goes all the way back.
    if (trimmed && data.firsts && data.firsts.kind !== 'chat') data.trimmed = true;
    if (o.allTime) Object.assign(data, allTimeLabel(data));
    data.cta = cta;
    if (o.noCost) data.hideCost = true;
  }

  const out = o.out ? expand(o.out) : defaultOut(data.label);
  writeHtml(data, out);
  if (o.json) {
    const jf = out.replace(/\.html?$/i, '') + '.json';
    fs.writeFileSync(jf, JSON.stringify(data, null, 1), { mode: 0o600 });
    try {
      fs.chmodSync(jf, 0o600);
    } catch {
      /* not supported on this file system */
    }
  }

  let video = null;
  if (o.video) {
    const vf = out.replace(/\.html?$/i, '') + '.mp4';
    const bar = progressBar('Recording your video', (n) => `${num(n)}`);
    try {
      const r = await renderVideo({ html: out, out: vf, onProgress: (a, b) => bar.update(a, b) });
      bar.done();
      video = vf;
      log(`  ${clay('✓')} Video: ${r.seconds.toFixed(0)} seconds, ${r.slides.length} slides ${dim('(totals only, no project names or prompts)')}`);
    } catch (e) {
      bar.done();
      log(`  ${clay('!')} Couldn't make the video: ${e.message}`);
      process.exitCode = 1;
    }
  }

  log('');
  log(teaser(data));
  log('');
  log(`  Your story: ${bold(out)}`);
  if (video) log(`  Your video: ${bold(video)}`);
  log(dim('  Everything ran on this computer. Nothing was uploaded.'));
  log('');
  if (o.open) openInBrowser(out);
  if (o.open && video) revealFile(video);
}

/** Show the file in Finder / Explorer / the file manager, ready to drag into a post. */
function revealFile(file) {
  const cmd = process.platform === 'darwin' ? ['open', ['-R', file]] : process.platform === 'win32' ? ['explorer', [`/select,${file}`]] : ['xdg-open', [path.dirname(file)]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* the path is printed above */
  }
}

main().catch((e) => {
  log(`\nclaudewrapped: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
