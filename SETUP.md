# Set up your own quiz site

These steps turn a copy of this repo into your own daily quiz site: quizzes about **your** GitHub
repositories, written every morning by Claude, served privately on your own domain.

You need:

- a **GitHub** account (the repos to quiz you on, and GitHub Actions to write the quizzes);
- a **Cloudflare** account with a domain on it (the site is a Worker, kept private by Cloudflare Access, which is
  free for up to 50 users);
- an **Anthropic API key** from [console.anthropic.com](https://console.anthropic.com) (Claude writes the quizzes and
  grades your open answers);
- Node.js 22 on your computer, for the one-time setup.

About 30 minutes in total. Every step can be undone.

## 1. Copy the repo and make it yours

1. Make your own **private** copy: "Use this template" on GitHub if the button is there, otherwise clone this repo
   and push it to a new private repository of yours.
2. On your computer, in the copy:

   ```sh
   npm install
   npm run setup
   ```

   It asks your name, time zone, quiz language, the repositories to quiz you on (`owner/name`), your level, your
   learning goals, topics to come back to, a book you are reading (optional, see "Books" below), and a name for the
   Worker. It writes `learnings.config.json` and
   `wrangler.jsonc` from the blank models `learnings.config.dist.json` and `wrangler.dist.jsonc`, and removes the
   previous owner's quizzes and lessons. Without a terminal prompt:
   `npm run setup -- --learner Sam --timezone America/New_York --repo sam/api --repo sam/web --yes`.

   The template lists `learnings.config.json` and `wrangler.jsonc` in `.gitignore`, so nobody's own values end up
   in it. Your copy needs them in git (the daily Action reads the config, Workers Builds deploys with
   `wrangler.jsonc`), so setup adds them with `git add -f`; once tracked, git keeps tracking them. In a clone you
   only use to send pull requests to the template, answer "no" (or pass `--no-track`) and they stay out of git.
3. Open `learnings.config.json` and give each repo a one-line `about` (what it is, its stack). Claude uses it to pick
   good topics. The fields below steer what you get quizzed on; `notes` is free text for anything else.
4. `npm run check`, then commit and push to `main`.

Your site starts **empty** and grows by one quiz a day: with the default `daily.modes`, that is 3 new questions each
morning, plus a coding challenge about twice a week, and each lesson Claude writes adds 2 or 3 "Check yourself"
questions. So after two days, about 6 to 10 questions is expected. Missed questions come back as reviews (at most 6 a
day). Want more each day? Add entries to `daily.modes`, for example `["topic", "code", "code", "architecture"]`.

Example of the optional fields:

```json
"level": "intermediate",
"goals": ["understand how my API handles auth", "get comfortable with SQL"],
"topics": { "focus": ["SQL indexes", "HTTP caching"], "avoid": ["CSS"] },
"daily": { "modes": ["topic", "code", "architecture"], "buildPerWeek": 1 },
"repos": [{ "repo": "sam/api", "about": "Express API on Postgres", "paths": ["src/"], "ignore": ["migrations/"] }]
```

Changes to these fields apply from the next daily quiz. `npm run check-config` (also run first by `npm run check`)
tells you if the file is not valid JSON (with the line, the column and the likely cause), if a field is unknown or
in the wrong place, or if a value is wrong. JSON has no comments: a field whose name starts with `_` is free for
your own notes (`"_note": "…"`).

