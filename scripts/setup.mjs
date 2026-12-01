// Turns a copy of this repo into your own quiz site: writes learnings.config.json and wrangler.jsonc (from the
// blank learnings.config.dist.json and wrangler.dist.jsonc), and (unless --keep-content) removes the previous
// owner's quizzes, lessons and Cloudflare ids. Run once after copying the repo:
//
//   npm run setup                       asks the questions
//   npm run setup -- --learner Sam --timezone America/New_York --repo sam/api --repo sam/web --yes
//
// Flags: --learner, --timezone, --repo (repeat it), --language, --level, --goal (repeat it), --focus (repeat it),
// --worker-name, --keep-content, --no-track, --yes. A book you are reading (optional, one; more by hand):
// --book-title, --book-slug, --book-short, --book-about, --book-file (relative to sources/books/, or absolute), --book-page-offset,
// --book-read-up-to, --book-chapter "3-26 Title" (repeat it, printed pages). The rest of learnings.config.json
// (topics to avoid, the daily mix, per-repo paths, a book kept in a GitHub repo) is edited by hand, see SETUP.md.
//
// The template ignores learnings.config.json and wrangler.jsonc so nobody's own values land in it. Your copy needs
// them in git (the daily Action reads the config, Workers Builds deploys with wrangler.jsonc), so setup adds them
// with `git add -f`, unless --no-track (or "no" to the question), for example in a clone you send pull requests from.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { CONFIG_URL, DEFAULT_DAILY, LEVELS, REPO_RE, bookFile, configErrors, shortName } from "./config.mjs";

const { values: flags } = parseArgs({
  options: {
    learner: { type: "string" }, timezone: { type: "string" }, repo: { type: "string", multiple: true },
    language: { type: "string" }, level: { type: "string" }, goal: { type: "string", multiple: true }, focus: { type: "string", multiple: true },
    "book-title": { type: "string" }, "book-slug": { type: "string" }, "book-short": { type: "string" }, "book-about": { type: "string" }, "book-file": { type: "string" },
    "book-page-offset": { type: "string" }, "book-read-up-to": { type: "string" }, "book-chapter": { type: "string", multiple: true },
    "worker-name": { type: "string" }, "keep-content": { type: "boolean" }, "no-track": { type: "boolean" }, yes: { type: "boolean" },
  },
});
const root = new URL("../", import.meta.url);
const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const ask = async (q, fallback = "") => {
  if (!rl) return fallback;
  const a = (await rl.question(fallback ? `${q} (${fallback}): ` : `${q}: `)).trim();
  return a || fallback;
};

const learner = flags.learner ?? await ask("Your name, as the quizzes address you");
const timezone = flags.timezone ?? await ask("Your time zone", Intl.DateTimeFormat().resolvedOptions().timeZone);
const language = flags.language ?? await ask("Language of the quizzes", "English");
let repos = flags.repo ?? [];
if (!repos.length && rl) {
  console.log("GitHub repositories to quiz you on, as owner/name. Empty line to finish.");
  for (;;) {
    const r = await ask(`  repo ${repos.length + 1}`);
    if (!r) break;
    if (!REPO_RE.test(r)) { console.log("    use owner/name, for example octocat/hello-world"); continue; }
    repos.push(r);
  }
}
const level = flags.level ?? await ask(`Your level (${LEVELS.join(", ")})`, "intermediate");
const listOf = async (flag, intro, label) => {
  if (flags[flag]) return flags[flag];
  if (!rl) return [];
  console.log(intro);
  const out = [];
  for (let a; (a = await ask(`  ${label} ${out.length + 1}`)); ) out.push(a);
  return out;
};
const goals = await listOf("goal", "What do you want to get better at? One goal per line, empty line to finish (optional).", "goal");
const focus = await listOf("focus", "Topics to come back to often, even ones your repos don't use (for example SQL indexes). Empty line to finish (optional).", "topic");
// A book you are reading: quizzed only on the pages read so far (printed pages; PDF page = printed page + offset).
const CHAPTER_RE = /^(\d+)\s*-\s*(\d+)\s+(.+)$/;
const toChapter = (line, i) => { const m = line.trim().match(CHAPTER_RE); return m && { n: i + 1, title: m[3].trim(), pages: [Number(m[1]), Number(m[2])] }; };
const slugOf = (title) => title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 4).join("-");
const bookTitle = flags["book-title"] ?? (flags.yes ? "" : await ask("A book you are reading (a PDF you own), to be quizzed on the pages you have read. Its title, empty to skip"));
let book = null;
if (bookTitle) {
  const slug = flags["book-slug"] ?? await ask("  Short id for it (kebab-case)", slugOf(bookTitle));
  const short = flags["book-short"] ?? await ask("  Short name for tags", shortName(bookTitle));
  const about = flags["book-about"] ?? await ask("  What it covers, one line (optional)");
  const file = flags["book-file"] ?? await ask("  Its PDF, relative to sources/books/ (or an absolute path)", `${slug}.pdf`);
  const pageOffset = Number(flags["book-page-offset"] ?? await ask("  PDF page of printed page 1, minus 1 (the front matter to skip)", "0"));
  const readUpTo = Number(flags["book-read-up-to"] ?? await ask("  Last printed page you have read", "0"));
  let chapters = (flags["book-chapter"] ?? []).map(toChapter);
  if (!flags["book-chapter"] && rl) {
    console.log('  Its chapters, in printed pages, one per line as "first-last Title" (for example "3-26 Reliable Applications"). Empty line to finish.');
    for (let a; (a = await ask(`    chapter ${chapters.length + 1}`)); ) {
      const ch = toChapter(a, chapters.length);
      if (ch) chapters.push(ch); else console.log('      use "first-last Title", for example "27-68 Data Models"');
    }
  }
  book = { slug, title: bookTitle, short, about, file, pageOffset, readUpTo, chapters: chapters.map((c, i) => c ?? { n: i + 1 }) };
}
const workerName = flags["worker-name"] ?? await ask("Name of the Cloudflare Worker", "daily-learnings");

