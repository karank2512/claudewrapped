// Small helpers for plain-object counters that survive structured cloning
// (worker -> main thread) and merge by addition.

export function inc(obj, key, n = 1) {
  if (key === undefined || key === null || key === '') return;
  obj[key] = (obj[key] || 0) + n;
}

export function mergeCounts(into, from) {
  if (!from) return into;
  for (const k in from) into[k] = (into[k] || 0) + from[k];
  return into;
}

/** Merge nested objects of numbers (depth-aware): {a: {x: 1}} + {a: {x: 2}}. */
export function mergeDeep(into, from) {
  if (!from) return into;
  for (const k in from) {
    const v = from[k];
    if (typeof v === 'number') into[k] = (into[k] || 0) + v;
    else if (Array.isArray(v)) {
      if (!into[k]) into[k] = v.slice();
      else for (let i = 0; i < v.length; i++) into[k][i] = (into[k][i] || 0) + (v[i] || 0);
    } else if (v && typeof v === 'object') {
      into[k] = mergeDeep(into[k] || {}, v);
    }
  }
  return into;
}

export function top(obj, n = 10, minCount = 1) {
  return Object.entries(obj || {})
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));
}

/** Keep only the n largest entries (used to bound word maps before transfer). */
export function prune(obj, n) {
  const entries = Object.entries(obj);
  if (entries.length <= n) return obj;
  entries.sort((a, b) => b[1] - a[1]);
  const out = {};
  for (let i = 0; i < n; i++) out[entries[i][0]] = entries[i][1];
  return out;
}

export function sum(obj) {
  let s = 0;
  for (const k in obj || {}) s += obj[k];
  return s;
}
