// "Your Claude personality": a deterministic archetype from usage features.
// Each archetype scores 0..1; the highest wins and the next two become traits.

const clamp = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

export const ARCHETYPES = {
  orchestrator: {
    name: 'The Orchestrator',
    tagline: "You don't use Claude. You run a team of them.",
    blurb: 'Subagents, parallel sessions, headless runs: you hand out the work and keep the whole crew moving.',
    colors: ['#D97757', '#3A2E5C'],
  },
  nightOwl: {
    name: 'The Night Owl',
    tagline: 'Your best ideas show up after dark.',
    blurb: 'While everyone else was asleep, you and Claude were shipping. The quiet hours are yours.',
    colors: ['#2B2F6B', '#E9B44C'],
  },
  earlyBird: {
    name: 'The Early Bird',
    tagline: 'You had a plan before the coffee kicked in.',
    blurb: 'Mornings are your power hours. Claude was usually your first conversation of the day.',
    colors: ['#F2C45A', '#D97757'],
  },
  builder: {
    name: 'The Builder',
    tagline: 'Less talk. More diffs.',
    blurb: 'Edits, files, commits. Your sessions end with something real on disk.',
    colors: ['#5E7148', '#F0E6D2'],
  },
  researcher: {
    name: 'The Researcher',
    tagline: 'Curiosity is your operating system.',
    blurb: 'Searches, sources, rabbit holes. You use Claude to find out what is actually true.',
    colors: ['#3B5BA9', '#F0E6D2'],
  },
  conversationalist: {
    name: 'The Thinking Partner',
    tagline: 'For you, Claude is someone to think out loud with.',
    blurb: 'Long conversations, big questions, ideas turned over until they make sense.',
    colors: ['#8E4A6B', '#F3B8A5'],
  },
  marathoner: {
    name: 'The Marathoner',
    tagline: "Once you start, you don't stop.",
    blurb: 'Hours-long sessions, deep focus, no context switching. You go all the way in.',
    colors: ['#B5462E', '#F5E9DA'],
  },
  sprinter: {
    name: 'The Sprinter',
    tagline: 'Quick in, quick out, on to the next thing.',
    blurb: 'Lots of short, sharp sessions. You know exactly what you want and you get it.',
    colors: ['#E0784F', '#1F1E1D'],
  },
  polyglot: {
    name: 'The Polyglot',
    tagline: 'Every language. No hesitation.',
    blurb: 'Your work spans stacks and file types most people never touch in a single year.',
    colors: ['#2F6B5E', '#F2C45A'],
  },
};

/** f: feature bag computed in build.js. Returns { key, ...archetype, traits }. */
export function personality(f) {
  const scores = {
    orchestrator: clamp(0.45 * clamp(Math.log10(1 + (f.agentToYou || 0)) / Math.log10(8)) + 0.35 * clamp(((f.peakParallel || 1) - 1) / 7) + 0.2 * clamp((f.delegatedShare || 0) / 0.7)),
    nightOwl: clamp(((f.nightShare || 0) - 0.08) / 0.3),
    earlyBird: clamp(((f.morningShare || 0) - 0.06) / 0.22),
    builder: clamp(0.6 * clamp((f.editShare || 0) / 0.3) + 0.4 * clamp(Math.log10(1 + (f.linesWritten || 0)) / 5.5)),
    researcher: clamp(0.7 * clamp((f.webShare || 0) / 0.2) + 0.3 * clamp((f.learningShare || 0) / 0.35)),
    conversationalist: clamp(((f.chatShare || 0) - 0.35) / 0.5),
    marathoner: clamp(0.6 * clamp((f.longestBurstMin || 0) / 480) + 0.4 * clamp((f.avgSessionMin || 0) / 120)),
    sprinter: clamp(0.6 * clamp((f.sessionsPerDay || 0) / 10) + 0.4 * clamp((25 - (f.avgSessionMin || 25)) / 20)),
    polyglot: clamp(((f.languages || 0) - 3) / 7),
  };
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [key] = ranked[0];
  return {
    key,
    ...ARCHETYPES[key],
    traits: ranked.slice(0, 4).map(([k, s]) => ({ key: k, name: ARCHETYPES[k].name.replace(/^The /, ''), score: Math.round(s * 100) })),
  };
}
