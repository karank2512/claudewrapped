// Optional: T3 Code (https://t3.codes) runs Claude Code under the hood and also
// lets agents message each other's threads. Those agent messages reach Claude as
// ordinary prompts, so the transcript alone can't tell them from what you typed.
// T3 records who created each message in its local SQLite database; we read it
// read-only (never write) to label prompts correctly. If it's missing or
// unreadable we fall back to the text markers T3 adds to agent messages.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { t3Key } from '../stats/text.js';

export { t3Key };

function findDb() {
  const home = os.homedir();
  const cands = [process.env.T3_HOME && path.join(process.env.T3_HOME, 'userdata', 'statev2.sqlite'), path.join(home, '.t3', 'userdata', 'statev2.sqlite')];
  return cands.find((p) => p && fs.existsSync(p)) || null;
}

const QUERY = `SELECT json_extract(payload_json,'$.createdBy') AS cb, json_extract(payload_json,'$.text') AS txt
FROM orchestration_v2_projection_messages WHERE role='user'`;

async function queryWithNodeSqlite(db) {
  const orig = process.emitWarning;
  process.emitWarning = (w, ...rest) => (String(w).includes('SQLite') ? undefined : orig.call(process, w, ...rest));
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const conn = new DatabaseSync(db, { readOnly: true });
    try {
      return conn.prepare(QUERY).all();
    } finally {
      conn.close();
    }
  } finally {
    process.emitWarning = orig;
  }
}

function queryWithCli(db) {
  const out = execFileSync('sqlite3', ['-readonly', '-json', db, QUERY], { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  const s = out.toString('utf8').trim();
  return s ? JSON.parse(s) : [];
}

/**
 * Returns { found, user: string[], agent: string[] } where the arrays hold
 * t3Key(text) of user-role messages created by you vs by agents.
 */
export async function loadT3Authorship() {
  const db = findDb();
  if (!db) return { found: false, user: [], agent: [] };
  let rows = null;
  try {
    rows = await queryWithNodeSqlite(db);
  } catch {
    try {
      rows = queryWithCli(db);
    } catch {
      return { found: true, readable: false, user: [], agent: [] };
    }
  }
  const user = [];
  const agent = [];
  for (const r of rows || []) {
    if (!r || typeof r.txt !== 'string') continue;
    if (r.cb === 'user') user.push(t3Key(r.txt));
    else if (r.cb) agent.push(t3Key(r.txt));
  }
  return { found: true, readable: true, user, agent };
}
