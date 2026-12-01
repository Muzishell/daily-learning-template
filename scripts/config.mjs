// Reads and checks learnings.config.json: who the quizzes are for and which repos they are about.
// Shared by validate.mjs, setup.mjs and the daily generator (scripts/daily.mjs).
// learnings.config.json is your own copy (gitignored in the template, made by `npm run setup` from
// learnings.config.dist.json); the .dist file is the blank model that the template commits.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Everything the generator reads lives under sources/ (gitignored): repositories/ are clones, books/ your PDFs. */
export const SOURCES_DIR = fileURLToPath(new URL("../sources/", import.meta.url));
export const BOOKS_DIR = join(SOURCES_DIR, "books");
export const CONFIG_URL = new URL("../learnings.config.json", import.meta.url);
export const DIST_CONFIG_URL = new URL("../learnings.config.dist.json", import.meta.url);
/** The config the checks run against: yours when it exists, else the blank model (a fresh clone of the template). */
export const checkedConfigUrl = () => (existsSync(CONFIG_URL) ? CONFIG_URL : DIST_CONFIG_URL);
export const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
export const LEVELS = ["beginner", "intermediate", "advanced"];
export const DAILY_MODES = ["topic", "code", "architecture", "build"];
/** What a day's quiz holds when the config says nothing: one question per mode, a coding challenge twice a week,
 * and (when books are listed) a question on a book three days a week. */
export const DEFAULT_DAILY = { modes: ["topic", "code", "architecture"], buildPerWeek: 2, bookPerWeek: 3 };
/** How a quiz names a book in "sources": `book:<slug> p.<first>-<last>`, in printed pages (as in the config). */
export const BOOK_SOURCE_RE = /^book:([a-z0-9]+(?:-[a-z0-9]+)*) p\.(\d+)(?:-(\d+))?$/;

const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim());
const text = (v) => typeof v === "string" && v.trim() !== "";
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PDF_RE = /\.pdf$/i;

/** The local PDF of a book: `file` is relative to sources/books/, or absolute. */
export const bookFile = (b, booksDir = BOOKS_DIR) => (isAbsolute(b.file) ? b.file : join(booksDir, b.file));
/** The name a book goes by in quizzes and lessons ("project", tags): `short`, else the title. */
export const bookName = (b) => b.short?.trim() || b.title;
/** A short name made from a title: the initials of "Designing Data-Intensive Applications (Kleppmann)" are "DDIA". */
export const shortName = (title) => {
  const words = title.replace(/\(.*?\)/g, "").split(/[\s-]+/).filter((w) => /^\p{Lu}/u.test(w));
  return words.length >= 2 ? words.map((w) => w[0]).join("") : title.slice(0, 24).trim();
};
/** Where the generator finds a book's PDF: its local file, or `path` inside the clone of `repo` (sources/<repo>/). */
export const bookPdf = (b) => (b.file != null ? bookFile(b) : join(SOURCES_DIR, b.repo, b.path));

// The fields each part of the config may hold. Anything else is a typo or a field in the wrong place (it would be
// silently ignored), except names starting with "_", free for your own notes since JSON has no comments.
export const KNOWN_KEYS = {
  "": ["learner", "timezone", "language", "level", "goals", "topics", "daily", "repos", "books", "notes", "quizModel", "quizBudgetUsd"],
  topics: ["focus", "avoid"],
  daily: ["modes", "buildPerWeek", "bookPerWeek"],
  "repos[]": ["repo", "about", "level", "paths", "ignore"],
  "books[]": ["slug", "title", "short", "about", "file", "repo", "path", "pageOffset", "readUpTo", "chapters", "focusChapters"],
  "books[].chapters[]": ["n", "title", "pages"],
};
const WHERE = { "": "at the top level", topics: "in topics", daily: "in daily", "repos[]": "in a repo (repos[])", "books[]": "in a book (books[])", "books[].chapters[]": "in a chapter (books[].chapters[])" };

