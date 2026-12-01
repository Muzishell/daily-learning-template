// Tests learnings.config.json handling, and that a fresh copy made with `npm run setup` passes the checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BOOKS_DIR, BOOK_SOURCE_RE, DIST_CONFIG_URL, SOURCES_DIR, bookFile, bookName, bookPdf, parseConfig, shortName, checkedConfigUrl, configErrors, readConfig, todayIn } from "./config.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const ok = { learner: "Sam", timezone: "America/New_York", repos: [{ repo: "sam/api" }] };
const OWN_FILES = ["learnings.config.json", "wrangler.jsonc"];
const book = {
  slug: "ddia", title: "Designing Data-Intensive Applications", file: "ddia.pdf", pageOffset: 22, readUpTo: 40,
  chapters: [{ n: 1, title: "Reliable", pages: [3, 26] }, { n: 2, title: "Data models", pages: [27, 68] }, { n: 3, title: "Storage", pages: [69, 110] }],
};
const { repos: _, ...noRepos } = ok;
const withBook = (patch) => ({ ...noRepos, books: [{ ...book, ...patch }] });

const cases = {
  "this repo's config and the blank model are valid": () => {
    assert.ok(readConfig(checkedConfigUrl()).repos.length);
    assert.ok(readConfig(DIST_CONFIG_URL).repos.length);
    assert.match(readFileSync(join(root, "wrangler.dist.jsonc"), "utf8"), /"name": "[^"]+"/);
  },
  "your own config files and books stay out of the template": () => {
    const ignored = readFileSync(join(root, ".gitignore"), "utf8").split("\n").map((l) => l.trim());
    for (const f of [...OWN_FILES, "sources/"]) assert.ok(ignored.includes(f), `.gitignore should list ${f}`);
  },
  "a book can replace the repos, or come with them": () => {
    assert.deepEqual(configErrors(withBook({})), []);
    assert.deepEqual(configErrors({ ...ok, books: [book] }), []);
    assert.deepEqual(configErrors(withBook({ file: undefined, repo: "sam/library", path: "books/ddia.pdf", focusChapters: [1, 2], about: "data systems" })), []);
    assert.deepEqual(configErrors(withBook({ pageOffset: undefined, readUpTo: 0 })), []);
    assert.match(configErrors({ ...noRepos, books: [] }).join(), /at least one repository, or one book/);
    assert.match(configErrors(noRepos).join(), /at least one repository, or one book/);
  },
  "rejects bad books, one error each": () => {
    for (const bad of [
      { slug: "DDIA" }, { title: " " }, { about: 3 }, { file: "ddia.epub" },
      { repo: "sam/library", path: "ddia.pdf" }, { file: undefined }, { file: undefined, repo: "sam/library" },
      { file: undefined, repo: "sam/library", path: "../ddia.pdf" }, { file: undefined, repo: "nope", path: "ddia.pdf" },
      { pageOffset: 1.5 }, { pageOffset: -5 }, { readUpTo: undefined }, { readUpTo: -1 }, { chapters: [] },
      { chapters: [{ n: 1, title: "A", pages: [3, 26] }, { n: 1, title: "B", pages: [27, 30] }] },
      { chapters: [{ n: 1, title: "A", pages: [26, 3] }] },
      { chapters: [{ n: 1, title: "A", pages: [3, 26] }, { n: 2, title: "B", pages: [20, 30] }] },
      { chapters: [{ n: 2, title: "B", pages: [3, 26] }, { n: 1, title: "A", pages: [27, 30] }] },
      { chapters: [{ n: 0, title: "A", pages: [3, 26] }] }, { chapters: [{ n: 1, pages: [3, 26] }] },
      { focusChapters: [] }, { focusChapters: [9] },
    ]) assert.equal(configErrors(withBook(bad)).length, 1, JSON.stringify(bad));
    assert.equal(configErrors({ ...noRepos, books: [book, { ...book }] }).length, 1, "duplicate slug");
    assert.equal(configErrors({ ...noRepos, books: { ddia: book } }).length, 1, "books must be a list");
  },
  "focus on an unread chapter fails with a clear message": () => {
    assert.deepEqual(configErrors(withBook({ focusChapters: [3] })), ["books[0].focusChapters: chapter 3 starts at page 69, after readUpTo (40). Read it first, or raise readUpTo"]);
  },
  "a book's file is found in sources/books/ unless absolute": () => {
    assert.equal(bookFile(book), join(BOOKS_DIR, "ddia.pdf"));
    assert.equal(bookFile({ file: "/data/ddia.pdf" }), "/data/ddia.pdf");
    assert.ok(BOOKS_DIR.endsWith(join("sources", "books")));
  },
  "a book kept in a GitHub repo is read from that repo's clone": () => {
    assert.equal(bookPdf({ repo: "sam/library", path: "books/ddia.pdf" }), join(SOURCES_DIR, "sam/library", "books/ddia.pdf"));
    assert.equal(bookPdf(book), bookFile(book));
  },
  "a book goes by its short name, made from its initials by setup": () => {
    assert.equal(shortName("Designing Data-Intensive Applications (Martin Kleppmann)"), "DDIA");
    assert.equal(shortName("Refactoring"), "Refactoring");
    assert.equal(bookName({ title: "Refactoring" }), "Refactoring");
    assert.equal(bookName({ title: "Designing Data-Intensive Applications", short: "DDIA" }), "DDIA");
    assert.deepEqual(configErrors(withBook({ short: "DDIA" })), []);
    assert.equal(configErrors(withBook({ short: "x".repeat(25) })).length, 1);
  },
  "book sources name a slug and printed pages": () => {
    assert.deepEqual([..."book:ddia p.12-14".match(BOOK_SOURCE_RE)].slice(1), ["ddia", "12", "14"]);
    assert.ok(BOOK_SOURCE_RE.test("book:ddia p.7"));
    for (const bad of ["book:ddia", "book:DDIA p.3", "book:ddia pages 3-4", "ddia p.3"]) assert.ok(!BOOK_SOURCE_RE.test(bad), bad);
  },
  "daily.bookPerWeek is 0 to 7, 3 by default": () => {
    assert.deepEqual(configErrors({ ...ok, daily: { bookPerWeek: 7 } }), []);
    assert.equal(configErrors({ ...ok, daily: { bookPerWeek: 8 } }).length, 1);
    assert.equal(readConfig(DIST_CONFIG_URL).daily.bookPerWeek, 3);
  },
  "the defaults give empty repos and books": () => {
    const dir = mkdtempSync(join(tmpdir(), "learnings-cfg-"));
    try {
      writeFileSync(join(dir, "c.json"), JSON.stringify(withBook({})));
      const c = readConfig(pathToFileURL(join(dir, "c.json")));
      assert.deepEqual(c.repos, []);
      assert.equal(c.books[0].slug, "ddia");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  "a missing config says to run setup": () => {
    const dir = mkdtempSync(join(tmpdir(), "learnings-cfg-"));
    try {
      assert.throws(() => readConfig(pathToFileURL(join(dir, "learnings.config.json"))), /npm run setup/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  "a minimal config is valid": () => assert.deepEqual(configErrors(ok), []),
  "a JSON syntax error says where it is and what usually causes it": () => {
    const err = (text) => { try { parseConfig(text); } catch (e) { return e.message; } assert.fail("should throw"); };
    assert.match(err('{\n  "books": [{ "slug": "ddia" },\n  "focusChapters": [1]\n  ]\n}'), /line 3, column 18[\s\S]*3 \|   "focusChapters"[\s\S]*A comma is missing/);
    assert.match(err('{ "learner": "Sam", }'), /line 1, column 21[\s\S]*comma too many/);
    assert.match(err('{ "goals": ["a",] }'), /line 1, column 17[\s\S]*comma too many/);
    assert.match(err('{\n  "learner": "Sam" // me\n}'), /line 2[\s\S]*no comments/);
    assert.match(err('{ "learner": "Sam }'), /Unterminated string[\s\S]*not closed/);
    assert.deepEqual(parseConfig('{ "learner": "Sam" }'), { learner: "Sam" });
  },
  "unknown fields are named, with where they belong or what they meant": () => {
    assert.deepEqual(configErrors({ ...ok, _note: "mine", books: [{ ...book, _why: "work" }] }), []);
    assert.deepEqual(configErrors({ ...ok, books: [book], focusChapters: [1] }), ["focusChapters: unknown field at the top level. It belongs in a book (books[])"]);
    assert.deepEqual(configErrors({ ...ok, daily: { bookperweek: 2 } }), ['daily.bookperweek: unknown field in daily. Did you mean "bookPerWeek"?']);
    assert.deepEqual(configErrors({ ...ok, repos: [{ repo: "sam/api", abuot: "x" }] }), ['repos[0].abuot: unknown field in a repo (repos[]). Did you mean "about"?']);
    assert.match(configErrors(withBook({ chapters: [{ ...book.chapters[0], page: 3 }, ...book.chapters.slice(1)] })).join(), /books\[0\]\.chapters\[0\]\.page: unknown field in a chapter[\s\S]*"pages"/);
    assert.match(configErrors({ ...ok, colour: "red" }).join(), /colour: unknown field at the top level. Start its name with "_"/);
  },
  "rejects a bad time zone, repo or empty list": () => {
    assert.equal(configErrors({ ...ok, timezone: "Mars/Olympus" }).length, 1);
    assert.equal(configErrors({ ...ok, repos: [{ repo: "https://github.com/sam/api" }] }).length, 1);
    assert.equal(configErrors({ ...ok, repos: [] }).length, 1);
    assert.equal(configErrors({ ...ok, learner: " " }).length, 1);
  },
  "accepts the optional learning fields": () => {
    assert.deepEqual(configErrors({
      ...ok, level: "beginner", goals: ["learn SQL"], topics: { focus: ["HTTP caching"], avoid: [] },
      daily: { modes: ["code", "code", "build"], buildPerWeek: 0 },
      repos: [{ repo: "sam/api", level: "advanced", paths: ["src/"], ignore: ["legacy/"] }],
    }), []);
  },
  "rejects bad learning fields": () => {
    for (const bad of [
      { level: "expert" }, { goals: "learn SQL" }, { topics: ["SQL"] }, { topics: { focus: [""] } },
      { daily: { modes: [] } }, { daily: { modes: ["quiz"] } }, { daily: { buildPerWeek: 8 } },
      { repos: [{ repo: "sam/api", paths: "src" }] }, { repos: [{ repo: "sam/api", level: "pro" }] },
    ]) assert.equal(configErrors({ ...ok, ...bad }).length, 1, JSON.stringify(bad));
  },
  "the daily mix defaults to one topic, code and architecture question": () => {
    const dir = mkdtempSync(join(tmpdir(), "learnings-cfg-"));
    try {
      writeFileSync(join(dir, "c.json"), JSON.stringify({ ...ok, daily: { buildPerWeek: 1 } }));
      const c = readConfig(pathToFileURL(join(dir, "c.json")));
      assert.deepEqual(c.daily, { modes: ["topic", "code", "architecture"], buildPerWeek: 1, bookPerWeek: 3 });
      assert.deepEqual(c.topics, { focus: [], avoid: [] });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
  "today follows the learner's time zone": () => {
    const t = new Date("2026-03-01T23:30:00Z");
    assert.equal(todayIn("Europe/Paris", t), "2026-03-02");
    assert.equal(todayIn("America/Los_Angeles", t), "2026-03-01");
  },
  "a fresh copy passes the checks and has nothing of the previous owner": () => {
    const dir = mkdtempSync(join(tmpdir(), "learnings-"));
    try {
      // A fresh clone of the template has only the .dist files: setup must make the real ones from them.
      for (const f of readdirSync(root)) if (![".git", "node_modules", "sources", ".wrangler", "books", ...OWN_FILES].includes(f)) cpSync(join(root, f), join(dir, f), { recursive: true });
      if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
      const run = (...args) => execFileSync("node", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      run("scripts/setup.mjs", "--learner", "Sam", "--timezone", "America/New_York", "--repo", "sam/api", "--repo", "sam/web", "--worker-name", "sam-learnings",
        "--level", "beginner", "--goal", "learn SQL", "--focus", "HTTP caching", "--yes");
      assert.match(run("scripts/check-config.mjs"), /^OK: learnings\.config\.json, 2 repo\(s\), 0 book\(s\)/);
      for (const s of ["validate.mjs", "check-challenges.mjs", "test-worker.mjs", "test-store.mjs"]) run(`scripts/${s}`);
      assert.deepEqual(readdirSync(join(dir, "public/quizzes")), ["index.json"]);
      const wrangler = readFileSync(join(dir, "wrangler.jsonc"), "utf8");
      assert.ok(wrangler.includes('"name": "sam-learnings"') && !/"id": "[0-9a-f]{32}"/.test(wrangler) && wrangler.includes('"ACCESS_AUD": ""'));
      const prompt = run("scripts/daily.mjs", "prompt");
      assert.ok(prompt.includes("sources/sam/web") && prompt.includes("first quiz") && !prompt.includes(readConfig(checkedConfigUrl()).repos[0].repo));
      assert.match(run("scripts/daily.mjs", "status"), /exists=false/);
      assert.ok(prompt.includes("Level: beginner") && prompt.includes("- learn SQL") && prompt.includes("- HTTP caching") && prompt.includes("topic, code, architecture"));
      const config = JSON.parse(readFileSync(join(dir, "learnings.config.json"), "utf8"));
      config.daily.modes = ["code", "code"];
      config.repos[0].ignore = ["legacy/"];
      writeFileSync(join(dir, "learnings.config.json"), JSON.stringify(config));
      const prompt2 = run("scripts/daily.mjs", "prompt");
      assert.ok(prompt2.includes("code, code") && prompt2.includes("Never quiz on: legacy/"));
      // A book given to setup lands in the config, and in the prompt once its PDF is there.
      run("scripts/setup.mjs", "--learner", "Sam", "--timezone", "UTC", "--worker-name", "sam-learnings", "--book-title", "Designing Data-Intensive Applications",
        "--book-file", "ddia.pdf", "--book-page-offset", "22", "--book-read-up-to", "26", "--book-chapter", "3-26 Reliable Applications", "--book-chapter", "27-68 Data Models", "--yes");
      const withBook = JSON.parse(readFileSync(join(dir, "learnings.config.json"), "utf8"));
      assert.deepEqual(withBook.repos, []);
      assert.deepEqual(withBook.books[0], { slug: "designing-data-intensive-applications", title: "Designing Data-Intensive Applications", short: "DDIA", about: "", file: "ddia.pdf",
        pageOffset: 22, readUpTo: 26, chapters: [{ n: 1, title: "Reliable Applications", pages: [3, 26] }, { n: 2, title: "Data Models", pages: [27, 68] }] });
      assert.ok(!run("scripts/daily.mjs", "prompt").includes("books Sam is reading"));
      mkdirSync(join(dir, "sources/books"), { recursive: true });
      writeFileSync(join(dir, "sources/books/ddia.pdf"), "%PDF-1.4");
      const prompt3 = run("scripts/daily.mjs", "prompt");
      assert.ok(prompt3.includes('named "DDIA" in quizzes and lessons') && prompt3.includes("sources/books/ddia.pdf. PDF page = printed page + 22") && prompt3.includes("up to PDF page 48") && !prompt3.includes("source repositories"));
      assert.match(prompt3, /On about 3 days a week, add one more question in the topic mode about a book/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(cases)) {
  try { fn(); } catch (e) { failed++; console.error(`✗ ${name}: ${e.stderr || e.message}`); }
}
if (failed) process.exit(1);
console.log(`OK: ${Object.keys(cases).length} config tests.`);
