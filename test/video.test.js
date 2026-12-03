import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { VIRTUAL_CLOCK, findChrome, findFfmpeg } from '../src/render/video.js';

function page() {
  const animations = [];
  const ctx = { console, performance: { now: () => 0 }, Date: class extends Date {}, document: { getAnimations: () => animations } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(VIRTUAL_CLOCK, ctx);
  return { ctx, animations, run: (code) => vm.runInContext(code, ctx) };
}

test('the video clock only moves when told, running timers and frames in order', () => {
  const { ctx, run } = page();
  run(`
    globalThis.log = [];
    const at = (name) => () => log.push(name + '@' + performance.now());
    setTimeout(at('t50'), 50);
    setTimeout(at('t10'), 10);
    requestAnimationFrame((t) => log.push('raf@' + t));
    globalThis.iv = setInterval(at('every20'), 20);
    globalThis.t0 = Date.now();
  `);
  assert.deepEqual([...ctx.log], [], 'nothing runs on its own');
  ctx.__clock.advance(45);
  assert.deepEqual([...ctx.log], ['t10@10', 'every20@20', 'every20@40', 'raf@45']);
  ctx.__clock.advance(10);
  assert.deepEqual([...ctx.log].slice(4), ['t50@50']);
  run('clearInterval(iv)');
  ctx.__clock.advance(100);
  assert.equal(ctx.log.length, 5);
  assert.equal(run('Date.now() - t0'), 155);
});

test('the video clock pins CSS animations to virtual time from when they appear', () => {
  const { ctx, animations } = page();
  ctx.__clock.advance(100);
  const anim = { currentTime: null, paused: false, pause() { this.paused = true; } };
  animations.push(anim);
  ctx.__clock.advance(10);
  assert.equal(anim.paused, true);
  assert.equal(anim.currentTime, 0);
  ctx.__clock.advance(250);
  assert.equal(anim.currentTime, 250);
});

test('browser and ffmpeg lookups never throw', () => {
  for (const fn of [findChrome, findFfmpeg]) {
    const p = fn();
    assert.ok(p === null || typeof p === 'string');
  }
});
