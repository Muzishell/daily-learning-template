// Turns a copy of this repo into your own quiz site: writes learnings.config.json, and (unless --keep-content)
// removes the previous owner's quizzes, lessons and Cloudflare ids. Run once after copying the repo:
//
//   npm run setup                       asks the questions
//   npm run setup -- --learner Sam --timezone America/New_York --repo sam/api --repo sam/web --yes
//
// Flags: --learner, --timezone, --repo (repeat it), --language, --level, --goal (repeat it), --focus (repeat it),
// --worker-name, --keep-content, --yes. The rest of learnings.config.json (topics to avoid, the daily mix, per-repo
// paths) is edited by hand, see SETUP.md.
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { CONFIG_URL, DEFAULT_DAILY, LEVELS, REPO_RE, configErrors } from "./config.mjs";

const { values: flags } = parseArgs({
  options: {
    learner: { type: "string" }, timezone: { type: "string" }, repo: { type: "string", multiple: true },
    language: { type: "string" }, level: { type: "string" }, goal: { type: "string", multiple: true }, focus: { type: "string", multiple: true },
    "worker-name": { type: "string" }, "keep-content": { type: "boolean" }, yes: { type: "boolean" },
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
const workerName = flags["worker-name"] ?? await ask("Name of the Cloudflare Worker", "daily-learnings");

const config = {
  learner, timezone, language, level, goals, topics: { focus, avoid: [] }, daily: DEFAULT_DAILY,
  repos: repos.map((repo) => ({ repo, about: "" })), notes: "", quizModel: "claude-opus-5-5", quizBudgetUsd: 3,
};
const errors = configErrors(config);
if (!/^[a-z0-9-]{1,63}$/.test(workerName)) errors.push("worker name: lowercase letters, digits and dashes");
if (errors.length) { console.error(`Nothing written:\n- ${errors.join("\n- ")}`); process.exit(1); }

const wipe = !flags["keep-content"];
if (wipe && !flags.yes) {
  const ok = await ask("This deletes the existing quizzes, lessons and Cloudflare ids from this copy. Continue? (yes/no)", "no");
  if (ok.toLowerCase() !== "yes") { console.log("Stopped, nothing written."); process.exit(1); }
}
rl?.close();

writeFileSync(CONFIG_URL, `${JSON.stringify(config, null, 2)}\n`);
console.log("wrote learnings.config.json (add a short `about` per repo: it helps Claude pick good topics)");

if (wipe) {
  const quizzes = new URL("public/quizzes/", root);
  for (const f of readdirSync(quizzes)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) rmSync(new URL(f, quizzes));
  writeFileSync(new URL("index.json", quizzes), `${JSON.stringify({ days: [] }, null, 1)}\n`);
  writeFileSync(new URL("public/concepts.json", root), `${JSON.stringify({ concepts: [], paths: [] }, null, 1)}\n`);
  writeFileSync(new URL("wrangler.jsonc", root), wrangler(workerName));
  console.log("cleared public/quizzes/ and public/concepts.json, and reset wrangler.jsonc");
}
console.log("Next: follow SETUP.md (Cloudflare Access, KV, secrets, and the daily workflow).");

function wrangler(name) {
  return `{
  // Static assets, plus one small script for /api/* (progress sync and the Claude coach, see src/worker.js).
  // Pages and quiz files never run the script, so they stay free and unlimited.
  // Access is enforced by Cloudflare Access in front of your custom domain (see SETUP.md).
  "name": "${name}",
  "main": "src/worker.js",
  "compatibility_date": "2026-11-01",
  "assets": {
    "directory": "./public",
    "binding": "ASSETS",
    "run_worker_first": ["/api/*"]
  },
  // Progress sync and the coach's daily cap: create a KV namespace, then uncomment this line with its id.
  // "kv_namespaces": [{ "binding": "PROGRESS", "id": "<your KV namespace id>" }],
  "vars": {
    // From Zero Trust → Access → Applications → this app. Not secrets. Sync and the coach stay off until both are set.
    "ACCESS_TEAM_DOMAIN": "",
    "ACCESS_AUD": ""
    // "COACH_MODEL": "claude-opus-5-5"  (the model that grades open answers)
  },
  // Served only on your custom domain, which Access protects. The workers.dev address and
  // preview URLs stay off so there is no copy of the site outside Access.
  "workers_dev": false,
  "preview_urls": false
}
`;
}
