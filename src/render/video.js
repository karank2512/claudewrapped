// Records the story's highlight reel as an MP4 you can post.
//
// No screen recording: headless Chrome runs the story on a virtual clock. Each
// frame, timers, requestAnimationFrame and every CSS animation move forward by
// exactly 1/fps of a second, Chrome takes a screenshot, and ffmpeg turns the
// screenshots into H.264. Frames are never dropped and every run comes out the
// same. Needs Google Chrome (or Chromium, Edge, Brave) and ffmpeg; nothing is
// downloaded and nothing leaves the computer.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function which(cmd) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, cmd + ext);
      try {
        if (fs.statSync(p).isFile()) {
          fs.accessSync(p, fs.constants.X_OK);
          return p;
        }
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** A Chromium-based browser to render with, or null. $CHROME_PATH wins. */
export function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cands = [];
  if (process.platform === 'darwin') {
    for (const root of ['/Applications', path.join(os.homedir(), 'Applications')]) {
      cands.push(
        path.join(root, 'Google Chrome.app/Contents/MacOS/Google Chrome'),
        path.join(root, 'Chromium.app/Contents/MacOS/Chromium'),
        path.join(root, 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge'),
        path.join(root, 'Brave Browser.app/Contents/MacOS/Brave Browser'),
      );
    }
  } else if (process.platform === 'win32') {
    for (const root of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)) {
      cands.push(
        path.join(root, 'Google/Chrome/Application/chrome.exe'),
        path.join(root, 'Microsoft/Edge/Application/msedge.exe'),
        path.join(root, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
      );
    }
  }
  for (const c of cands) if (fs.existsSync(c)) return c;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser']) {
    const p = which(name);
    if (p) return p;
  }
  return null;
}

/** ffmpeg on the PATH, or $FFMPEG_PATH. */
export function findFfmpeg() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  return which('ffmpeg');
}

// Runs in the page before its own scripts. Replaces the clock with one that
// only moves when the renderer says so, and pins every CSS animation to it.
export const VIRTUAL_CLOCK = `(() => {
  let now = 0;
  let seq = 0;
  const epoch = Date.now();
  const timers = new Map();
  const frames = new Map();
  const started = new WeakMap();
  window.setTimeout = (fn, ms, ...args) => {
    const id = ++seq;
    timers.set(id, { id, at: now + Math.max(0, Number(ms) || 0), fn, args });
    return id;
  };
  window.setInterval = (fn, ms, ...args) => {
    const id = ++seq;
    const every = Math.max(1, Number(ms) || 0);
    timers.set(id, { id, at: now + every, every, fn, args });
    return id;
  };
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (fn) => { const id = ++seq; frames.set(id, fn); return id; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  performance.now = () => now;
  Date.now = () => epoch + now;
  const run = (fn, args) => {
    try { if (typeof fn === 'function') fn(...args); } catch (e) { console.error(e); }
  };
  // getAnimations() also flushes styles, so transitions started by the code
  // that just ran are picked up here, at the time they started.
  const sync = () => {
    for (const a of document.getAnimations()) {
      let t0 = started.get(a);
      if (t0 === undefined) { t0 = now; started.set(a, t0); a.pause(); }
      a.currentTime = now - t0;
    }
  };
  window.__clock = {
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due = null;
        for (const t of timers.values()) if (t.at <= end && (!due || t.at < due.at || (t.at === due.at && t.id < due.id))) due = t;
        if (!due) break;
        now = Math.max(now, due.at);
        if (due.every) due.at += due.every; else timers.delete(due.id);
        run(due.fn, due.args);
        sync();
      }
      now = end;
      const cbs = [...frames.values()];
      frames.clear();
      for (const fn of cbs) run(fn, [now]);
      sync();
      return now;
    },
  };
})();`;

/** Minimal Chrome DevTools Protocol client over --remote-debugging-pipe (fd 3 in, fd 4 out). */
class Cdp {
  constructor(proc) {
    this.out = proc.stdio[3];
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.chunks = [];
    proc.stdio[4].on('data', (chunk) => this.read(chunk));
    proc.on('exit', () => {
      for (const p of this.pending.values()) p.reject(new Error('Chrome closed unexpectedly'));
      this.pending.clear();
    });
  }