| Field in `learnings.config.json` | Meaning |
|---|---|
| `learner` | Your name, as the quizzes address you |
| `timezone` | IANA zone, for example `Europe/Paris`. Decides which day "today" is |
| `language` | Language of the quizzes (`English` by default) |
| `repos` | `[{ "repo": "owner/name", "about": "…" }]`: what you get quizzed on |
| `repos[].paths` | Optional. Folders or files to focus on in that repo, for example `["src/api"]` |
| `repos[].ignore` | Optional. Folders or files never to quiz on, for example `["legacy/", "src/generated/"]` |
| `repos[].level` | Optional. Your level on that repo, when it differs from `level` |
| `level` | `beginner`, `intermediate` or `advanced`. How hard the questions are |
| `goals` | What you want to get better at, one sentence each: `["understand Durable Objects", "prepare for system design interviews"]` |
| `topics.focus` | Topics to come back to often, even ones your repos don't use (`"SQL indexes"`, `"HTTP caching"`) |
| `topics.avoid` | Topics you don't want questions on |
| `daily.modes` | One question per entry, so this sets both how many and which kinds: `topic`, `code`, `architecture`, `build`. Default `["topic", "code", "architecture"]` |
| `daily.buildPerWeek` | On how many days a week an extra coding challenge is added (0 to 7, default 2) |
| `daily.bookPerWeek` | On how many days a week an extra question on a book you are reading is added (0 to 7, default 3; only when `books` lists one) |
| `books` | Optional. Books you are reading, quizzed only on the pages you have read: see "Books" below |
| `notes` | Extra guidance for Claude |
| `quizModel` | Model that writes the quiz (`claude-opus-5-5` by default) |
| `quizBudgetUsd` | Spending cap for one day's quiz, in dollars (3 by default) |

### Books

You can also be quizzed on a book you are reading (a PDF you own), with or without repos. A question on it comes
on `daily.bookPerWeek` days a week, about the pages you have read only:

```json
"books": [{
  "slug": "ddia",
  "title": "Designing Data-Intensive Applications",
  "short": "DDIA",
  "about": "Data systems: storage, replication, partitioning, transactions",
  "file": "ddia.pdf",
  "pageOffset": 22,
  "readUpTo": 26,
  "chapters": [{ "n": 1, "title": "Reliable, Scalable, and Maintainable Applications", "pages": [3, 26] }],
  "focusChapters": [1]
}]
```

| Field | Meaning |
|---|---|
| `slug`, `title`, `about` | A kebab-case id (quizzes cite pages as `book:<slug> p.12-14`), the title, a line on what it covers |
| `short` | Optional. The name on tags and in "Mastery by project", 24 characters at most (`"DDIA"`). The title when absent |
| `file` | The PDF, **relative to `sources/books/`** (so `"ddia.pdf"` for `sources/books/ddia.pdf`), or an absolute path. For running the quiz on your machine (`npm run daily`) |
| `repo` + `path` | Instead of `file`: a PDF kept in a private GitHub repo, for the daily Action (`sources/` is never committed). `REPOS_TOKEN` must be able to read it. Don't put a book you bought in a public repo |
| `pageOffset` | PDF page = printed page + `pageOffset` (front matter). Open the PDF at printed page 1 to find it |
| `readUpTo` | The last printed page you have read. Raise it as you read: nothing after it is ever asked |
| `chapters` | `[{ "n", "title", "pages": [first, last] }]`, in printed pages |
| `focusChapters` | Optional. Chapters to come back to often (already read) |

`npm run setup` can add one book (flags `--book-title`, `--book-short`, `--book-file`, `--book-page-offset`, `--book-read-up-to` and
`--book-chapter "3-26 Title"`, repeated). Add more by hand.

`node scripts/daily.mjs fetch` (run by `npm run daily` and the Action) says where it looked for each PDF, and a book
whose PDF is missing is left out of the quiz.

## 2. Let GitHub Actions read your repos and call Claude

The workflow `.github/workflows/daily-quiz.yml` runs every morning: it clones your repos, runs Claude Code to write
today's quiz, runs `npm run check`, and pushes the quiz to `main`. It needs two secrets. In your copy on GitHub,
open **Settings → Secrets and variables → Actions → Secrets → New repository secret**:

- **`ANTHROPIC_API_KEY`**: an API key from the Anthropic Console (API keys → Create key). Set a monthly spend limit
  in the Console (Billing → Limits) as a safety net.
- **`REPOS_TOKEN`**: a GitHub token that can read the repos in your config. Skip it if they are all public.
  1. GitHub → your avatar → **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
     Generate new token**.
  2. Resource owner: the account or organisation that owns the repos (one token per owner; an organisation may need
     to approve it).
  3. Repository access: **Only select repositories**, and pick them.
  4. Permissions → Repository permissions → **Contents: Read-only**. Nothing else.
  5. Pick an expiry, generate, and paste the token into the secret. Renew it before it expires (GitHub emails you).

