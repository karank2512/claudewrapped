// Model display names and API list prices (USD per million tokens), used only
// to estimate "what this usage would cost at API prices". Subscription plans
// bill differently; the estimate is labeled as such in the UI.
// Prices: Anthropic first-party API list prices as of late 2026.

const PRICES = [
  // [match, input, output, cacheRead, cacheWrite5m, cacheWrite1h]
  [/^claude-(fable|mythos)-5-2/, 8, 40, 0.2, 10, 16],
  [/^claude-(fable|mythos)-5-1/, 10, 50, 0.25, 12.5, 20],
  [/^claude-(fable|mythos)-5(?!-\d)/, 10, 50, 1.0, 12.5, 20],
  [/^claude-mythos-preview/, 10, 50, 1.0, 12.5, 20],
  [/^claude-opus-5-5/, 4, 20, 0.2, 5, 8],
  [/^claude-opus-5(?!-\d)/, 5, 25, 0.5, 6.25, 10],
  [/^claude-opus-4-[5-9]/, 5, 25, 0.5, 6.25, 10],
  [/^claude-opus-4/, 15, 75, 1.5, 18.75, 30],
  [/^claude-3-opus/, 15, 75, 1.5, 18.75, 30],
  [/^claude-sonnet-5-5/, 2, 10, 0.1, 2.5, 4],
  [/^claude-sonnet-5(?!-\d)/, 2, 10, 0.2, 2.5, 4],
  [/^claude-sonnet-4|^claude-3-[57]-sonnet|^claude-3-sonnet/, 3, 15, 0.3, 3.75, 6],
  [/^claude-haiku-5-5/, 0.1, 0.5, 0.01, 0.125, 0.2],
  [/^claude-haiku-4/, 1, 5, 0.1, 1.25, 2],
  [/^claude-3-5-haiku/, 0.8, 4, 0.08, 1, 1.6],
  [/^claude-3-haiku/, 0.25, 1.25, 0.03, 0.3, 0.5],
];

export function priceFor(model) {
  if (!model) return null;
  for (const [re, i, o, cr, cw5, cw1h] of PRICES) if (re.test(model)) return { i, o, cr, cw5, cw1h };
  return null;
}

/** usage: { inTok, out, cr, cw5, cw1h } -> USD, or null if the model is unknown. */
export function costOf(model, u) {
  const p = priceFor(model);
  if (!p) return null;
  return ((u.inTok || 0) * p.i + (u.out || 0) * p.o + (u.cr || 0) * p.cr + (u.cw5 || 0) * p.cw5 + (u.cw1h || 0) * p.cw1h) / 1e6;
}

/** "claude-opus-5-5" -> "Opus 5.5", "claude-3-5-sonnet-20241022" -> "Sonnet 3.5" */
export function modelLabel(id) {
  if (!id || typeof id !== 'string') return 'Unknown';
  let s = id.replace(/^(anthropic\.|us\.anthropic\.|global\.anthropic\.)/, '').replace(/^claude-/, '');
  s = s.replace(/[-@]\d{8}(-v\d+(:\d+)?)?$/, '').replace(/-v\d+(:\d+)?$/, '');
  const parts = s.split('-');
  let family;
  let nums;
  if (/^\d/.test(parts[0])) {
    family = parts.find((p) => /^[a-z]/i.test(p)) || '';
    nums = parts.filter((p) => /^\d+$/.test(p));
  } else {
    family = parts[0];
    nums = parts.slice(1).filter((p) => /^\d{1,2}$/.test(p));
  }
  if (!family) return id;
  const fam = family.charAt(0).toUpperCase() + family.slice(1);
  return nums.length ? `${fam} ${nums.join('.')}` : fam;
}

export function modelFamily(id) {
  const m = /(opus|sonnet|haiku|fable|mythos)/i.exec(id || '');
  return m ? m[1].toLowerCase() : 'other';
}
