import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeZip, readStream } from './helpers.js';
import { listZip, openEntry } from '../src/sources/zip.js';
import { JsonArraySplitter } from '../src/sources/json-stream.js';
import { describeExport, createChatState, scanChatExport, finalizeChats, topicOf } from '../src/sources/claude-ai.js';
import { firstName } from '../src/sources/identity.js';

const YEAR = 2026;
const range = { start: new Date(YEAR, 0, 1).getTime(), end: new Date(YEAR + 1, 0, 1).getTime() };
const iso = (m, d, h = 12, min = 0) => new Date(YEAR, m, d, h, min).toISOString();

test('zip reader lists and inflates stored and deflated entries', async () => {
  const dir = tmpDir();
  const big = 'x'.repeat(100000) + 'end';
  const file = path.join(dir, 'a.zip');
  fs.writeFileSync(file, makeZip([
    { name: 'plain.txt', data: 'hello' },
    { name: 'data/big.txt', data: big, deflate: true },
    { name: 'empty.txt', data: '' },
  ]));
  const entries = listZip(file);
  assert.deepEqual(entries.map((e) => [e.name, e.size]), [['plain.txt', 5], ['data/big.txt', big.length], ['empty.txt', 0]]);
  assert.equal((await readStream(openEntry(file, entries[0]))).toString(), 'hello');
  assert.equal((await readStream(openEntry(file, entries[1]))).toString(), big);
  assert.equal((await readStream(openEntry(file, entries[2]))).length, 0);
  fs.writeFileSync(path.join(dir, 'bad.zip'), 'not a zip at all');
  assert.throws(() => listZip(path.join(dir, 'bad.zip')));
});

test('JSON array splitter handles any chunking, strings and a BOM', () => {
  const items = [
    { a: 1, s: 'brackets ] [ } { and "quotes" and \\ backslash' },
    [1, [2, [3]]],
    'plain string with , comma',
    42,
    null,
    { emoji: 'naïve 🎉 文字', nested: { deep: [{ x: true }] } },
  ];
  const text = '﻿ [ ' + items.map((x) => JSON.stringify(x)).join(' ,\n') + ' ] ';
  const bytes = Buffer.from(text, 'utf8');
  for (const size of [1, 2, 3, 7, 64, bytes.length]) {
    const got = [];
    const sp = new JsonArraySplitter((v) => got.push(v));
    for (let i = 0; i < bytes.length; i += size) sp.push(bytes.subarray(i, i + size));
    assert.deepEqual(got, items, `chunk size ${size}`);
    assert.equal(sp.errors, 0);
  }
});

const conv = (uuid, name, msgs) => ({
  uuid,
  name,
  created_at: msgs[0][0],
  chat_messages: msgs.map(([t, sender, text], i) => ({
    uuid: `${uuid}-${i}`,
    created_at: t,
    sender,
    text,
    content: [{ type: 'text', text }],
    attachments: [],
    files: [],
  })),
});

function exportZip(dir, conversations, extra = []) {
  const file = path.join(dir, `data-${conversations.length}-${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(file, makeZip([{ name: 'conversations.json', data: JSON.stringify(conversations), deflate: true }, ...extra]));
  return file;
}

test('claude.ai export: counts in-range conversations once and reads the first name', async () => {
  const dir = tmpDir();
  const a = conv('c1', 'Debug my Python script', [[iso(1, 3, 9), 'human', 'Why does this fail? please help'], [iso(1, 3, 9, 1), 'assistant', "You're absolutely right, let me look."], [iso(1, 4, 10), 'human', 'thanks!']]);
  const b = conv('c2', 'Trip to Lisbon', [[iso(5, 1), 'human', 'plan a trip'], [iso(5, 1, 12, 2), 'assistant', 'Sure.']]);
  const old = conv('c3', 'Old chat', [[new Date(YEAR - 1, 4, 1).toISOString(), 'human', 'hi'], [new Date(YEAR - 1, 4, 1, 0, 1).toISOString(), 'assistant', 'hello']]);
  const file = exportZip(dir, [a, b, old, a], [
    { name: 'users.json', data: JSON.stringify([{ full_name: 'ada lovelace', email_address: 'ada@example.com' }]) },
    { name: 'projects.json', data: JSON.stringify([{ name: 'Thesis', created_at: iso(2, 1) }]) },
  ]);
  const src = describeExport(file);
  assert.equal(src.kind, 'zip');
  const st = createChatState(range);
  await scanChatExport(st, src);
  const c = finalizeChats(st);
  assert.equal(c.convs, 2);
  assert.equal(c.humanMsgs, 3);
  assert.equal(c.assistantMsgs, 2);
  assert.equal(c.name, 'Ada');
  assert.equal(c.projects, 1);
  assert.equal(c.phrases.please, 1);
  assert.equal(c.claudeisms.absolutelyRight, 1);
  assert.equal(c.topConvs[0].title, 'Debug my Python script');
  assert.equal(c.topConvs[0].activeDays, 2);
  assert.equal(c.first.title, 'Debug my Python script');
  assert.equal(topicOf('Debug my Python script'), 'Code & debugging');
});

test('an export from another app (no chat_messages) is flagged, not counted', async () => {
  const dir = tmpDir();
  const file = exportZip(dir, [{ id: 'x', title: 'Other app', create_time: 1767225600, mapping: { a: { message: { author: { role: 'user' } } } } }]);
  const st = createChatState(range);
  const n = await scanChatExport(st, describeExport(file));
  assert.equal(n, 0);
  assert.equal(st.convs, 0);
  assert.equal(st.exports[0].foreign, true);
});

test('describeExport accepts folders and loose conversations.json, rejects others', () => {
  const dir = tmpDir();
  const inner = path.join(dir, 'export', 'data-2026');
  fs.mkdirSync(inner, { recursive: true });
  fs.writeFileSync(path.join(inner, 'conversations.json'), '[]');
  assert.equal(describeExport(path.join(dir, 'export')).kind, 'dir');
  assert.equal(describeExport(path.join(inner, 'conversations.json')).kind, 'json');
  fs.writeFileSync(path.join(dir, 'other.zip'), makeZip([{ name: 'readme.txt', data: 'hi' }]));
  assert.equal(describeExport(path.join(dir, 'other.zip')), null);
  assert.equal(describeExport(path.join(dir, 'missing.zip')), null);
});

test('firstName keeps only a plausible first name', () => {
  assert.equal(firstName('ada lovelace'), 'Ada');
  assert.equal(firstName('  Grace  Hopper '), 'Grace');
  assert.equal(firstName('someone@example.com'), null);
  assert.equal(firstName('user1234'), null);
  assert.equal(firstName(''), null);
  assert.equal(firstName(null), null);
});
