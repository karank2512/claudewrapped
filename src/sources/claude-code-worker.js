// Worker thread: scans a batch of transcript groups and posts back one partial.
import { parentPort, workerData } from 'node:worker_threads';
import { createState, scanFile, finalize } from './claude-code-scan.js';

const { groups, range, t3 } = workerData;
const st = createState(range, t3);
let done = 0;
for (const g of groups) {
  for (const f of g.files) {
    scanFile(st, f.path, { sub: f.sub, parent: f.parent });
    done += f.size;
  }
  parentPort.postMessage({ type: 'progress', bytes: done });
}
parentPort.postMessage({ type: 'done', partial: finalize(st) });
