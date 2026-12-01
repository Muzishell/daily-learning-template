# Daily learnings

A private quiz site to build and reinforce understanding of your own projects. Every morning, Claude reads the
GitHub repositories you list and writes a new quiz about their architecture, critical code and design choices.

**Run your own copy:** see [SETUP.md](SETUP.md). You need a Cloudflare account, a GitHub token that can read your
repos, and an Anthropic API key.

## How it works

### Views

- **Today**: today's quiz, then the **reviews** that are due. A banner celebrates when everything is done.
- **Browse**: any day, filtered by mode. Finished questions can be retried (it counts as a review).
- **Concepts**: short lessons built from your own code (KV consistency, Durable Object gates, hibernation,
  cookies, Access JWTs, async races, alarms…). Each lesson ends with "Check yourself" questions that join the
  review pool. Shaky concepts come first, and **Focus** pins a concept on Today and puts its reviews first.
  After a missed question, its card offers **Dig deeper** buttons to the matching lessons.
  **Learning paths** chain lessons in order (for example "Durable Objects from zero"). A step is done once its
  checks are answered well, and the current path shows a "Continue" button on Today.
- **Stats**: streak, XP, a 12-week activity grid, mastery by project and by topic, the questions to work on,
  and export, import or reset of progress.

### Modes and kinds of questions

| Mode | Idea |
|---|---|
| **Topic** | A concept the project relies on |
| **Code** | Real code from the repo, with file and line numbers |
| **Fix the architecture** | A broken variant of one of your designs: first diagnose, then fix |
| **Write code** | Write a function in the in-browser editor and run the tests |

Each question is made of one or more **parts**, shown one after the other. A part can be:

| `type` | What you do | Graded |
|---|---|---|
| `choice` | Write your answer in a few words, then pick a choice (keys 1 to 9). "Answer first" can be turned off in Stats → Settings | Automatically |
| `open` | Write an answer, then ask Claude to grade it, or reveal the reference and its rubric and grade yourself | Claude suggests, you confirm: Got it / Partly / Missed it |
| `spot` | Click the buggy line(s) in a snippet | All found and none wrong = good, some = partly |
| `order` | Drag the steps, or move them with the arrows, into the right order | All right = good, at least half = partly |
| `fill` | Type the missing pieces in a code snippet | Same thresholds |
| `challenge` | Write code in the editor (CodeMirror), run tests in a sandboxed Web Worker (4 s timeout) | All tests pass = good, with hints = partly, solution shown = missed |

### Claude as a coach

When the coach is set up (see "Claude grading" below), two things use Claude:

- **Open answers**: "✨ Ask Claude to grade" sends your answer. Claude compares it with the reference answer and the
  rubric, ticks the rubric items you covered with a note on each, names any wrong claim, and suggests a grade. You
  confirm it with one click, or pick another grade if you disagree. Hints and "Guessing" still cap a good answer at
  partly.
- **Explain it back**: every lesson ends with a box where you explain the concept in your own words, without
  scrolling up. Claude lists what you explained well and what's missing, then asks **one follow-up question** on your
  weakest gap. After you answer, it gives a final grade. Once tried, the explanation joins the reviews like any
  question, so you explain it again from memory days later.

Once a question is answered, **🤔 I don't get the answer** opens a new chat on claude.ai with the question, the code,
your answer to each step next to the right one, the explanations and the lessons it relies on, and asks Claude to
explain it in depth and then check you understood. It doesn't need the coach: your browser opens claude.ai under
your own account, and nothing goes through the Worker. A prompt too long for a link is copied instead (paste it in
the tab that opens), and **Copy the prompt** copies it for Claude Code or any other chat.

Without the coach (local preview, or no API key yet), open answers are self-graded as before, and "Explain it back"
shows the lesson's key points so you can grade yourself.

### Daily returns: spaced repetition

Every question sits in a Leitner box from 1 to 5:

- **Got it** moves it up one box. It comes back after 3, 7, 16, then 35 days (box 2 to 5).
- **Partly** keeps the box and brings it back **tomorrow**. **Missed** sends it back to box 1, also tomorrow.
- At most 6 reviews a day (the oldest due first), so a bad day doesn't snowball.
- **The same question doesn't come back word for word.** Choices are shuffled on every attempt, and a question
  can have `variants`: the same concept from another angle (another bug, another consequence). Reviews cycle
  through them, so you learn the idea, not the position of the right answer.

### Confidence

Before answering, you can say how sure you are (**Sure / Unsure / Guessing**, or keys `s` `u` `g`):

- A right answer marked **Guessing** counts as partly, so it comes back tomorrow instead of moving up a box.
- A wrong answer marked **Sure** is flagged "confidently wrong" and comes first in tomorrow's reviews (right after
  focus concepts).
- Stats shows how often you're right at each level, and lists the questions you were confidently wrong about.

### XP, levels and streak

10 XP for a good answer, 5 for partly, 2 for trying, and +10 for a passing code challenge. The daily goal is
the number of questions in a day's quiz, not counting the occasional coding challenge (3 by default, see
`daily.modes` in SETUP.md). The streak counts consecutive days with at least one finished question, and it stays alive until
midnight even if today isn't played yet.

## Content format

One JSON file per day in `public/quizzes/`, listed in `public/quizzes/index.json`.