The token is only used to clone, through git's environment: it is never written to disk and Claude never sees it.
Claude runs with no web access and can only read the clones, edit quiz files and run the checks. The workflow refuses
to commit anything outside `public/quizzes/` and `public/concepts.json`.

Then turn the workflow on: **Settings → Secrets and variables → Actions → Variables → New repository variable**,
name `DAILY_QUIZ`, value `on`. Try it right away from **Actions → Daily quiz → Run workflow**: a few minutes later
a `quiz: <date> …` commit lands on `main`.

- The schedule is in UTC (`cron: "30 4 * * *"` is 04:30 UTC). Edit it for an hour before your morning.
- If `main` is protected, allow GitHub Actions to push to it, or the last step fails.
- If today's quiz already exists, the run does nothing, so running it twice costs nothing.

Prefer not to use Actions? Any scheduled Claude Code session can do the same job: give it the output of
`node scripts/daily.mjs prompt`, then commit the files it writes.

## 3. Put the site on Cloudflare

1. **Deploy:** Cloudflare dashboard → **Workers & Pages → Create → Import a repository**, pick your copy. Leave the
   build command empty; the deploy command is `npx wrangler deploy`. From now on, each push to `main`, including the
   daily quiz, redeploys the site. Then, under the Worker's **Settings → Build → Branch control**, untick
   **non-production branch builds**: they run `wrangler preview`, which fails without a `previews` block, and a
   preview would be a copy of the site outside Access anyway.
2. **Domain:** the Worker → **Settings → Domains & Routes → Add → Custom domain**, for example `learn.example.com`.
   `workers.dev` and preview URLs stay off in `wrangler.jsonc`, so the custom domain is the only way in.
3. **Make it private:** **Zero Trust → Access → Applications → Add an application → Self-hosted**. Application domain:
   your custom domain. Add a policy: Action **Allow**, Include **Emails**, your email address. Save.
4. From that application, copy the **Application Audience (AUD) tag**, and note your team domain
   (`https://<team>.cloudflareaccess.com`, under Zero Trust → Settings). Put both in `wrangler.jsonc` under `vars`
   (`ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`). They are not secrets.

Open your domain: Access asks you to log in, then you see "No quiz yet" until the first quiz is written.

## 4. Progress sync and Claude grading (optional, recommended)

- **Sync across devices:** **Storage & Databases → KV → Create** a namespace (for example `daily-learnings-progress`),
  then uncomment the `kv_namespaces` line in `wrangler.jsonc` with its id. It also holds the coach's daily cap of 80
  Claude calls per person.
- **Claude grades your open answers** and runs "Explain it back": the Worker → **Settings → Variables and Secrets →
  Add → type Secret**, name `ANTHROPIC_API_KEY` (the same key as in GitHub, or a second one to track costs apart).
  Or `npx wrangler secret put ANTHROPIC_API_KEY`. To use another model for grading, set `COACH_MODEL` in
  `wrangler.jsonc` `vars`.

Commit and push the `wrangler.jsonc` change. Until these are set, the site keeps progress in the browser and you grade
open answers yourself. See README.md ("Hosting") for how the Worker checks who you are.

## What it costs

- Cloudflare: free plan is enough (static assets are free; the Worker only runs for `/api/*`).
- GitHub Actions: a few minutes a day, inside the free minutes for private repos.
- Claude: writing a quiz reads code and runs the checks, so it is the main cost. `quizBudgetUsd` caps one run (3 dollars
  by default); a typical run is likely well under that, but it depends on your repos (an estimate, not measured).
  Grading one answer is about one or two cents.

## Keeping your copy up to date

Your copy only differs from the original in `learnings.config.json`, `wrangler.jsonc` and quiz content. To pull
improvements, add the original as a remote and merge it, keeping your versions of those files:

```sh
git remote add upstream https://github.com/Muzishell/daily-learning-template.git
git fetch upstream
git merge upstream/main
git checkout HEAD -- learnings.config.json wrangler.jsonc   # if they conflict, keep yours
npm run check
```

If the merge reports that upstream deleted `learnings.config.json` or `wrangler.jsonc` (the template now ships
`.dist` models instead), keep yours: `git add -f learnings.config.json wrangler.jsonc`, then commit the merge.
New fields show up in the `.dist` files: copy the ones you want into your own.