/** Edit distance, to suggest the field a typo meant. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Fields that are not part of the config at `kind` ("" for the top level), each saying where it belongs if it is known elsewhere. */
function unknownKeys(obj, kind, at) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  return Object.keys(obj).filter((k) => !k.startsWith("_") && !KNOWN_KEYS[kind].includes(k)).map((k) => {
    const home = Object.keys(KNOWN_KEYS).find((other) => other !== kind && KNOWN_KEYS[other].includes(k));
    const near = KNOWN_KEYS[kind].find((known) => distance(k.toLowerCase(), known.toLowerCase()) <= 2);
    const why = near ? `. Did you mean "${near}"?` : home ? `. It belongs ${WHERE[home]}` : '. Start its name with "_" if it is a note of your own';
    return `${at ? `${at}.` : ""}${k}: unknown field ${WHERE[kind]}${why}`;
  });
}

function bookErrors(b, i) {
  const at = `books[${i}]`;
  if (!b || typeof b !== "object" || Array.isArray(b)) return [`${at} must be an object`];
  const errors = unknownKeys(b, "books[]", at);
  for (const [j, ch] of (Array.isArray(b.chapters) ? b.chapters : []).entries()) errors.push(...unknownKeys(ch, "books[].chapters[]", `${at}.chapters[${j}]`));
  if (!SLUG_RE.test(b.slug ?? "")) errors.push(`${at}.slug must be kebab-case, for example "ddia"`);
  if (!text(b.title)) errors.push(`${at}.title is required`);
  if (b.short != null && !(text(b.short) && b.short.length <= 24)) errors.push(`${at}.short: a short name for tags, 24 characters at most (for example "DDIA")`);
  if (b.about != null && typeof b.about !== "string") errors.push(`${at}.about must be a string`);
  // Where the PDF comes from: a local file, or a file in a (private) GitHub repo for the daily Action. Not both.
  const local = b.file != null, remote = b.repo != null || b.path != null;
  if (local === remote) errors.push(`${at}: give either "file" (a local PDF) or "repo" + "path" (a PDF in a GitHub repo), not both`);
  else if (local) { if (!text(b.file) || !PDF_RE.test(b.file)) errors.push(`${at}.file must be the path of a .pdf, relative to sources/books/ or absolute`); }
  else {
    if (!REPO_RE.test(b.repo ?? "")) errors.push(`${at}.repo must look like owner/name`);
    if (!text(b.path) || !PDF_RE.test(b.path) || isAbsolute(b.path) || b.path.split("/").includes("..")) errors.push(`${at}.path must be the path of a .pdf inside that repo, for example "books/ddia.pdf"`);
  }
  if (b.pageOffset != null && !Number.isInteger(b.pageOffset)) errors.push(`${at}.pageOffset must be a whole number (PDF page = printed page + pageOffset)`);
  if (!(Number.isInteger(b.readUpTo) && b.readUpTo >= 0)) errors.push(`${at}.readUpTo: the last printed page you have read (0 if none yet)`);
  // Chapters, in printed pages: whole numbers, in order and without overlap, so "what is read" is never ambiguous.
  const chapters = Array.isArray(b.chapters) ? b.chapters : [];
  if (!chapters.length) errors.push(`${at}.chapters: list them as [{ "n": 1, "title": "…", "pages": [first, last] }]`);
  const seen = new Set();
  let prev = null;
  for (const [j, ch] of chapters.entries()) {
    const cat = `${at}.chapters[${j}]`;
    const p = ch?.pages;
    if (!(Number.isInteger(ch?.n) && ch.n >= 1)) { errors.push(`${cat}.n must be a chapter number from 1`); continue; }
    if (seen.has(ch.n)) { errors.push(`${cat}: chapter ${ch.n} is listed twice`); continue; }
    seen.add(ch.n);
    if (!text(ch.title)) errors.push(`${cat}.title is required`);
    if (!(Array.isArray(p) && p.length === 2 && p.every(Number.isInteger) && p[0] >= 1 && p[0] <= p[1])) { errors.push(`${cat}.pages must be [first, last] printed pages, first <= last`); continue; }
    if (prev && (ch.n < prev.n || p[0] <= prev.pages[1])) errors.push(`${cat}: chapters must be in order and must not overlap (chapter ${prev.n} ends at page ${prev.pages[1]})`);
    else if (Number.isInteger(b.pageOffset) && p[0] + b.pageOffset < 1) errors.push(`${cat}: page ${p[0]} + pageOffset ${b.pageOffset} is before the first page of the PDF`);
    prev = ch;
  }
  if (b.focusChapters != null) {
    if (!(Array.isArray(b.focusChapters) && b.focusChapters.length && b.focusChapters.every(Number.isInteger))) errors.push(`${at}.focusChapters must be a list of chapter numbers`);
    else for (const n of b.focusChapters) {
      const ch = chapters.find((c) => c?.n === n);
      if (!ch) errors.push(`${at}.focusChapters: there is no chapter ${n}`);
      else if (Number.isInteger(b.readUpTo) && Array.isArray(ch.pages) && ch.pages[0] > b.readUpTo) errors.push(`${at}.focusChapters: chapter ${n} starts at page ${ch.pages[0]}, after readUpTo (${b.readUpTo}). Read it first, or raise readUpTo`);
    }
  }
  return errors;
}

