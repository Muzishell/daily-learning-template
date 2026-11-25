// Tests learnings.config.json handling, and that a fresh copy made with `npm run setup` passes the checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configErrors, readConfig, todayIn } from "./config.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const ok = { learner: "Sam", timezone: "America/New_York", repos: [{ repo: "sam/api" }] };

const cases = {
  "this repo's config is valid": () => assert.ok(readConfig().repos.length),
  "a minimal config is valid": () => assert.deepEqual(configErrors(ok), []),
  "rejects a bad time zone, repo or empty list": () => {
    assert.equal(configErrors({ ...ok, timezone: "Mars/Olympus" }).length, 1);
    assert.equal(configErrors({ ...ok, repos: [{ repo: "https://github.com/sam/api" }] }).length, 1);
    assert.equal(configErrors({ ...ok, repos: [] }).length, 1);
    assert.equal(configErrors({ ...ok, learner: " " }).length, 1);
  },
  "today follows the learner's time zone": () => {
    const t = new Date("2026-03-01T23:30:00Z");
    assert.equal(todayIn("Europe/Paris", t), "2026-03-02");
    assert.equal(todayIn("America/Los_Angeles", t), "2026-03-01");
  },
  "a fresh copy passes the checks and has nothing of the previous owner": () => {
    const dir = mkdtempSync(join(tmpdir(), "learnings-"));
    try {
      for (const f of readdirSync(root)) if (![".git", "node_modules", "sources", ".wrangler"].includes(f)) cpSync(join(root, f), join(dir, f), { recursive: true });
      if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
      const run = (...args) => execFileSync("node", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      run("scripts/setup.mjs", "--learner", "Sam", "--timezone", "America/New_York", "--repo", "sam/api", "--repo", "sam/web", "--worker-name", "sam-learnings", "--yes");
      for (const s of ["validate.mjs", "check-challenges.mjs", "test-worker.mjs", "test-store.mjs"]) run(`scripts/${s}`);
      assert.deepEqual(readdirSync(join(dir, "public/quizzes")), ["index.json"]);
      const wrangler = readFileSync(join(dir, "wrangler.jsonc"), "utf8");
      assert.ok(wrangler.includes('"name": "sam-learnings"') && !/"id": "[0-9a-f]{32}"/.test(wrangler) && wrangler.includes('"ACCESS_AUD": ""'));
      const prompt = run("scripts/daily.mjs", "prompt");
      assert.ok(prompt.includes("sources/sam/web") && prompt.includes("first quiz") && !prompt.includes(readConfig().repos[0].repo));
      assert.match(run("scripts/daily.mjs", "status"), /exists=false/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(cases)) {
  try { fn(); } catch (e) { failed++; console.error(`✗ ${name}: ${e.stderr || e.message}`); }
}
if (failed) process.exit(1);
console.log(`OK: ${Object.keys(cases).length} config tests.`);
