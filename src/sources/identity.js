// Your first name, for "Alex's year". Taken from the claude.ai export
// (users.json) or Claude Code's login profile. Only the first word is kept,
// and it never leaves your machine.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** "ada lovelace" -> "Ada"; rejects things that look like handles or emails. */
export function firstName(s) {
  if (!s || typeof s !== 'string') return null;
  const t = s.trim().split(/\s+/)[0];
  if (!t || t.length > 24 || /[@\d<>/\\]/.test(t)) return null;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Parsed ~/.claude.json files (and $CLAUDE_CONFIG_DIR ones), skipping unreadable ones. */
function claudeJsonFiles() {
  const files = [];
  for (const d of (process.env.CLAUDE_CONFIG_DIR || '').split(',')) if (d.trim()) files.push(path.join(d.trim(), '.claude.json'));
  files.push(path.join(os.homedir(), '.claude.json'));
  const out = [];
  for (const f of files) {
    try {
      if (fs.statSync(f).size > 64 * 1024 * 1024) continue;
      out.push(JSON.parse(fs.readFileSync(f, 'utf8')));
    } catch {
      /* missing or unreadable */
    }
  }
  return out;
}

/** Display name from Claude Code's ~/.claude.json (oauthAccount), if any. */
export function claudeCodeFirstName() {
  for (const j of claudeJsonFiles()) {
    const a = j && j.oauthAccount;
    const n = a && (firstName(a.displayName) || firstName(a.fullName));
    if (n) return n;
  }
  return null;
}

/** When Claude Code was first opened on this computer (epoch ms), if it recorded that. */
export function claudeCodeFirstStart() {
  let first = null;
  for (const j of claudeJsonFiles()) {
    const t = Date.parse(j && j.firstStartTime);
    if (Number.isFinite(t)) first = first === null ? t : Math.min(first, t);
  }
  return first;
}
