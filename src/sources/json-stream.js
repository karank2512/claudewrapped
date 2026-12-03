// Incrementally splits a top-level JSON array into its elements, so a huge
// conversations.json never has to be held as one string. Feed Buffers with
// push(); each complete element is passed to onElement(parsedValue).
// Works on UTF-8 bytes: every structural character is ASCII, so multi-byte
// sequences can never be mistaken for one.

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const COMMA = 0x2c;

function isWs(c) {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

export class JsonArraySplitter {
  constructor(onElement) {
    this.onElement = onElement;
    this.state = 'start'; // start | between | value | done
    this.depth = 0; // nesting depth inside the current element
    this.inString = false;
    this.escape = false;
    this.parts = [];
    this.count = 0;
    this.errors = 0;
  }

  emit(buf) {
    let v;
    try {
      v = JSON.parse(buf.toString('utf8'));
    } catch {
      this.errors++;
      return;
    }
    this.count++;
    this.onElement(v);
  }

  push(chunk) {
    let start = -1; // where the current element starts in this chunk
    if (this.state === 'value') start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (this.state === 'start') {
        if (c === LBRACKET) this.state = 'between';
        else if (!isWs(c) && c !== 0xef && c !== 0xbb && c !== 0xbf) throw new Error('expected a JSON array');
        continue;
      }
      if (this.state === 'between') {
        if (isWs(c) || c === COMMA) continue;
        if (c === RBRACKET) {
          this.state = 'done';
          continue;
        }
        this.state = 'value';
        start = i;
        this.depth = 0;
        this.inString = false;
        this.escape = false;
        // fall through to value handling for this byte
      }
      if (this.state === 'value') {
        if (this.inString) {
          if (this.escape) this.escape = false;
          else if (c === BACKSLASH) this.escape = true;
          else if (c === QUOTE) {
            this.inString = false;
            if (this.depth === 0) this.finish(chunk, start, i + 1);
          }
          continue;
        }
        if (c === QUOTE) this.inString = true;
        else if (c === LBRACE || c === LBRACKET) this.depth++;
        else if (c === RBRACE || c === RBRACKET) {
          if (this.depth === 0) {
            // end of a bare scalar followed by the closing bracket
            this.finish(chunk, start, i);
            this.state = 'done';
            continue;
          }
          this.depth--;
          if (this.depth === 0) this.finish(chunk, start, i + 1);
        } else if (this.depth === 0 && c === COMMA) {
          this.finish(chunk, start, i); // bare scalar (number / true / null)
        }
        continue;
      }
      // done: ignore trailing bytes
    }
    if (this.state === 'value' && start >= 0) this.parts.push(Buffer.from(chunk.subarray(start)));
  }

  finish(chunk, start, end) {
    let buf = chunk.subarray(start, end);
    if (this.parts.length) {
      this.parts.push(buf);
      buf = Buffer.concat(this.parts);
      this.parts = [];
    }
    this.state = 'between';
    if (buf.length) this.emit(buf);
  }
}

/** Feed a Readable stream through a splitter; resolves with the element count. */
export function splitJsonArrayStream(stream, onElement) {
  return new Promise((resolve, reject) => {
    const sp = new JsonArraySplitter(onElement);
    stream.on('data', (chunk) => {
      try {
        sp.push(chunk);
      } catch (e) {
        stream.destroy();
        reject(e);
      }
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ count: sp.count, errors: sp.errors }));
  });
}
