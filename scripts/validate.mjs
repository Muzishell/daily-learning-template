// Checks every quiz file listed in public/quizzes/index.json. Run: node scripts/validate.mjs
// Used before each commit, and by the daily generator so a malformed quiz never ships.
import { readFileSync } from "node:fs";
import { BOOK_SOURCE_RE, checkedConfigUrl, readConfig } from "./config.mjs";

const dir = new URL("../public/quizzes/", import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);
const MODES = new Set(["topic", "code", "architecture", "build"]);
// The newest day must hold the mix of learnings.config.json ("daily.modes"). Older days were written under
// whatever the config said then, so they are not held to today's mix.
const { daily, books } = readConfig(checkedConfigUrl());
const TYPES = new Set(["choice", "open", "spot", "order", "fill", "challenge"]);
const ids = new Set();

/** A "book:<slug> p.<first>-<last>" source: well formed, and within what has been read. A lesson may outlive the book
 * in the config (it stays on the site), so an unknown book is only an error for the newest quiz. */
function bookSource(at, src, { lesson = false, newest = false } = {}) {
  if (typeof src !== "string" || !src.startsWith("book:")) return;
  const m = src.match(BOOK_SOURCE_RE);
  if (!m) return fail(at, `book source "${src}" must look like "book:<slug> p.<first>-<last>"`);
  if (!lesson && !newest) return;
  const book = books.find((b) => b.slug === m[1]), last = Number(m[3] ?? m[2]);
  if (last < Number(m[2])) fail(at, `book source "${src}": pages are backwards`);
  else if (!book) { if (newest) fail(at, `book source "${src}": no book "${m[1]}" in learnings.config.json`); }
  else if (last > book.readUpTo) fail(at, `book source "${src}": page ${last} is after readUpTo (${book.readUpTo})`);
}

// Concept lessons: public/concepts.json
const conceptSlugs = new Set();
const lib = JSON.parse(readFileSync(new URL("../concepts.json", dir), "utf8"));
for (const c of lib.concepts ?? []) {
  const at = `concepts.json#${c.slug}`;
  if (c.keyPoints && (!Array.isArray(c.keyPoints) || c.keyPoints.some((k) => typeof k !== "string" || !k.trim()))) fail(at, "keyPoints must be a list of non-empty strings");
  if (!/^[a-z0-9-]+$/.test(c.slug || "")) fail(at, "slug must be kebab-case");
  if (conceptSlugs.has(c.slug)) fail(at, "duplicate slug");
  conceptSlugs.add(c.slug);
  for (const k of ["title", "summary"]) if (!c[k]) fail(at, `missing ${k}`);
  if (!Array.isArray(c.sections) || !c.sections.length) fail(at, "sections must be a non-empty array");
  for (const sec of c.sections ?? []) if (!sec.heading || (!sec.body && !sec.code)) fail(at, "each section needs a heading and a body or code");
  if (c.checks) checkParts(`${at} checks`, c.checks);
  for (const src of c.sources ?? []) bookSource(at, src, { lesson: true });
}
for (const c of lib.concepts ?? []) for (const r of c.related ?? []) if (!conceptSlugs.has(r)) fail(`concepts.json#${c.slug}`, `related concept ${r} does not exist`);

for (const path of lib.paths ?? []) {
  const at = `concepts.json path ${path.slug}`;
  if (!path.slug || !path.title || !path.summary) fail(at, "paths need slug, title and summary");
  if (!Array.isArray(path.steps) || path.steps.length < 2) fail(at, "paths need at least 2 steps");
  for (const st of path.steps ?? []) {
    if (!conceptSlugs.has(st)) fail(at, `unknown step ${st}`);
    else if (!lib.concepts.find((c) => c.slug === st)?.checks?.length) fail(at, `step ${st} has no checks, so it could never be completed`);
  }
}

