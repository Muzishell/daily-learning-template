// Helpers for the daily generator (.github/workflows/daily-quiz.yml). Each command does one step:
//   node scripts/daily.mjs status   prints date=YYYY-MM-DD and exists=true|false (for $GITHUB_OUTPUT)
//   node scripts/daily.mjs fetch    clones every repo of learnings.config.json into sources/<owner>/<name>, and
//                                   checks that each book's PDF is there (a book kept in a GitHub repo is fetched
//                                   with a sparse clone of that one file)
//   node scripts/daily.mjs prompt   prints the instructions given to Claude Code
//   node scripts/daily.mjs guard    fails unless today's quiz exists and only quiz content changed
// The GitHub token (REPOS_TOKEN) is only read by `fetch`, and only through git's environment, so it is
// never written to .git/config and Claude never sees it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { bookName, bookPdf, readConfig, todayIn } from "./config.mjs";

const root = new URL("../", import.meta.url);
const config = readConfig();
const date = process.env.QUIZ_DATE || todayIn(config.timezone);
const quizFile = `public/quizzes/${date}.json`;
const git = (args, opts = {}) => execFileSync("git", args, { cwd: root, encoding: "utf8", ...opts });

const commands = {
  status() {
    console.log(`date=${date}`);
    console.log(`exists=${existsSync(new URL(quizFile, root))}`);
  },

  fetch() {
    const token = process.env.REPOS_TOKEN;
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    delete env.REPOS_TOKEN;
    if (token) Object.assign(env, {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    });
    const failed = [];
    for (const { repo } of config.repos) {
      const dest = new URL(`sources/${repo}/`, root);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(new URL("..", dest), { recursive: true });
      try {
        git(["clone", "--quiet", "--depth=200", "--no-tags", `https://github.com/${repo}.git`, `sources/${repo}`], { env, stdio: ["ignore", "inherit", "pipe"] });
        console.log(`fetched ${repo}`);
      } catch {
        failed.push(repo);
        console.error(`could not clone ${repo}: check the name, and that REPOS_TOKEN can read it (Contents: read-only)`);
      }
    }
    // Books: a local PDF must already be there; one kept in a GitHub repo is fetched alone (sparse, no history),
    // unless that repo is also in "repos" and so already cloned in full.
    const books = [];
    for (const b of config.books) {
      if (b.repo != null && !config.repos.some((r) => r.repo === b.repo)) {
        const dest = `sources/${b.repo}`;
        rmSync(new URL(`${dest}/`, root), { recursive: true, force: true });
        mkdirSync(new URL(`${dest}/../`, root), { recursive: true });
        try {
          const opts = { env, stdio: ["ignore", "inherit", "pipe"] };
          git(["clone", "--quiet", "--depth=1", "--filter=blob:none", "--no-checkout", "--no-tags", `https://github.com/${b.repo}.git`, dest], opts);
          git(["-C", dest, "sparse-checkout", "set", "--no-cone", `/${b.path}`], opts);
          git(["-C", dest, "checkout", "--quiet"], opts);
        } catch {
          console.error(`could not fetch the book ${b.slug} from ${b.repo}: check the name, and that REPOS_TOKEN can read it (Contents: read-only)`);
        }
      }
      if (existsSync(bookPdf(b))) { books.push(b.slug); console.log(`book ${b.slug}: ${bookPdf(b)}`); }
      else console.error(`book ${b.slug}: no PDF at ${bookPdf(b)}${b.file != null ? ` (books[].file is relative to sources/books/)` : ""}`);
    }
    if (failed.length === config.repos.length && !books.length) process.exit(1); // nothing to write about
  },

  prompt() {
    const quizzes = JSON.parse(readFileSync(new URL("public/quizzes/index.json", root), "utf8")).days;
    const repos = config.repos.map((r) => [
      `- ${r.repo}: cloned read-only at sources/${r.repo}${r.about ? `. ${r.about}` : ""}`,
      r.level ? `  Level for this repo: ${r.level}.` : "",
      r.paths?.length ? `  Focus on: ${r.paths.join(", ")}.` : "",
      r.ignore?.length ? `  Never quiz on: ${r.ignore.join(", ")}.` : "",
    ].filter(Boolean).join("\n")).join("\n");
    // Books: only what is listed and whose PDF is there (fetch reports the others), and only the pages already read.
    const books = config.books.filter((b) => existsSync(bookPdf(b))).map((b) => {
      const offset = b.pageOffset ?? 0;
      const read = b.chapters.filter((c) => c.pages[0] <= b.readUpTo);
      const pdf = relative(fileURLToPath(root), bookPdf(b));
      return [
        `- ${b.title} (slug "${b.slug}", named "${bookName(b)}" in quizzes and lessons)${b.about ? `. ${b.about}` : ""}`,
        `  PDF: ${pdf.startsWith("..") ? bookPdf(b) : pdf}. PDF page = printed page + ${offset}.`,
        b.readUpTo
          ? `  ${config.learner} has read up to printed page ${b.readUpTo} (up to PDF page ${b.readUpTo + offset}). Never ask about anything after it.`
          : `  ${config.learner} has not started it yet: no question on it today.`,
        read.length ? `  Chapters read (printed pages): ${read.map((c) => `${c.n}. ${c.title} (${c.pages[0]}-${Math.min(c.pages[1], b.readUpTo)}${c.pages[1] > b.readUpTo ? ", in progress" : ""})`).join("; ")}.` : "",
        b.focusChapters?.length ? `  Come back often to chapters ${b.focusChapters.join(", ")}.` : "",
      ].filter(Boolean).join("\n");
    }).join("\n");
    const { modes, buildPerWeek, bookPerWeek } = config.daily;
    const bookDays = books && bookPerWeek
      ? `On about ${bookPerWeek} day${bookPerWeek > 1 ? "s" : ""} a week${bookPerWeek === 7 ? " (so today)" : ""}, add one more question in the topic mode about a book below (look at the dates of earlier book questions, the ones with a "book:" source, to keep that pace).`
      : "";
    const list = (xs) => xs.map((x) => `- ${x}`).join("\n");
    console.log(`Write today's quiz for ${config.learner}'s quiz site, in this repository.

Today is ${date} (${config.timezone}). Write public/quizzes/${date}.json and add it to public/quizzes/index.json.
${quizzes.length ? `There are ${quizzes.length} earlier quiz files: read them first so you never repeat a question.` : "This is the first quiz: also start public/concepts.json with a lesson for each concept the questions use."}

Follow the "Writing the daily quiz" section of CLAUDE.md and the content format in README.md exactly.
Write the quiz content in ${config.language}.

Today's questions, one per entry (from "daily" in learnings.config.json): ${modes.join(", ")}.
${buildPerWeek ? `On about ${buildPerWeek} day${buildPerWeek > 1 ? "s" : ""} a week, add one more question in the build mode (look at the dates of earlier build questions to keep that pace).` : "No extra build question."}${bookDays ? `\n${bookDays}` : ""}
${config.level ? `Level: ${config.level}. Pitch the questions at that level, unless a repo below says otherwise.\n` : ""}${config.goals.length ? `\n${config.learner}'s learning goals (pick topics that move them forward):\n${list(config.goals)}\n` : ""}${config.topics.focus.length ? `\nTopics to come back to often, even when no repo uses them (a topic question can be about one of them):\n${list(config.topics.focus)}\n` : ""}${config.topics.avoid.length ? `\nTopics to avoid:\n${list(config.topics.avoid)}\n` : ""}
${repos ? `The source repositories, each a shallow clone of its default branch (git log works on recent history):
${repos}
` : ""}${books ? `${repos ? "\n" : ""}The books ${config.learner} is reading:
${books}
` : ""}${config.notes ? `\nNotes from ${config.learner}: ${config.notes}\n` : ""}${repos ? `
Quote code with paths relative to each repository (not with the sources/ prefix), and name the repository and its
commit (git -C sources/<owner>/<name> rev-parse --short HEAD) in "sources".
` : ""}${books ? `
For a book question, read the pages with the Read tool (its "pages" option, PDF page numbers, at most 20 pages a
call) and ask about what the book says in them, with the book's own examples, and link it to ${config.learner}'s projects
when it fits. Set "project" to the book's name above, and name the printed pages in "sources" as "book:<slug> p.<first>-<last>"
(for example "book:${config.books[0].slug} p.12-14"). Quote the book briefly, never whole pages.
A concept the book explains gets a lesson in public/concepts.json like any other, built from the pages read: the
book's explanation and examples, then where it shows up in ${config.learner}'s repos (quote that code) when it does.
Put the book's name in its "projects" (with the repos it links to) and its pages in "sources" in the same "book:" form.
` : ""}
Run \`npm run check\` and fix the quiz until it passes. Only change public/quizzes/ and public/concepts.json.
Do not commit or push: the workflow checks your files and commits them.
If you cannot write a quiz that passes, leave the repository unchanged and explain why.`);
  },

  guard() {
    const changed = git(["status", "--porcelain", "--untracked-files=all"]).split("\n").filter(Boolean).map((l) => l.slice(3));
    const outside = changed.filter((f) => !f.startsWith("public/quizzes/") && f !== "public/concepts.json");
    if (outside.length) { console.error(`The generator changed files outside quiz content:\n${outside.join("\n")}`); process.exit(1); }
    if (!existsSync(new URL(quizFile, root))) { console.error(`No ${quizFile} was written.`); process.exit(1); }
    const title = JSON.parse(readFileSync(new URL("public/quizzes/index.json", root), "utf8")).days.find((d) => d.date === date)?.title;
    if (!title) { console.error(`${date} is missing from public/quizzes/index.json.`); process.exit(1); }
    console.log(`title=${title.replace(/[\r\n]/g, " ")}`);
  },
};

const cmd = commands[process.argv[2]];
if (!cmd) { console.error("usage: node scripts/daily.mjs status|fetch|prompt|guard"); process.exit(2); }
cmd();
