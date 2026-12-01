// Checks the format of learnings.config.json, before anything reads it. Run: npm run check-config
// Says where a JSON syntax error is (line, column, likely cause), names fields that are unknown or in the wrong
// place, checks every value, then notes what is worth knowing (a book's PDF missing on this machine, how far
// the quizzes go in each book). A fresh copy of the template, with no config yet, checks the blank model.
import { existsSync, readFileSync } from "node:fs";
import { bookPdf, checkedConfigUrl, configErrors, parseConfig } from "./config.mjs";

const url = checkedConfigUrl();
const name = url.pathname.split("/").pop();
let config;
try { config = parseConfig(readFileSync(url, "utf8"), name); } catch (e) { console.error(e.message); process.exit(1); }

const errors = configErrors(config);
if (errors.length) {
  console.error(`${name}: ${errors.length} problem${errors.length > 1 ? "s" : ""}\n- ${errors.join("\n- ")}\nSee the fields in SETUP.md.`);
  process.exit(1);
}

const notes = [];
for (const b of config.books ?? []) {
  const read = (b.chapters ?? []).filter((c) => c.pages[0] <= b.readUpTo).map((c) => c.n);
  notes.push(`book ${b.slug}: quizzed up to printed page ${b.readUpTo}${read.length ? ` (chapters ${read.join(", ")})` : ", nothing yet"}`);
  // Only a warning: the daily Action has no local PDFs (sources/ is not committed), it fetches books kept in a repo.
  if (b.file != null && !existsSync(bookPdf(b))) notes.push(`book ${b.slug}: no PDF at ${bookPdf(b)} on this machine (books[].file is relative to sources/books/)`);
}
console.log(`OK: ${name}, ${config.repos?.length ?? 0} repo(s), ${config.books?.length ?? 0} book(s).${notes.map((n) => `\n  ${n}`).join("")}`);