/** A list of problems with the config, empty when it is fine. */
export function configErrors(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return ["the config must be a JSON object: { \"learner\": …, … }"];
  const errors = unknownKeys(c, "", "");
  errors.push(...unknownKeys(c.topics, "topics", "topics"), ...unknownKeys(c.daily, "daily", "daily"));
  for (const [i, r] of (Array.isArray(c.repos) ? c.repos : []).entries()) errors.push(...unknownKeys(r, "repos[]", `repos[${i}]`));
  if (typeof c.learner !== "string" || !c.learner.trim()) errors.push("learner: your name, as the quizzes should address you");
  try { new Intl.DateTimeFormat("en", { timeZone: c.timezone }); } catch { errors.push(`timezone: "${c.timezone}" is not an IANA time zone (for example Europe/Paris)`); }
  if (typeof c.timezone !== "string") errors.push("timezone is required");
  // Something to quiz on: at least one repository or one book (a book can replace the repos).
  if (c.repos != null && !Array.isArray(c.repos)) errors.push('repos must be a list: [{ "repo": "owner/name" }]');
  if (c.books != null && !Array.isArray(c.books)) errors.push('books must be a list: [{ "slug": "…", "title": "…", "file": "…" }]');
  else if (!(Array.isArray(c.repos) && c.repos.length) && !c.books?.length) errors.push("repos: list at least one repository, or one book in books");
  const slugs = new Set();
  for (const [i, b] of (Array.isArray(c.books) ? c.books : []).entries()) {
    errors.push(...bookErrors(b, i));
    if (slugs.has(b?.slug)) errors.push(`books[${i}].slug "${b.slug}" is used twice`);
    slugs.add(b?.slug);
  }
  for (const [i, r] of (Array.isArray(c.repos) ? c.repos : []).entries()) {
    if (!REPO_RE.test(r?.repo ?? "")) errors.push(`repos[${i}].repo must look like owner/name`);
    if (r?.about != null && typeof r.about !== "string") errors.push(`repos[${i}].about must be a string`);
    if (r?.level != null && !LEVELS.includes(r.level)) errors.push(`repos[${i}].level must be one of ${LEVELS.join(", ")}`);
    for (const k of ["paths", "ignore"]) if (r?.[k] != null && !strings(r[k])) errors.push(`repos[${i}].${k} must be a list of folder or file paths`);
  }
  if (c.level != null && !LEVELS.includes(c.level)) errors.push(`level must be one of ${LEVELS.join(", ")}`);
  if (c.goals != null && !strings(c.goals)) errors.push("goals must be a list of sentences");
  if (c.topics != null) {
    if (typeof c.topics !== "object" || Array.isArray(c.topics)) errors.push('topics must look like { "focus": [], "avoid": [] }');
    else for (const k of ["focus", "avoid"]) if (c.topics[k] != null && !strings(c.topics[k])) errors.push(`topics.${k} must be a list of topics`);
  }
  if (c.daily != null) {
    const d = c.daily;
    if (typeof d !== "object" || Array.isArray(d)) errors.push('daily must look like { "modes": ["topic", "code", "architecture"], "buildPerWeek": 2 }');
    else {
      if (d.modes != null && !(Array.isArray(d.modes) && d.modes.length >= 1 && d.modes.length <= 8 && d.modes.every((m) => DAILY_MODES.includes(m))))
        errors.push(`daily.modes: 1 to 8 modes, one per question, each one of ${DAILY_MODES.join(", ")}`);
      for (const k of ["buildPerWeek", "bookPerWeek"]) if (d[k] != null && !(Number.isInteger(d[k]) && d[k] >= 0 && d[k] <= 7)) errors.push(`daily.${k} must be a whole number from 0 to 7`);
    }
  }
  for (const k of ["language", "notes", "quizModel"]) if (c[k] != null && typeof c[k] !== "string") errors.push(`${k} must be a string`);
  if (c.quizBudgetUsd != null && !(typeof c.quizBudgetUsd === "number" && c.quizBudgetUsd > 0)) errors.push("quizBudgetUsd must be a positive number of dollars");
  return errors;
}

