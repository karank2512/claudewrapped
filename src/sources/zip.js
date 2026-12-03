// Minimal read-only ZIP reader (stored + deflate, ZIP64 aware). Enough to pull
// conversations.json out of a claude.ai data export without dependencies.

import fs from 'node:fs';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64_LOC = 0x07064b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = fs.readSync(fd, b, off, len - off, pos + off);
    if (n <= 0) break;
    off += n;
  }
  return off === len ? b : b.subarray(0, off);
}

function u64(buf, off) {
  return Number(buf.readBigUInt64LE(off));
}

/** List entries: [{ name, method, compSize, size, localOffset }]. Throws if not a zip. */
export function listZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65535 + 22);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === SIG_EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('not a zip file');
    let total = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOff = tail.readUInt32LE(eocd + 16);
    if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
      const loc = eocd - 20;
      if (loc >= 0 && tail.readUInt32LE(loc) === SIG_EOCD64_LOC) {
        const rec = readAt(fd, u64(tail, loc + 8), 56);
        if (rec.readUInt32LE(0) === SIG_EOCD64) {
          total = u64(rec, 32);
          cdSize = u64(rec, 40);
          cdOff = u64(rec, 48);
        }
      }
    }
    const cd = readAt(fd, cdOff, cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < total && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== SIG_CEN) break;
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      let compSize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
      // ZIP64 extra field carries the real sizes/offset when the 32-bit ones are maxed.
      let x = p + 46 + nameLen;
      const xEnd = x + extraLen;
      while (x + 4 <= xEnd) {
        const id = cd.readUInt16LE(x);
        const len = cd.readUInt16LE(x + 2);
        if (id === 0x0001) {
          let q = x + 4;
          if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
          if (compSize === 0xffffffff) { compSize = u64(cd, q); q += 8; }
          if (localOffset === 0xffffffff) { localOffset = u64(cd, q); q += 8; }
        }
        x += 4 + len;
      }
      entries.push({ name, method, compSize, size: usize, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

/** Readable stream of an entry's uncompressed bytes. */
export function openEntry(file, entry) {
  const fd = fs.openSync(file, 'r');
  let hdr;
  try {
    hdr = readAt(fd, entry.localOffset, 30);
  } finally {
    fs.closeSync(fd);
  }
  if (hdr.readUInt32LE(0) !== SIG_LOC) throw new Error(`bad local header for ${entry.name}`);
  const start = entry.localOffset + 30 + hdr.readUInt16LE(26) + hdr.readUInt16LE(28);
  if (entry.compSize === 0) return Readable.from([]);
  const raw = fs.createReadStream(file, { start, end: start + entry.compSize - 1, highWaterMark: 1 << 20 });
  if (entry.method === 0) return raw;
  if (entry.method === 8) return raw.pipe(zlib.createInflateRaw());
  raw.destroy();
  throw new Error(`unsupported zip compression method ${entry.method} for ${entry.name}`);
}