  read(chunk) {
    let start = 0;
    for (let i = chunk.indexOf(0); i !== -1; i = chunk.indexOf(0, start)) {
      this.chunks.push(chunk.subarray(start, i));
      const msg = JSON.parse(Buffer.concat(this.chunks).toString('utf8'));
      this.chunks = [];
      start = i + 1;
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else {
        for (const fn of this.handlers.get(msg.method) || []) fn(msg.params, msg.sessionId);
      }
    }
    if (start < chunk.length) this.chunks.push(chunk.subarray(start));
  }

  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    const msg = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.out.write(JSON.stringify(msg) + '\0');
    });
  }

  waitFor(method, test = () => true) {
    return new Promise((resolve) => {
      const list = this.handlers.get(method) || new Set();
      this.handlers.set(method, list);
      const fn = (params, sid) => {
        if (!test(params, sid)) return;
        list.delete(fn);
        resolve(params);
      };
      list.add(fn);
    });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Render `html` (a story file) to `out` (.mp4). hash picks what plays: the
 * highlight reel by default. Resolves to { frames, seconds }.
 */
export async function renderVideo({ html, out, hash = 'reel', fps = 30, width = 1080, height = 1920, onProgress, chrome = findChrome(), ffmpeg = findFfmpeg() }) {
  if (!chrome) throw new Error('Making a video needs Google Chrome (or Chromium, Edge or Brave). Set CHROME_PATH if it lives somewhere unusual.');
  if (!ffmpeg) throw new Error('Making a video needs ffmpeg. Install it (macOS: brew install ffmpeg) or set FFMPEG_PATH.');
  const scale = 2;
  const vw = Math.round(width / scale);
  const vh = Math.round(height / scale);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'claudewrapped-chrome-'));
  const browser = spawn(chrome, [
    '--headless=new',
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    `--user-data-dir=${profile}`,
    `--window-size=${vw},${vh}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let chromeErr = '';
  browser.stderr.on('data', (d) => {
    chromeErr = (chromeErr + d).slice(-2000);
  });
  const browserGone = new Promise((resolve) => browser.once('exit', resolve));
  browser.once('error', () => {});

  let encoder = null;
  let cdp = null;
  try {
    cdp = new Cdp(browser);
    const { targetInfos } = await cdp.send('Target.getTargets');
    const page = targetInfos.find((t) => t.type === 'page');
    const targetId = page ? page.targetId : (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => cdp.send(method, params, sessionId);
    await call('Page.enable');
    await call('Page.setBypassCSP', { enabled: true });
    await call('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: scale, mobile: false });
    await call('Page.addScriptToEvaluateOnNewDocument', { source: VIRTUAL_CLOCK });
    const loaded = cdp.waitFor('Page.loadEventFired', (_, sid) => sid === sessionId);
    await call('Page.navigate', { url: `${pathToFileURL(path.resolve(html)).href}#${hash}` });
    await loaded;

    // The story starts once its fonts are ready; that doesn't depend on the clock.
    const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    let story = null;
    for (let i = 0; i < 400 && !story; i++) {
      story = await evaluate('window.__clock.advance(0), window.__wrapped || null');
      if (!story) await sleep(25);
    }
    if (!story || !story.ms) throw new Error("The story didn't start in headless Chrome.");

    const frames = Math.ceil(((story.ms + 300) / 1000) * fps);
    const tmpOut = `${out}.part.mp4`;
    encoder = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(fps), '-i', '-',
      // A silent audio track: some sites handle videos without one badly.
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-map', '0:v', '-map', '1:a', '-shortest',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-tune', 'animation',
      '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      tmpOut,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = '';
    encoder.stderr.on('data', (d) => {
      ffErr = (ffErr + d).slice(-2000);
    });
    const encoded = new Promise((resolve, reject) => {
      encoder.once('error', reject);
      encoder.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${ffErr.trim() || `exit ${code}`}`))));
    });
    encoder.stdin.on('error', () => {}); // reported through `encoded`

    const step = 1000 / fps;
    for (let i = 0; i < frames; i++) {
      if (i > 0) await evaluate(`window.__clock.advance(${step})`);
      const { data } = await call('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      if (!encoder.stdin.write(Buffer.from(data, 'base64'))) {
        await new Promise((resolve) => encoder.stdin.once('drain', resolve));
      }
      if (onProgress) onProgress(i + 1, frames);
    }
    encoder.stdin.end();
    await encoded;
    fs.renameSync(tmpOut, out);
    try {
      fs.chmodSync(out, 0o600);
    } catch {
      /* not supported on this file system */
    }
    return { frames, seconds: frames / fps, slides: story.slides };
  } catch (e) {
    if (encoder && encoder.exitCode === null) encoder.kill('SIGKILL');
    try {
      fs.rmSync(`${out}.part.mp4`, { force: true });
    } catch {
      /* nothing to clean up */
    }
    if (chromeErr && /Chrome closed/.test(e.message)) e.message += `\n${chromeErr.trim()}`;
    throw e;
  } finally {
    // Let Chrome shut down cleanly (its helper processes write to the profile
    // while closing), then tidy up. Cleanup problems never fail the render.
    if (browser.exitCode === null && browser.signalCode === null) {
      if (cdp) await Promise.race([cdp.send('Browser.close').catch(() => {}), sleep(1500)]);
      const closed = await Promise.race([browserGone.then(() => true), sleep(5000).then(() => false)]);
      if (!closed) {
        browser.kill('SIGKILL');
        await Promise.race([browserGone, sleep(2000)]);
      }
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* a leftover temp folder is harmless */
    }
  }
}
