import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { unionMinutes, peakConcurrency, longestStreak, prettyProject, limitEvents, toolLabel, surfaceLabel } from '../src/stats/build.js';
import { personality } from '../src/stats/personality.js';
import { modelLabel, costOf } from '../src/stats/models.js';
import { renderHtml, embedJson } from '../src/render/html.js';
import { demoWrapped } from '../demo/generate.js';
import { allFinite } from './helpers.js';

const M = 60000;

test('time: union of bursts, with a one-minute floor per burst', () => {
  assert.equal(unionMinutes([]), 0);
  assert.equal(unionMinutes([[0, 10 * M], [5 * M, 20 * M]]), 20);
  assert.equal(unionMinutes([[0, 0]]), 1, 'a single instant still counts as a minute');
  assert.equal(unionMinutes([[0, 10 * M], [30 * M, 40 * M]]), 20);
});

test('peak concurrency uses real spans, not padded ones', () => {
  assert.deepEqual(peakConcurrency([[0, 10], [5, 15], [6, 7]]).peak, 3);
  assert.equal(peakConcurrency([[0, 10], [10, 20]]).peak, 1, 'touching spans do not overlap');
  // three instant subagents a few seconds apart were never running together
  assert.equal(peakConcurrency([[0, 0], [3000, 3000], [6000, 6000]]).peak, 0);
});

test('longest streak across month and year boundaries', () => {
  assert.deepEqual(longestStreak(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-03']), { days: 3, start: '2026-01-30', end: '2026-02-01' });
  assert.equal(longestStreak([]).days, 0);
});

test('project names, tool labels, surfaces, models', () => {
  assert.equal(prettyProject('2026-11-18-fix-login-f95ed883'), 'fix-login');
  assert.equal(prettyProject('my-cafe-facade'), 'my-cafe-facade');
  assert.equal(prettyProject('2026-01-02'), '2026-01-02');
  assert.deepEqual(toolLabel('mcp__github__create_pr'), { label: 'create_pr', server: 'github' });
  assert.deepEqual(toolLabel('Bash'), { label: 'Bash', server: null });
  assert.equal(surfaceLabel('t3-code'), 'T3 Code');
  assert.equal(surfaceLabel('some-new-app'), 'Some New App');
  assert.equal(modelLabel('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelLabel('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
  assert.equal(typeof costOf('claude-opus-5-5', { inTok: 1e6, out: 0, cr: 0, cw5: 0, cw1h: 0 }), 'number');
});

test('usage-limit errors cluster into 5-hour windows', () => {
  const h = 3600000;
  assert.equal(limitEvents([]), 0);
  assert.equal(limitEvents([0, 1000, 2000, 4 * h]), 1);
  assert.equal(limitEvents([0, 5 * h, 5 * h + 10]), 2);
});

test('personality always returns an archetype with traits', () => {
  const p = personality({});
  assert.ok(p.name && p.tagline && p.colors.length === 2);
  assert.equal(p.traits.length, 4);
  assert.equal(personality({ nightShare: 0.6 }).key, 'nightOwl');
  assert.equal(personality({ agentToYou: 20, peakParallel: 12, delegatedShare: 0.8 }).key, 'orchestrator');
});

test('demo data builds a complete story with no NaN', () => {
  const w = demoWrapped({ year: 2026 });
  assert.equal(w.demo, true);
  assert.equal(w.name, 'Alex');
  assert.equal(allFinite(w), null);
  assert.ok(w.totals.youMessages > 1000);
  assert.ok(w.totals.agentPrompts > 0);
  assert.ok(w.chats && w.chats.conversations > 0);
  assert.ok(w.parallel.peak >= 10);
  assert.ok(w.modelEras.length >= 3);
  assert.ok(!w.languages.some((l) => l.name === 'Plain text'));
  const shares = w.surfaces.reduce((a, s) => a + s.share, 0);
  assert.ok(Math.abs(shares - 1) < 1e-9);
});

test('rendered page is self-contained, locked down and valid JS', () => {
  const data = demoWrapped({ year: 2026 });
  data.cta = 'npx my-claude-wrapped@1.0.1';
  const html = renderHtml(data);
  assert.match(html, /Content-Security-Policy" content="default-src 'none';[^"]*connect-src 'none'/);
  assert.doesNotMatch(html, /https?:\/\//, 'no network URLs anywhere');
  assert.equal((html.match(/<\/script/gi) || []).length, 2, 'only the two real closing tags');
  const scripts = [...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  assert.deepEqual(JSON.parse(scripts[0][1]).totals, data.totals);
  assert.doesNotThrow(() => new vm.Script(scripts[1][1]), 'viewer script compiles');
  assert.ok(!html.includes('{{') && !html.includes('/*{{'), 'all template slots filled');
});

test('embedJson cannot break out of its script tag', () => {
  const s = embedJson({ t: '</script><script>alert(1)</script>  &' });
  assert.ok(!s.includes('<') && !s.includes('>') && !s.includes('&'));
  assert.ok(!s.includes(' ') && !s.includes(' '));
  assert.equal(JSON.parse(s).t, '</script><script>alert(1)</script>  &');
});
