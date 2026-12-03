// Turns a session's working directory into a human project name: the name of
// the enclosing git checkout (or worktree) if there is one, else the folder.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function makeProjectResolver() {
  const home = os.homedir();
  const cache = new Map();
  return function projectOf(cwd) {
    if (!cwd) return 'Unknown';
    const hit = cache.get(cwd);
    if (hit) return hit;
    let name;
    if (path.resolve(cwd) === home) name = '~ (home)';
    else {
      let dir = cwd;
      let root = null;
      for (let i = 0; i < 12; i++) {
        if (fs.existsSync(path.join(dir, '.git'))) {
          root = dir;
          break;
        }
        const parent = path.dirname(dir);
        if (parent === dir || parent === home || dir === home) break;
        dir = parent;
      }
      name = path.basename(root || cwd) || cwd;
    }
    cache.set(cwd, name);
    return name;
  };
}
