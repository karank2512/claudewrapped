// Text helpers shared by the Claude Code and claude.ai collectors.
// Everything here runs locally; nothing is sent anywhere.

const STOP = `a about above after again against all also am an and any are aren't as at be because been before
being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down
during each few for from further get got had hadn't has hasn't have haven't having he he'd he'll he's her here
here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself just
let let's like make me more most mustn't my myself need no nor not now of off on once one only or other ought
our ours ourselves out over own same shan't she she'd she'll she's should shouldn't so some such than that
that's the their theirs them themselves then there there's these they they'd they'll they're they've this those
through to too under until up us use used using very want was wasn't we we'd we'll we're we've were weren't what
what's when when's where where's which while who who's whom why why's will with won't would wouldn't you you'd
you'll you're you've your yours yourself yourselves yes yeah ok okay also it'll that'll there'll can't im ive
dont doesnt didnt cant wont isnt thats youre theyre whats lets i'll gonna wanna via etc e.g i.e vs per
something anything everything nothing thing things way really actually maybe sure still even much many lot
well back go going see look know think new first last next sure right left take give put keep say said tell
made done every within without across around along already always never ever another each else again`;

export const STOPWORDS = new Set(STOP.split(/\s+/).filter(Boolean));

const WORD_RE = /[a-z][a-z'’-]*[a-z]|[a-z]/g;

/** Count whitespace-separated words. */
export function countWords(text) {
  if (!text) return 0;
  let n = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) n++;
    inWord = !ws;
  }
  return n;
}

/**
 * Words worth putting in a "your most-used words" list: lowercase, alphabetic,
 * not a stopword, not a path or URL fragment, 3..24 chars.
 */
