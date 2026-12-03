import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, writeJsonl } from './helpers.js';
import { scanClaudeCode, findClaudeDirs, binPack, discoverTranscripts, projectsDirOf } from '../src/sources/claude-code.js';
import { buildWrapped, limitEvents } from '../src/stats/build.js';

const YEAR = 2026;
const range = { start: new Date(YEAR, 0, 1).getTime(), end: new Date(YEAR + 1, 0, 1).getTime() };
const at = (min) => new Date(Date.UTC(YEAR, 2, 10, 10, 0, 0) + min * 60000).toISOString();
const base = { sessionId: 'sess-1', cwd: '/tmp/demo-app', entrypoint: 'cli', version: '2.1.0', gitBranch: 'main' };
const usage = (out) => ({ input_tokens: 10, output_tokens: out, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 });

function fixture() {
  const dir = tmpDir();
  const proj = path.join(dir, 'projects', '-tmp-demo-app');
  const typed = { ...base, type: 'user', uuid: 'u1', timestamp: at(0), promptSource: 'typed', permissionMode: 'default', message: { role: 'user', content: 'Please fix the login bug? Thanks!' } };
  writeJsonl(path.join(proj, 'sess-1.jsonl'), [
    typed,
    // one API message split over two lines that repeat the same usage
    { ...base, type: 'assistant', uuid: 'a1', timestamp: at(0.1), message: { id: 'msg_1', model: 'claude-opus-5-5', role: 'assistant', usage: usage(20), content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: "You're absolutely right! Let me check." }] } },
    { ...base, type: 'assistant', uuid: 'a2', timestamp: at(0.2), message: { id: 'msg_1', model: 'claude-opus-5-5', role: 'assistant', usage: usage(20), content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git commit -m "fix" && npm test' } }] } },
    { ...base, type: 'user', uuid: 'u2', timestamp: at(0.3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { ...base, type: 'assistant', uuid: 'a3', timestamp: at(1), message: { id: 'msg_2', model: 'claude-opus-5-5', role: 'assistant', usage: usage(7), content: [
      { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/tmp/demo-app/src/app.ts', old_string: 'a', new_string: 'x\ny\nz' } },
      { type: 'tool_use', id: 't3', name: 'WebFetch', input: { url: 'https://docs.example.com/page' } },
    ] } },
    { ...base, type: 'user', uuid: 'u3', timestamp: at(2), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    { ...base, type: 'user', uuid: 'u4', timestamp: at(3), isMeta: true, message: { role: 'user', content: '<local-command-caveat>Caveat</local-command-caveat>' } },
    { ...base, type: 'user', uuid: 'u5', timestamp: at(4), message: { role: 'user', content: '<command-name>/clear</command-name>' } },
    { ...base, type: 'assistant', uuid: 'a4', timestamp: at(5), isApiErrorMessage: true, error: 'rate_limit', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: "You've hit your limit" }] } },
    { ...base, type: 'assistant', uuid: 'a5', timestamp: at(65), isApiErrorMessage: true, error: 'rate_limit', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: "You've hit your limit" }] } },
    '{"type":"api-request","request":{"huge":true}}',
    'this line is not json',
    { type: 'custom-title', sessionId: 'sess-1', customTitle: 'Fix login' },
    { ...base, type: 'user', uuid: 'old', timestamp: new Date(Date.UTC(YEAR - 1, 5, 1)).toISOString(), promptSource: 'typed', message: { role: 'user', content: 'last year' } },
  ]);
  // A subagent run belonging to sess-1
  writeJsonl(path.join(proj, 'sess-1', 'subagents', 'agent-x.jsonl'), [
    { ...base, type: 'user', uuid: 's1', isSidechain: true, agentId: 'x', timestamp: at(1), message: { role: 'user', content: 'Search the docs' } },
    { ...base, type: 'assistant', uuid: 's2', isSidechain: true, agentId: 'x', timestamp: at(1.5), message: { id: 'msg_3', model: 'claude-haiku-5-5', role: 'assistant', usage: usage(3), content: [{ type: 'text', text: 'Found it.' }] } },
  ]);
  // A resumed session that copies an earlier record, plus one new prompt from the desktop app
  writeJsonl(path.join(proj, 'sess-2.jsonl'), [
    typed,
    { ...base, sessionId: 'sess-2', entrypoint: 'claude-desktop', type: 'user', uuid: 'u10', timestamp: at(120), promptSource: 'typed', message: { role: 'user', content: 'ship it' } },
  ]);
  // A second project that only holds a skipped attachment row, so that with two
  // workers each project fits in one worker (see binPack).
  writeJsonl(path.join(dir, 'projects', '-tmp-other', 'sess-9.jsonl'), [{ type: 'attachment', attachment: { pad: 'x'.repeat(20000) } }]);
  return dir;
}

