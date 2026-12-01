# Daily learnings: instructions for agents

A private static quiz site (Cloudflare Worker, static assets only, behind Cloudflare Access) that helps its owner
understand their own projects. Who they are, their time zone and the repos to quiz them on live in
`learnings.config.json`. Read README.md for the design and the JSON format, and SETUP.md for how
a copy is set up and how the daily GitHub Action writes quizzes.

## Writing the daily quiz

1. Today's file is `public/quizzes/<YYYY-MM-DD>.json` (the date in the config's `timezone`). Add it to `public/quizzes/index.json`.
2. One question per entry of the config's `daily.modes` (by default three: `topic`, `code`, `architecture`;
   architecture = a diagnose part, then a fix part). Make them fun and varied: at least one interactive part per day
   (`spot`, `order` or `fill`, see README), and on about `daily.buildPerWeek` days a week (2 by default) one more
   question in the `build` mode (a `challenge` with tests, plain JavaScript, no network).
   Give each question one `variant` (same concept, different angle) so reviews don't repeat it word for word.
   Never put a hint in a prompt: put it in the part's `hint` field (hidden behind a button, and using it caps the
   grade at "partly").
   Mix recall and recognition: at least one `open` part per day (Claude grades it against `modelAnswer` and
   `rubric`, so write a rubric of 3-4 checkable points). For `choice` parts, every wrong choice is a real
   misconception someone could hold, about as long and as specific as the right one; the right choice states the
   claim and the explanation carries the reasoning. `npm run check` fails when the right choice is over 1.25 times
   longer than the longest wrong one. No joke distractors ("to save bandwidth", "it throws").
   Tag each question with `concepts` (slugs from `public/concepts.json`). When a question relies on a concept that
   has no lesson yet, add one to `concepts.json` (sections built from the owner's real code, 4-6 `keyPoints` that a
   good explanation covers, 2-3 `checks`). Keep lessons accurate: hedge anything you could not verify. When a new lesson fits a learning path, add it to that
   path's `steps`, or start a new path once there are 3 related lessons.
3. Sources: the repos listed in `learnings.config.json` (`repos`, with an `about` line each), and its `notes`.
   Respect what the config says the learner wants: `level` (a repo's own `level` wins for that repo), `goals`,
   `topics.focus` (come back to these often; a topic question may be about one even if no repo uses it),
   `topics.avoid`, and per repo `paths` (prefer these) and `ignore` (never quiz on these). Write in the config's `language`. Prefer what changed recently (`git log --since`), then important topics not covered yet.
   Read the earlier quiz files first: never repeat a question; every few days re-ask, from a new angle,
   a topic from an earlier quiz.
   Books (`books` in the config): on about `daily.bookPerWeek` days a week, one more `topic` question on a book,
   only on pages up to its `readUpTo` (printed pages; PDF page = printed page + `pageOffset`). Its `project` is the
   book's `short` name (else its title). A concept from the book gets a lesson like any other: the book's
   explanation and examples from the pages read, then the owner's code where it shows up; the book's name goes in
   its `projects`, its pages in `sources`.
4. Quote real code with its exact file path and line numbers, read at the current `main`. Name the commit in `sources`.
   For a book, name the printed pages instead: `"book:<slug> p.<first>-<last>"`, and quote it briefly.
5. Every answer must be checkable against the code. If unsure, say so in the explanation rather than guessing.
6. Content in the config's `language` (English by default). Ids: `<date>-t1`, `<date>-c1`, `<date>-a1`, `<date>-b1` (then `-t2`… when a mode repeats).
7. `npm run check` must pass before committing (it also runs each challenge's solution against its tests). Commit message: `quiz: <date> <short title>`.
8. Push the quiz commit straight to `main` (the GitHub Action in SETUP.md does the commit
   itself). Workers Builds deploys `main`.
   Only content (`public/quizzes/` and `public/concepts.json`) goes to `main` this way; any other change goes through a pull request.

## Rules

- No build step, no framework. The only third-party code is vendored in `public/vendor/` (CodeMirror 5). Colours come from the CSS tokens (light and dark).
- Never add anything that serves the site without Access (no public mirror, no preview URLs).
- Nothing personal in code: names, repos and Cloudflare ids go in `learnings.config.json` or `wrangler.jsonc`, so
  `npm run setup` can turn a copy into someone else's site. The template commits only the blank models
  (`learnings.config.dist.json`, `wrangler.dist.jsonc`) and ignores the real files: a new config field goes in the
  `.dist` model too. `npm run check` tests that a fresh copy passes.