export function interestingWords(text, max = 4000) {
  if (!text) return [];
  const t = text.length > max ? text.slice(0, max) : text;
  // Drop URLs, paths, code-ish tokens and XML-ish tags before tokenizing.
  const cleaned = t
    .toLowerCase()
    .replace(/<[^>\n]{1,200}>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[~./\\]?[\w.-]*\/[\w./-]+/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/[_=#@$%^&*{}[\]|<>]+\S*/g, ' ');
  const out = [];
  const m = cleaned.match(WORD_RE);
  if (!m) return out;
  for (let w of m) {
    w = w.replace(/’/g, "'").replace(/^'+|'+$/g, '');
    if (w.length < 3 || w.length > 24) continue;
    if (STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

// Things you say to Claude.
export const YOU_PHRASES = {
  please: /\b(please|pls|plz)\b/gi,
  thanks: /\b(thanks|thank you|thank u|thx|ty)\b/gi,
  sorry: /\b(sorry|my bad)\b/gi,
  wow: /\b(wow|amazing|awesome|incredible|love it|nice)\b/gi,
  no: /^\s*(no|nope|nah|stop|wait|don't|dont)\b/gi,
  why: /\bwhy\b/gi,
  ultrathink: /\b(ultrathink|think (really )?hard(er)?|think deeply)\b/gi,
  swears: /\b(fuck\w*|shit\w*|wtf|damn\w*|crap|bullshit|ffs|omfg)\b/gi,
};

// Things Claude says to you.
export const CLAUDEISMS = {
  absolutelyRight: /you['’]re absolutely right/gi,
  perfect: /\bPerfect[!.]/g,
  excellent: /\bExcellent[!.]/g,
  greatQuestion: /\bgreat question\b/gi,
  greatCatch: /\bgreat (catch|point|idea)\b/gi,
  apologies: /\b(I apologi[sz]e|my apologies|sorry about that)\b/gi,
  letMe: /\bLet me\b/g,
};

export function countMatches(re, text) {
  if (!text) return 0;
  re.lastIndex = 0;
  let n = 0;
  while (re.exec(text)) n++;
  return n;
}

const LANGS = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', pyi: 'Python', ipynb: 'Jupyter',
  rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala',
  swift: 'Swift', m: 'Objective-C', mm: 'Objective-C',
  rb: 'Ruby', php: 'PHP', cs: 'C#', fs: 'F#',
  c: 'C', h: 'C', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  md: 'Markdown', mdx: 'Markdown', rst: 'reStructuredText', txt: 'Plain text', tex: 'LaTeX',
  json: 'JSON', jsonl: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML', csv: 'CSV',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS',
  svelte: 'Svelte', vue: 'Vue', astro: 'Astro',
  sql: 'SQL', prisma: 'Prisma', graphql: 'GraphQL', gql: 'GraphQL', proto: 'Protobuf',
  sh: 'Shell', bash: 'Shell', zsh: 'Shell', fish: 'Shell', ps1: 'PowerShell',
  r: 'R', jl: 'Julia', lua: 'Lua', dart: 'Dart', ex: 'Elixir', exs: 'Elixir', erl: 'Erlang',
  hs: 'Haskell', ml: 'OCaml', clj: 'Clojure', zig: 'Zig', nim: 'Nim', sol: 'Solidity',
  tf: 'Terraform', hcl: 'Terraform', nix: 'Nix', gradle: 'Gradle', svg: 'SVG',
};
const SPECIAL_FILES = { dockerfile: 'Docker', makefile: 'Makefile', gemfile: 'Ruby', rakefile: 'Ruby' };

export function languageOf(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const base = filePath.split(/[\\/]/).pop() || '';
  const lower = base.toLowerCase();
  if (SPECIAL_FILES[lower]) return SPECIAL_FILES[lower];
  const dot = lower.lastIndexOf('.');
  if (dot <= 0) return null;
  return LANGS[lower.slice(dot + 1)] || null;
}

// Prefixes to look past, and shell words that are never "the command".
const SKIP_HEADS = new Set(['sudo', 'time', 'nohup', 'command', 'exec', 'env', 'builtin', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '(', '{', '!', 'timeout', 'caffeinate']);
const LOOP_HEADS = new Set(['for', 'select', 'case']); // `for f in …` holds no command
const NOT_COMMANDS = new Set(['cd', 'echo', 'printf', 'true', 'false', 'fi', 'done', 'esac', 'case', 'in', 'function',
  'return', 'local', 'export', 'set', 'unset', 'source', 'exit', 'wait', 'shift', 'read', 'trap', 'eval', 'select', 'EOF', 'PY', 'JS', 'SQL']);

/**
 * The command that starts each step of a shell script ("git", "npm", "python3"),
 * ignoring env/cd prefixes, pipeline tails (| head), heredoc bodies and inline
 * scripts (python -c "...").
 */
export function commandHeads(cmd) {
  if (!cmd || typeof cmd !== 'string') return [];
  let s = cmd.slice(0, 4000);
  s = s.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, ' '); // heredoc bodies
  s = s.replace(/<<-?\s*['"]?\w+['"]?[^\n]*\n[\s\S]*$/, ' '); // unterminated heredoc: drop the rest
  s = s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "''"); // quoted strings and inline scripts
  s = s.replace(/\$\([^)]*\)|`[^`]*`/g, ' '); // command substitutions
  const heads = [];
  for (const seg of s.split(/&&|\|\||;|\n/)) {
    const toks = seg.split('|')[0].trim().split(/\s+/);
    if (LOOP_HEADS.has(toks[0])) continue;
    let i = 0;
    // `pattern) cmd` inside a case block
    if (toks.length > 1 && /^[^(]*\)$/.test(toks[0])) i++;
    while (i < toks.length && (SKIP_HEADS.has(toks[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i]))) i++;
    let head = toks[i];
    if (!head) continue;
    head = head.replace(/^["'(]+|["')]+$/g, '').split('/').pop();
    if (!head || NOT_COMMANDS.has(head) || !/^[A-Za-z][\w.+-]{0,30}$/.test(head)) continue;
    heads.push(head);
  }
  return heads;
}

export const RE_GIT_COMMIT = /\bgit\s+(?:-C\s+\S+\s+)?commit\b/;
export const RE_PR_CREATE = /\bgh\s+pr\s+create\b/;
export const RE_TESTS = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|pytest|vitest|jest|cargo\s+test|go\s+test|rspec|phpunit|mix\s+test|node\s+--test|make\s+test)\b/;

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Local calendar date key for a timestamp (uses the machine's time zone). */
export function dayKey(ms) {
  const d = new Date(ms);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
}

export function monthKey(ms) {
  const d = new Date(ms);
  const m = d.getMonth() + 1;
  return `${d.getFullYear()}-${m < 10 ? '0' : ''}${m}`;
}

/** Normalized key used to match a prompt with its T3 Code message record. */
export function t3Key(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** One-line, trimmed preview of a prompt or title. */
/** Drop markdown syntax so titles read as plain text. */
export function stripMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}(?:#{1,6}|>|[-*+]|\d{1,3}[.)])[ \t]+/gm, '')
    .replace(/\*\*|__|~~|`/g, '');
}

export function snippet(text, n = 90) {
  if (!text) return '';
  const one = stripMarkdown(text).replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1).trimEnd() + '…' : one;
}