for (const threads of [1, 2]) {
  test(`scanner counts a synthetic history correctly (threads=${threads})`, async () => {
    const dir = fixture();
    assert.equal(findClaudeDirs([dir])[0], fs.realpathSync(dir));
    const code = await scanClaudeCode({ dirs: [dir], range, threads });
    const n = code.n;
    assert.equal(n.humanPrompts, 2, 'typed prompts, counted once despite the resumed copy');
    assert.equal(n.delegatedPrompts, 1, 'the subagent prompt');
    assert.equal(n.interrupts, 1);
    assert.equal(code.slash['/clear'], 1);
    assert.equal(n.toolCalls, 3);
    assert.deepEqual(code.tools, { Bash: 1, Edit: 1, WebFetch: 1 });
    assert.equal(n.gitCommits, 1);
    assert.equal(n.testRuns, 1);
    assert.deepEqual(code.bash, { git: 1, npm: 1 });
    assert.equal(n.linesWritten, 3);
    assert.equal(code.filesTouched, 1);
    assert.deepEqual(code.langs, { TypeScript: 1 });
    assert.deepEqual(code.domains, { 'docs.example.com': 1 });
    assert.equal(n.thinking, 1);
    assert.equal(code.claudeisms.absolutelyRight, 1);
    assert.equal(code.claudeisms.letMe, 1);
    assert.equal(code.phrases.please, 1);
    assert.equal(code.phrases.thanks, 1);
    assert.equal(n.questions, 1);
    assert.equal(n.rateLimits, 2);
    assert.equal(limitEvents(code.limitTs), 1, 'two errors inside one 5-hour window are one limit');
    assert.equal(code.badLines, 1);
    // usage is counted once per API message, not once per line
    assert.equal(code.models['claude-opus-5-5'].msgs, 2);
    assert.equal(code.models['claude-opus-5-5'].out, 27);
    assert.equal(code.models['claude-haiku-5-5'].msgs, 1);

    const main = code.sessions.filter((s) => !s.sub);
    const subs = code.sessions.filter((s) => s.sub);
    assert.equal(main.length, 2);
    assert.equal(subs.length, 1);
    const s1 = main.find((s) => s.id === 'sess-1');
    assert.equal(s1.title, 'Fix login');
    assert.equal(s1.entry, 'cli');
    assert.equal(s1.branch, 'main');
    assert.equal(main.find((s) => s.id === 'sess-2').entry, 'claude-desktop');

    const w = buildWrapped({ code, chats: null, opts: { year: YEAR } });
    assert.equal(w.totals.youMessages, 2);
    assert.equal(w.totals.agentPrompts, 1);
    assert.equal(w.totals.rateLimits, 1);
    assert.equal(w.totals.subagentRuns, 1);
    assert.equal(w.projects[0].name, 'demo-app');
    assert.deepEqual(w.surfaces.map((s) => s.label).sort(), ['Claude Desktop', 'Terminal']);
    assert.equal(w.models[0].label, 'Opus 5.5');
  });
}

test('scanner skips files last touched before the range', async () => {
  const dir = fixture();
  const future = { start: Date.now() + 864e5, end: Date.now() + 2 * 864e5 };
  const code = await scanClaudeCode({ dirs: [dir], range: future, threads: 1 });
  assert.equal(code.sessions.length, 0);
  assert.equal(code.discovered.files, 0);
});

test('binPack keeps projects whole unless one is far bigger than a fair share', () => {
  const g = (project, session, size) => ({ project, session, size, files: [] });
  const groups = [g('a', 'a1', 10), g('a', 'a2', 10), g('b', 'b1', 15), g('c', 'c1', 5)];
  const bins = binPack(groups, 2);
  const where = (sid) => bins.findIndex((b) => b.groups.some((x) => x.session === sid));
  assert.equal(where('a1'), where('a2'), 'sessions of one project share a worker');
  assert.equal(bins.reduce((n, b) => n + b.groups.length, 0), 4);
  const huge = [g('big', 'x1', 50), g('big', 'x2', 50), g('big', 'x3', 50), g('small', 's1', 5)];
  assert.equal(binPack(huge, 3).length, 3, 'a giant project is split by session');
});

test('a session backed up to a second folder is read once, from the bigger copy', async () => {
  const live = fixture();
  const backup = tmpDir();
  const src = path.join(live, 'projects', '-tmp-demo-app', 'sess-1.jsonl');
  const dst = path.join(backup, 'projects', '-tmp-demo-app', 'sess-1.jsonl');
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const lines = fs.readFileSync(src, 'utf8').split('\n');
  fs.writeFileSync(dst, lines.slice(0, 3).join('\n') + '\n'); // an older, shorter snapshot
  const d = discoverTranscripts([backup, live]);
  assert.equal(d.duplicates, 1);
  const g = d.groups.find((x) => x.session === 'sess-1');
  assert.ok(g.files.some((f) => f.path === src), 'the live, bigger copy wins');
  const both = await scanClaudeCode({ dirs: [backup, live], range, threads: 2 });
  const alone = await scanClaudeCode({ dirs: [live], range, threads: 1 });
  assert.equal(both.n.humanPrompts, alone.n.humanPrompts);
  assert.equal(both.sessions.length, alone.sessions.length);
});

test('a bare projects folder works, and is not scanned twice', () => {
  const dir = fixture();
  const bare = path.join(dir, 'projects');
  assert.equal(projectsDirOf(bare), bare);
  assert.equal(projectsDirOf(dir), bare);
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  try {
    const warnings = [];
    const dirs = findClaudeDirs([bare, path.join(dir, 'nope')], (m) => warnings.push(m));
    assert.equal(dirs.filter((d) => d.startsWith(fs.realpathSync(dir))).length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Can't find/);
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
});

test('folders that cannot be read are reported, not silently dropped', { skip: process.getuid && process.getuid() === 0 ? 'root can read everything' : false }, () => {
  const dir = fixture();
  const locked = path.join(dir, 'projects', '-tmp-locked');
  writeJsonl(path.join(locked, 'sess-9.jsonl'), [{ type: 'user', uuid: 'z', timestamp: at(0), message: { role: 'user', content: 'hi' } }]);
  fs.chmodSync(locked, 0o000);
  try {
    const d = discoverTranscripts([dir]);
    assert.deepEqual(d.unreadable, [locked]);
    assert.ok(!d.groups.some((g) => g.project === '-tmp-locked'));
  } finally {
    fs.chmodSync(locked, 0o755);
  }
});
