// Runs every challenge's reference solution against its tests (and checks the starter does NOT pass).
// Same harness as public/js/editor.js, run in Node. Part of `npm run check`.
import { readFileSync } from "node:fs";

const dir = new URL("../public/quizzes/", import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const fmt = (v) => (typeof v === "string" ? v : JSON.stringify(v));
const assert = {
  ok(v, m) { if (!v) throw new Error(m || `expected truthy, got ${fmt(v)}`); },
  equal(a, b, m) { if (a !== b) throw new Error(m || `expected ${fmt(b)}, got ${fmt(a)}`); },
  deepEqual(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m || `expected ${fmt(b)}, got ${fmt(a)}`); },
  async rejects(p, m) { try { await (typeof p === "function" ? p() : p); } catch { return; } throw new Error(m || "expected a rejection"); },
  throws(fn, m) { try { fn(); } catch { return; } throw new Error(m || "expected an exception"); },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const quiet = { log() {}, info() {}, warn() {}, error() {} };

async function run(code, tests) {
  const list = [];
  await new AsyncFunction("test", "assert", "sleep", "console", `${code}\n;\n${tests}`)((n, fn) => list.push({ n, fn }), assert, sleep, quiet);
  const failed = [];
  for (const t of list) {
    try { await Promise.race([t.fn(), sleep(4000).then(() => { throw new Error("timeout"); })]); } catch (e) { failed.push(`${t.n}: ${e.message}`); }
  }
  return { total: list.length, failed };
}

let bad = 0, count = 0;
for (const day of read("index.json").days) {
  for (const q of read(day.file).questions) {
    for (const parts of [q.parts, ...(q.variants ?? []).map((v) => v.parts)]) {
      for (const p of parts.filter((x) => x.type === "challenge")) {
        count++;
        // The solution runs after the starter (so it can reuse helpers like FakeStorage), unless it declares its own classes.
        const sol = await run(p.solution.includes("class ") ? p.solution : `${p.starter}\n;\n${p.solution}`, p.tests).catch((e) => ({ total: 0, failed: [e.message] }));
        if (sol.failed.length || !sol.total) { bad++; console.error(`${q.id}: the solution fails:\n  ${sol.failed.join("\n  ")}`); }
        const start = await run(p.starter, p.tests).catch(() => ({ total: 1, failed: ["crash"] }));
        if (!start.failed.length) { bad++; console.error(`${q.id}: the starter already passes every test`); }
      }
    }
  }
}
if (bad) process.exit(1);
console.log(`OK: ${count} challenge(s), solutions pass, starters don't.`);