const config = {
  learner, timezone, language, level, goals, topics: { focus, avoid: [] }, daily: DEFAULT_DAILY,
  repos: repos.map((repo) => ({ repo, about: "" })), books: book ? [book] : [], notes: "", quizModel: "claude-opus-5-5", quizBudgetUsd: 3,
};
const errors = configErrors(config);
if (!/^[a-z0-9-]{1,63}$/.test(workerName)) errors.push("worker name: lowercase letters, digits and dashes");
if (errors.length) { console.error(`Nothing written:\n- ${errors.join("\n- ")}`); process.exit(1); }

const wipe = !flags["keep-content"];
if (wipe && !flags.yes) {
  const ok = await ask("This deletes the existing quizzes, lessons and Cloudflare ids from this copy. Continue? (yes/no)", "no");
  if (ok.toLowerCase() !== "yes") { console.log("Stopped, nothing written."); process.exit(1); }
}
const inGit = (() => { try { execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, stdio: "ignore" }); return true; } catch { return false; } })();
const track = inGit && !flags["no-track"] && (flags.yes || !rl ||
  (await ask("Add learnings.config.json and wrangler.jsonc to git (git add -f) so your copy can commit them? Say no in a clone you send pull requests from (yes/no)", "yes")).toLowerCase() === "yes");
rl?.close();

writeFileSync(CONFIG_URL, `${JSON.stringify(config, null, 2)}\n`);
console.log("wrote learnings.config.json (add a short `about` per repo: it helps Claude pick good topics)");
if (book && !existsSync(bookFile(book))) console.log(`put the PDF of "${book.title}" at ${bookFile(book)} (or fix books[0].file), and raise readUpTo as you read`);

const wranglerUrl = new URL("wrangler.jsonc", root);
if (wipe || !existsSync(wranglerUrl)) {
  writeFileSync(wranglerUrl, readFileSync(new URL("wrangler.dist.jsonc", root), "utf8").replace(/"name": "[^"]*"/, `"name": "${workerName}"`));
  console.log("wrote wrangler.jsonc from wrangler.dist.jsonc");
}
if (wipe) {
  const quizzes = new URL("public/quizzes/", root);
  for (const f of readdirSync(quizzes)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) rmSync(new URL(f, quizzes));
  writeFileSync(new URL("index.json", quizzes), `${JSON.stringify({ days: [] }, null, 1)}\n`);
  writeFileSync(new URL("public/concepts.json", root), `${JSON.stringify({ concepts: [], paths: [] }, null, 1)}\n`);
  console.log("cleared public/quizzes/ and public/concepts.json");
}
if (track) {
  execFileSync("git", ["add", "-f", "learnings.config.json", "wrangler.jsonc"], { cwd: root, stdio: "inherit" });
  console.log("added learnings.config.json and wrangler.jsonc to git: commit them with your copy");
} else if (inGit) console.log("learnings.config.json and wrangler.jsonc stay out of git (they are in .gitignore)");
console.log("Next: follow SETUP.md (Cloudflare Access, KV, secrets, and the daily workflow).");