```jsonc
{
  "id": "2026-11-22-c1",                 // unique, date-prefixed
  "mode": "topic" | "code" | "architecture" | "build",
  "project": "my-api",
  "tags": ["Durable Objects"],
  "title": "…",
  "prompt": "Markdown-lite: paragraphs, - lists, `code`, **bold**, ``` fences",
  "code": { "file": "…", "startLine": 43, "highlight": [51], "source": "…" },   // optional
  "diagram": "ASCII diagram", "diagramAlt": "text for screen readers",          // optional
  "parts": [
    { "prompt": "…", "choices": ["…"], "answer": 1, "explanation": "…" },                  // choice
    { "label": "Fix", "prompt": "…", "modelAnswer": "…", "rubric": ["…"] },                // open
    { "type": "spot", "code": { "startLine": 30, "source": "…" }, "lines": [39], "explanation": "…" },
    { "type": "order", "items": ["first", "second", "third"], "explanation": "…" },        // items in the RIGHT order
    { "type": "fill", "code": { "source": "Path={{0}}; {{1}}" }, "blanks": [["/api"], ["HttpOnly"]], "explanation": "…" },
    { "type": "challenge", "starter": "…", "tests": "test(\"…\", async () => { assert.equal(…) })",
      "solution": "…", "hints": ["…"], "explanation": "…" }
  ],
  "concepts": ["kv-consistency"],                                   // lesson slugs from public/concepts.json
  "variants": [ { "title": "…", "prompt": "…", "parts": [ … ] } ],   // optional, used on reviews
  "sources": ["`apps/worker/src/index.ts:43-54`"]
}
```

A question on a book (see "Books" in SETUP.md) is a `topic` question whose `project` is the book's `short` name (else
its title) and whose `sources` name the printed pages read: `"book:ddia p.12-14"`. A lesson on a concept from the
book cites its pages the same way, with the book's name in `projects`. `npm run check` refuses a page after the
book's `readUpTo`, in lessons and in the newest quiz.

Any part can have a `hint` (string). It stays hidden behind a "Show hint" button, and a right answer given after
using it counts as partly.

Lessons live in `public/concepts.json`: `{ slug, title, summary, keyPoints: [strings], projects, tags,
sections: [{ heading, body, code? }], checks: [parts], related: [slugs], sources }`. `keyPoints` are what a good
explanation covers: Claude grades "Explain it back" against the lesson and these points, and they're shown when you
grade yourself. Paths live in the same file under `paths`:
`{ slug, title, summary, steps: [concept slugs] }`. Every step needs checks, or it could never be completed.

Challenge tests get `test(name, fn)`, `assert.ok/equal/deepEqual/throws/rejects` and `sleep(ms)`. They run
after the user's code, in the same scope. The reference solution is checked by running it after the starter, so
it may redefine the starter's functions and reuse its helpers.

Choices: the right one must not stand out by its length (the check fails above 1.25 times the longest wrong
choice), and wrong choices should be real misconceptions.

`npm install` once (for the SDK), then `npm run check` validates every file, runs every challenge's solution against
its tests (and checks that the starter does **not** pass), and tests the Worker with a fake Claude client.

## Hosting

- A Worker with **static assets** for the site, behind **Cloudflare Access** on the custom domain. `workers.dev`
  and preview URLs are off.
- One small script, `src/worker.js`, answers `/api/progress` (sync) and `/api/coach` (Claude) only
  (`run_worker_first: ["/api/*"]`), so pages and quiz files never run it.

### Progress sync

Every save merges with the stored copy before writing it, and coming back to a tab pulls the other devices'
answers, so a tab left open on your phone can't overwrite what you did on your laptop. "Reset everything"
overwrites instead of merging.

Without it, progress lives in the browser's localStorage (use Export/Import in Stats to move it). To sync
across devices:

1. Create a KV namespace (Storage & Databases → KV, for example `daily-learnings-progress`), then uncomment the
   `kv_namespaces` line in `wrangler.jsonc` with its id.
2. In Zero Trust, open **Access → Applications → this app**, then copy the **Application Audience (AUD) tag**
   and your team domain (`https://<team>.cloudflareaccess.com`).
3. Put them in `wrangler.jsonc` under `vars` (`ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`). Neither is a secret.

The Worker doesn't trust any plain header. It verifies the signed `Cf-Access-Jwt-Assertion` token (RS256)
against the team's public keys, then checks the audience and expiry, and keys the data by a SHA-256 of the
email. Until the namespace and both vars are set, the route answers 503 and the site quietly stays local.

### Claude grading

The Worker calls the Claude API (model `claude-opus-5-5`) with the official SDK (`@anthropic-ai/sdk`, bundled by
Wrangler). To turn it on, add your Anthropic API key as a **secret** named `ANTHROPIC_API_KEY`:

- in the dashboard: Workers & Pages → `daily-learnings` → Settings → Variables and Secrets → Add → type **Secret**;
- or from a terminal: `npx wrangler secret put ANTHROPIC_API_KEY`.

A secret is encrypted and never shown again, and it doesn't live in the repo. No redeploy is needed. Until it's set,
`/api/coach` answers 503 and the site self-grades.

How it's protected:

- Same identity check as sync: the signed Access token is verified before anything else.
- The browser sends only ids and your text. The Worker reads the question, reference answer, rubric or lesson from
  the deployed files, so the route can't be used as a general-purpose Claude proxy.
- At most 80 Claude calls per person per day (a counter in the KV namespace), so a bug that loops can't run up the bill.
- Answers are capped at 4,000 characters. Claude is told to treat your text as data to grade, not instructions.

Cost: one grade is a short request, roughly 2,000 tokens in and a few hundred out, so about one or two cents with
Opus 5.5 at current prices (an estimate, not measured). A busy day of 20 grades is well under a dollar.

## Run locally

```sh
python3 -m http.server -d public 8000   # site only, progress stays local
npx wrangler dev                        # site + Worker (sync and coach answer 503 without the vars)
npm run check
```

## Licence

MIT, see [LICENSE](LICENSE). CodeMirror in `public/vendor/` keeps its own MIT licence.
