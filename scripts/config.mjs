// Reads and checks learnings.config.json: who the quizzes are for and which repos they are about.
// Shared by validate.mjs, setup.mjs and the daily generator (scripts/daily.mjs).
import { readFileSync } from "node:fs";

export const CONFIG_URL = new URL("../learnings.config.json", import.meta.url);
export const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
export const LEVELS = ["beginner", "intermediate", "advanced"];
export const DAILY_MODES = ["topic", "code", "architecture", "build"];
/** What a day's quiz holds when the config says nothing: one question per mode, a coding challenge twice a week. */
export const DEFAULT_DAILY = { modes: ["topic", "code", "architecture"], buildPerWeek: 2 };

const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim());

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
      if (d.buildPerWeek != null && !(Number.isInteger(d.buildPerWeek) && d.buildPerWeek >= 0 && d.buildPerWeek <= 7)) errors.push("daily.buildPerWeek must be a whole number from 0 to 7");
    }
  }
  for (const k of ["language", "notes", "quizModel"]) if (c[k] != null && typeof c[k] !== "string") errors.push(`${k} must be a string`);
  if (c.quizBudgetUsd != null && !(typeof c.quizBudgetUsd === "number" && c.quizBudgetUsd > 0)) errors.push("quizBudgetUsd must be a positive number of dollars");
  return errors;
}

export function readConfig(url = CONFIG_URL) {
  const c = JSON.parse(readFileSync(url, "utf8"));
  const errors = configErrors(c);
  if (errors.length) throw new Error(`learnings.config.json:\n- ${errors.join("\n- ")}`);
  return {
    language: "English", notes: "", quizModel: "claude-opus-5-5", quizBudgetUsd: 3, goals: [], ...c,
    topics: { focus: [], avoid: [], ...c.topics },
    daily: { ...DEFAULT_DAILY, ...c.daily },
  };
}

/** YYYY-MM-DD in the learner's time zone. */
export const todayIn = (timeZone, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
