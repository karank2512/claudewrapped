# Claude Wrapped

Your year with Claude, Spotify Wrapped style. One command turns your Claude Code history and claude.ai chats into an animated story, a share card and a video you can post. It runs entirely on your computer.

```sh
npx my-claude-wrapped@1.0.1
```

<p>
  <img src="docs/demo.gif" width="300" alt="The story playing: title, messages, Claudes at once, personality">
  <img src="docs/demo-card.png" width="300" alt="The share card">
</p>

<sub>Made-up demo data. Try it with `npx my-claude-wrapped@1.0.1 --demo`.</sub>

> **Heads up:** Claude Code deletes transcripts after 30 days by default, so your first Wrapped may only cover the last month. Add `"cleanupPeriodDays": 365` to `~/.claude/settings.json` to keep a full year from now on. [More](#only-seeing-the-last-month)

## What's in your story

- How many messages you sent, and how many your agents sent for you
- Hours together, your Claude clock, your longest streak and busiest day
- Where you used Claude: Terminal, the desktop app, IDEs, T3 Code, headless runs, claude.ai
- Your top projects, top sessions and longest marathon
- Your model eras, Claude's favorite tools, your languages, commits, PRs and test runs
- Subagents, and the most Claudes you had working at once
- Your words, your manners, and Claude's catchphrases
- Tokens, with an optional estimate of what they'd cost at API prices
- Your Claude personality
- A share card and a video with totals only

It reads every place Claude Code runs, because they all keep transcripts in the same folder: the terminal, the desktop app, IDE extensions, `claude -p` and the Agent SDK, and apps built on Claude Code such as T3 Code.

## Make a video to post

```sh
npx my-claude-wrapped@1.0.1 --video
```

This records your highlight reel as a 1080×1920 MP4, about a minute long, ready for X, LinkedIn, Reddit or a story. It follows the share card's rules: your first name and totals, no project names, titles or prompts.

It needs Google Chrome (or Chromium, Edge or Brave) and [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg` on a Mac). The video is drawn frame by frame on a virtual clock rather than screen-recorded, so it comes out smooth on any machine.

## Add your claude.ai chats

1. On claude.ai, go to **Settings > Privacy > Export data**.
2. You'll get an email with a download link. Save the zip to your Downloads folder.
3. Run `npx my-claude-wrapped@1.0.1` again. It finds exports in Downloads, Desktop and Documents.

Use more than one account? Export from each and keep both zips in Downloads, or pass `--chats` once per file.

## Privacy

- **Nothing leaves your computer.** There are no dependencies, no telemetry and no network requests. The story page has a Content-Security-Policy that blocks all network access.
- **It only reads local files:** Claude Code transcripts (`~/.claude/projects`, `$CLAUDE_CONFIG_DIR`, or folders you pass with `--claude-dir`), claude.ai export zips you downloaded, and T3 Code's local database (read-only) if you use it.
- **Your story is a single HTML file** in your temp folder, readable only by your user account.
- **Safe mode** (press `S`) hides your name and swaps project names, session titles, sites, MCP tools, custom agents and your top words for placeholders, so you can screen-record without leaking anything.
- **The share card and the video show your first name and totals only:** no project names, titles, prompts or sites. In safe mode the card leaves out your name too.

## Options

```
--year <yyyy>        Year to wrap (default: this year)
--all-time           Everything, not just one year
--chats <path>       A claude.ai export: .zip, folder or conversations.json (repeatable)
--no-chats           Leave claude.ai chats out
--claude-dir <dir>   Another Claude Code folder to read, such as another account's
                     ~/.claude or a copy from another computer (repeatable)
--name <name>        First name for your story (default: from your account)
--no-name            Don't show a name
--out <file>         Where to write the story (default: a private temp file)
--video              Also save a video of your highlight reel (needs Chrome and ffmpeg)
--json               Also write the raw stats as JSON next to the story
--no-cost            Leave out the "at API prices" estimate
--no-open            Don't open the browser
--threads <n>        Scanner threads (default: one per CPU, max 12)
--demo               Show a story made from made-up data
```

In the story: tap or `→` for next, `←` for back, hold or `P` to pause, `S` for safe mode.

## How things are counted

- **You vs. your agents.** "You" means prompts you typed into any Claude Code app, plus your claude.ai messages. Prompts sent by scripts (`claude -p`, the Agent SDK), by subagents, or by T3 Code automations count as your agents.
- **Time.** Activity is grouped into bursts that end after 10 quiet minutes, and every burst counts for at least a minute. "Hours with Claude" covers your interactive sessions and chats, with overlaps counted once. Claude's working hours add up every session and subagent, so they can exceed real time.
- **Claudes at once.** The most sessions and subagents active at the same moment.
- **Tokens** are counted once per API response and include cache reads. The cost estimate uses public API list prices; subscription plans bill differently.
- **Usage limits** are counted once per 5-hour window, not once per agent that hit them.

### Only seeing the last month?

Claude Code deletes transcripts after 30 days unless you change it, and deleted transcripts can't be counted. Claude Wrapped tells you when your history starts later than your first Claude Code session. To keep a full year from now on, add this to `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 365 }
```

### Claude Code running under another account, or on another computer?

Point `--claude-dir` at that Claude folder, or at a copy of its `projects` folder:

```sh
npx my-claude-wrapped@1.0.1 --claude-dir /Users/agent/.claude --claude-dir ~/from-my-laptop/projects
```

A session found in two places, such as a backup and the live folder, is counted once. If other accounts on your computer have Claude Code history you can read, Claude Wrapped mentions them; it never reads them unless you pass them in.

## Recording and screenshots

Add these to the end of the story's URL:

- `#reel` plays the highlight reel that `--video` records
- `#record` hides the controls, for screen recordings
- `#s=summary` jumps straight to a slide (`intro`, `messages`, `time`, `clock`, `agents`, `personality`, `summary`, …)
- `#still` turns off motion, for screenshots
- `#card` shows just the share card

## Development

```sh
npm test                               # synthetic fixtures only
node bin/claude-wrapped.js --demo      # demo story
```

The viewer is plain HTML, CSS and JavaScript in `viewer/`, bundled into one file by `src/render/html.js`. The video renderer (`src/render/video.js`) drives Chrome over the DevTools protocol with no extra packages. Requires Node 18.17 or newer.

## Credits

Fonts: [Fraunces](https://github.com/undercasetype/Fraunces), [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), all under the SIL Open Font License (see `viewer/fonts`).

Claude Wrapped is an unofficial fan project. It is not affiliated with or endorsed by Anthropic. Claude is a trademark of Anthropic.

## License

MIT