/** JSON.parse, but a syntax error says where (line, column, the lines around it) and what usually causes it. */
export function parseConfig(text, name = "learnings.config.json") {
  try { return JSON.parse(text); } catch (e) {
    const msg = e.message.replace(/ in JSON at position \d+.*$|, ".*" is not valid JSON$/s, "");
    let pos = Number(e.message.match(/at position (\d+)/)?.[1] ?? NaN);
    if (Number.isNaN(pos)) { const m = /,(\s*)[\]}]/.exec(text); pos = m ? m.index + 1 + m[1].length : NaN; }
    if (Number.isNaN(pos)) throw new Error(`${name} is not valid JSON: ${msg}`);
    const before = text.slice(0, pos).split("\n"), line = before.length, col = before.at(-1).length + 1;
    const lines = text.split("\n"), width = String(line).length;
    const context = lines.slice(Math.max(0, line - 3), line).map((l, i) => `  ${String(line - Math.min(2, line - 1) + i).padStart(width)} | ${l}`);
    const hint =
      /Expected ',' or '[}\]]' after/.test(msg) && /^\s*\/[/*]/.test(text.slice(pos)) ? 'JSON has no comments: write a note as a field whose name starts with "_" ("_note": "…")'
      : /Expected ',' or '[}\]]' after/.test(msg) ? "A comma is missing at the end of the line before, or a field sits after the } or ] that should hold it"
      : /Expected double-quoted property name|Unexpected token '[\]}]'/.test(msg) ? "A comma too many before } or ] (JSON allows no trailing comma)"
      : /Unexpected token '\/'/.test(msg) ? 'JSON has no comments: write a note as a field whose name starts with "_" ("_note": "…")'
      : /Unterminated string|Bad control character/.test(msg) ? 'A string is not closed: check the quotes (a " inside a text is written \\")'
      : "";
    throw new Error([`${name}, line ${line}, column ${col}: ${msg}`, ...context, `  ${" ".repeat(width)} | ${" ".repeat(col - 1)}^`, ...(hint ? [`Hint: ${hint}.`] : [])].join("\n"));
  }
}

export function readConfig(url = CONFIG_URL) {
  if (!existsSync(url)) throw new Error(`${url.pathname.split("/").pop()} is missing: run \`npm run setup\` (it starts from learnings.config.dist.json, see SETUP.md)`);
  const c = parseConfig(readFileSync(url, "utf8"), url.pathname.split("/").pop());
  const errors = configErrors(c);
  if (errors.length) throw new Error(`${url.pathname.split("/").pop()}:\n- ${errors.join("\n- ")}`);
  return {
    language: "English", notes: "", quizModel: "claude-opus-5-5", quizBudgetUsd: 3, goals: [], repos: [], books: [], ...c,
    topics: { focus: [], avoid: [], ...c.topics },
    daily: { ...DEFAULT_DAILY, ...c.daily },
  };
}

/** YYYY-MM-DD in the learner's time zone. */
export const todayIn = (timeZone, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
