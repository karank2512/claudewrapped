import test from 'node:test';
import assert from 'node:assert/strict';
import { commandHeads, snippet, stripMarkdown, t3Key, languageOf, countWords, hostOf, RE_TESTS, RE_GIT_COMMIT } from '../src/stats/text.js';
import { classifyPrompt } from '../src/sources/claude-code-scan.js';

test('commandHeads finds the command in each part of a shell line', () => {
  assert.deepEqual(commandHeads('git status && npm test'), ['git', 'npm']);
  assert.deepEqual(commandHeads('FOO=1 sudo python3 x.py | head -5'), ['python3']);
  assert.deepEqual(commandHeads('(cd app && make)'), ['make']);
  assert.deepEqual(commandHeads('/usr/local/bin/node script.js'), ['node']);
});

test('commandHeads skips loop headers, heredocs and quoted text', () => {
  assert.deepEqual(commandHeads('for f in *.txt; do wc -l "$f"; done'), ['wc']);
  assert.deepEqual(commandHeads('select x in a b; do ls; done'), ['ls']);
  assert.deepEqual(commandHeads('case "$1" in\n  start) npm start ;;\nesac'), ['npm']);
  assert.deepEqual(commandHeads("python3 - <<'EOF'\nimport os\nprint(1)\nEOF"), ['python3']);
  assert.deepEqual(commandHeads('echo "a && rm -rf b"'), []);
  assert.deepEqual(commandHeads(''), []);
});

test('regexes for commits and test runs', () => {
  assert.ok(RE_GIT_COMMIT.test('git -C repo commit -m "x"'));
  assert.ok(RE_TESTS.test('npm run test'));
  assert.ok(RE_TESTS.test('pytest -q'));
  assert.ok(!RE_TESTS.test('npm install'));
});

test('snippet strips markdown and truncates', () => {
  assert.equal(snippet('# Ship it: **now** [docs](https://x.y) `code`'), 'Ship it: now docs code');
  assert.equal(snippet('1. Fix the `login` bug\n- also tests'), 'Fix the login bug also tests');
  assert.equal(snippet('a'.repeat(200), 10), 'a'.repeat(9) + '…');
  assert.equal(stripMarkdown('2 * 3 = 6'), '2 * 3 = 6');
});

test('t3Key collapses whitespace and caps length', () => {
  assert.equal(t3Key('  hello \n\n world  '), 'hello world');
  assert.equal(t3Key('x'.repeat(500)).length, 300);
});

test('languageOf, countWords, hostOf', () => {
  assert.equal(languageOf('/a/b/app.tsx'), 'TypeScript');
  assert.equal(languageOf('Dockerfile'), 'Docker');
  assert.equal(languageOf('README'), null);
  assert.equal(countWords("it's a  test,  ok"), 4);
  assert.equal(hostOf('https://www.example.com/a?b'), 'example.com');
});

test('classifyPrompt tells you apart from agents and system turns', () => {
  assert.equal(classifyPrompt({ isSidechain: true, promptSource: 'typed' }, 'hi'), 'agent');
  assert.equal(classifyPrompt({ entrypoint: 't3-code' }, '[T3 Code: lane] do it'), 'agent');
  assert.equal(classifyPrompt({ entrypoint: 'cli', promptSource: 'typed' }, 'hi'), 'human');
  assert.equal(classifyPrompt({ entrypoint: 'sdk-cli', promptSource: 'sdk' }, 'hi'), 'agent');
  assert.equal(classifyPrompt({ entrypoint: 'claude-desktop', promptSource: 'sdk' }, 'hi'), 'human');
  assert.equal(classifyPrompt({ entrypoint: 'cli', turnOrigin: 'task_notification' }, 'x'), 'system');
  assert.equal(classifyPrompt({ entrypoint: 'cli', turnOrigin: 'peer' }, 'x'), 'agent');
  assert.equal(classifyPrompt({ entrypoint: 'cli', origin: { kind: 'human' } }, 'x'), 'human');
  assert.equal(classifyPrompt({ entrypoint: 'sdk-py' }, 'x'), 'agent');
  assert.equal(classifyPrompt({}, 'x'), 'human');
  const t3 = new Map([['typed by me', 'user'], ['sent by a bot', 'agent']]);
  assert.equal(classifyPrompt({ entrypoint: 't3-code', promptSource: 'sdk' }, 'typed by me', t3), 'human');
  assert.equal(classifyPrompt({ entrypoint: 't3-code', promptSource: 'typed' }, 'sent by a bot', t3), 'agent');
});
