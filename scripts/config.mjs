// Reads and checks learnings.config.json: who the quizzes are for and which repos they are about.
// Shared by validate.mjs, setup.mjs and the daily generator (scripts/daily.mjs).
import { readFileSync } from "node:fs";

export const CONFIG_URL = new URL("../learnings.config.json", import.meta.url);
export const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/** A list of problems with the config, empty when it is fine. */
export function configErrors(c) {
  const errors = [];
  if (!c || typeof c !== "object") return ["the config must be a JSON object"];
  if (typeof c.learner !== "string" || !c.learner.trim()) errors.push("learner: your name, as the quizzes should address you");
  try { new Intl.DateTimeFormat("en", { timeZone: c.timezone }); } catch { errors.push(`timezone: "${c.timezone}" is not an IANA time zone (for example Europe/Paris)`); }
  if (typeof c.timezone !== "string") errors.push("timezone is required");
  if (!Array.isArray(c.repos) || !c.repos.length) errors.push("repos: list at least one repository");
  for (const [i, r] of (c.repos ?? []).entries()) {
    if (!REPO_RE.test(r?.repo ?? "")) errors.push(`repos[${i}].repo must look like owner/name`);
    if (r?.about != null && typeof r.about !== "string") errors.push(`repos[${i}].about must be a string`);
  }
  for (const k of ["language", "notes", "quizModel"]) if (c[k] != null && typeof c[k] !== "string") errors.push(`${k} must be a string`);
  if (c.quizBudgetUsd != null && !(typeof c.quizBudgetUsd === "number" && c.quizBudgetUsd > 0)) errors.push("quizBudgetUsd must be a positive number of dollars");
  return errors;
}

export function readConfig(url = CONFIG_URL) {
  const c = JSON.parse(readFileSync(url, "utf8"));
  const errors = configErrors(c);
  if (errors.length) throw new Error(`learnings.config.json:\n- ${errors.join("\n- ")}`);
  return { language: "English", notes: "", quizModel: "claude-opus-5-5", quizBudgetUsd: 3, ...c };
}

/** YYYY-MM-DD in the learner's time zone. */
export const todayIn = (timeZone, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