const index = read("index.json");
if (!Array.isArray(index.days)) fail("index.json", "days must be an array (empty on a fresh copy)");
const newest = [...(index.days ?? [])].map((d) => d.date).sort().at(-1);
for (const day of index.days ?? []) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) fail("index.json", `bad date ${day.date}`);
  let quiz;
  try { quiz = read(day.file); } catch (e) { fail(day.file, `cannot read: ${e.message}`); continue; }
  if (quiz.date !== day.date) fail(day.file, `date ${quiz.date} does not match index ${day.date}`);
  const modes = [];
  for (const [qi, q] of (quiz.questions ?? []).entries()) {
    const at = `${day.file}#${q.id ?? qi}`;
    if (!q.id) fail(at, "missing id");
    else if (ids.has(q.id)) fail(at, "duplicate id");
    else ids.add(q.id);
    for (const c of q.concepts ?? []) if (!conceptSlugs.has(c)) fail(at, `unknown concept ${c}`);
    for (const [pi, p] of (q.parts ?? []).entries()) if (p.hint != null && typeof p.hint !== "string") fail(`${at} part ${pi}`, "hint must be a string");
    if (!MODES.has(q.mode)) fail(at, `mode must be one of ${[...MODES]}`);
    modes.push(q.mode);
    for (const k of ["project", "title", "prompt"]) if (typeof q[k] !== "string" || !q[k]) fail(at, `missing ${k}`);
    if (q.mode === "code" && !q.code?.source && !q.parts?.some((p) => p.code?.source)) fail(at, "code questions need code (on the question or on a part)");
    if (q.mode === "architecture" && !q.diagram && !q.code) fail(at, "architecture questions need a diagram or code");
    if (q.mode === "architecture" && (q.parts?.length ?? 0) < 2) fail(at, "architecture questions need a diagnose part and a fix part");
    if (!Array.isArray(q.parts) || !q.parts.length) { fail(at, "parts must be a non-empty array"); continue; }
    if (q.mode === "build" && !q.parts.some((p) => p.type === "challenge")) fail(at, "build questions need a challenge part");
    checkParts(at, q.parts);
    for (const [vi, v] of (q.variants ?? []).entries()) {
      if (!Array.isArray(v.parts) || !v.parts.length) fail(`${at} variant ${vi}`, "variants need parts");
      else checkParts(`${at} variant ${vi}`, v.parts);
    }
  }
  // Book sources ("book:<slug> p.<first>-<last>"): well formed on every day; on the newest one, about a listed book
  // and within what has been read (readUpTo moves on, so older days are not held to it).
  for (const [qi, q] of (quiz.questions ?? []).entries()) for (const src of q.sources ?? []) bookSource(`${day.file}#${q.id ?? qi}`, src, { newest: day.date === newest });
  if (day.date === newest) {
    for (const m of new Set(daily.modes)) {
      const want = daily.modes.filter((x) => x === m).length, got = modes.filter((x) => x === m).length;
      if (got < want) fail(day.file, `${want} ${m} question${want > 1 ? "s" : ""} expected (daily.modes in learnings.config.json), found ${got}`);
    }
  }
}

function checkParts(at, parts) {
  for (const [pi, p] of parts.entries()) {
    const pat = `${at} part ${pi}`;
    const type = p.type || (p.choices ? "choice" : "open");
    if (!TYPES.has(type)) { fail(pat, `unknown type ${type}`); continue; }
    const needs = (keys) => { for (const k of keys) if (p[k] == null || p[k] === "") fail(pat, `${type} parts need ${k}`); };
    if (type === "choice") {
      needs(["choices", "explanation"]);
      if (!Array.isArray(p.choices) || p.choices.length < 2) fail(pat, "need at least 2 choices");
      else if (!Number.isInteger(p.answer) || p.answer < 0 || p.answer >= p.choices.length) fail(pat, "answer must index a choice");
      else {
        // The right answer must not stand out by length: "pick the longest" would beat the question.
        const len = p.choices.map((c) => String(c).length);
        const longestWrong = Math.max(...len.filter((_, i) => i !== p.answer));
        if (len[p.answer] > 1.25 * longestWrong) fail(pat, `the right choice is ${len[p.answer]} chars, the longest wrong one ${longestWrong}: trim it (move the reasoning to the explanation) or write fuller distractors`);
      }
    } else if (type === "open") needs(["modelAnswer"]);
    else if (type === "spot") {
      needs(["code", "lines", "explanation"]);
      if (p.code?.source) {
        const start = p.code.startLine ?? 1, end = start + p.code.source.replace(/\n$/, "").split("\n").length - 1;
        for (const n of p.lines ?? []) if (n < start || n > end) fail(pat, `line ${n} is outside the snippet (${start}-${end})`);
      }
    } else if (type === "order") {
      needs(["items", "explanation"]);
      if (!Array.isArray(p.items) || p.items.length < 3) fail(pat, "order parts need at least 3 items");
    } else if (type === "fill") {
      needs(["code", "blanks", "explanation"]);
      const markers = [...(p.code?.source ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      if (markers.length !== (p.blanks ?? []).length) fail(pat, `${markers.length} {{n}} markers but ${(p.blanks ?? []).length} blanks`);
      for (const [bi, b] of (p.blanks ?? []).entries()) if (!Array.isArray(b) || !b.length) fail(pat, `blank ${bi} needs accepted answers`);
    } else if (type === "challenge") needs(["starter", "tests", "solution", "explanation"]);
  }
}

if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
console.log(`OK: ${index.days.length} day(s), ${ids.size} question(s), ${conceptSlugs.size} concept(s).`);
