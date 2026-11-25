// Progress: answers, spaced repetition, XP and streak.
// Saved in localStorage, and synced to /api/progress when the Worker route exists (private, behind Access).

import { addDays, daysBetween, today } from "./util.js";

const KEY = "dl-progress-v2";
const OLD_KEY = "dl-progress-v1";

// Leitner boxes: the better you know a question, the longer before it comes back.
export const INTERVALS = { 1: 1, 2: 3, 3: 7, 4: 16, 5: 35 };
export const XP = { good: 10, mid: 5, bad: 2 };
export const DAILY_GOAL = 3;
const RANK = { bad: 0, mid: 1, good: 2 };

const empty = () => ({ version: 2, questions: {}, days: {}, focus: {}, settings: {}, updatedAt: 0 });
// Defaults for settings that were never touched.
const DEFAULTS = { recallFirst: true };
let state = empty();
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);

// ---------- load / save ----------
function migrateV1(old) {
  const s = empty();
  for (const [qid, e] of Object.entries(old || {})) {
    const grades = Object.values(e.parts || {}).map((p) => p.grade).filter(Boolean);
    if (!grades.length) continue;
    const grade = grades.reduce((a, g) => (RANK[g] < RANK[a] ? g : a), "good");
    const day = (Object.values(e.parts).find((p) => p.at)?.at || new Date().toISOString()).slice(0, 10);
    s.questions[qid] = { attempts: [{ day, grade }], box: grade === "good" ? 2 : 1, due: addDays(day, grade === "good" ? 3 : 1), current: { day, parts: e.parts } };
    s.days[day] = { xp: (s.days[day]?.xp || 0) + XP[grade], done: (s.days[day]?.done || 0) + 1 };
  }
  return s;
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...empty(), ...JSON.parse(raw) };
    else {
      const old = localStorage.getItem(OLD_KEY);
      if (old) { state = migrateV1(JSON.parse(old)); persist(); }
    }
  } catch { state = empty(); }
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
}

function changed() {
  state.updatedAt = Date.now();
  persist();
  sync.schedulePush();
  for (const fn of listeners) fn();
}

export const exportJson = () => JSON.stringify(state, null, 1);
export function importJson(text) {
  const next = JSON.parse(text);
  if (next?.version !== 2 || typeof next.questions !== "object") throw new Error("Not a Daily learnings progress file");
  state = merge(state, next);
  changed();
}
export function resetAll() { state = empty(); sync.replaceNext = true; changed(); }

// ---------- question entries ----------
export const entry = (qid) => state.questions[qid];
const ensure = (qid) => (state.questions[qid] ??= { attempts: [], box: 0, due: null, current: null });

/** The attempt in progress (or the last finished one, shown read-only until a new one starts). */
export function current(qid) {
  const e = ensure(qid);
  if (!e.current) e.current = { day: today(), parts: {} };
  return e.current;
}
export const partState = (qid, i) => (current(qid).parts[i] ??= {});

export const isDue = (qid, day = today()) => {
  const e = state.questions[qid];
  return !!e?.due && e.due <= day && e.attempts.length > 0;
};
export const attemptsOf = (qid) => state.questions[qid]?.attempts || [];
export const lastGrade = (qid) => attemptsOf(qid).at(-1)?.grade || null;
export const boxOf = (qid) => state.questions[qid]?.box || 0;

/** Start a fresh attempt (a review, or "try again"). Keeps history and the box. */
export function startAttempt(qid) {
  const e = ensure(qid);
  e.current = { day: today(), parts: {}, review: e.attempts.length };
  changed();
}

/** Called whenever a part changes; `finished` when every part has a grade. */
export function savePart() { changed(); }

/**
 * `calib`: [[confidence, raw grade], ...] per part, before any adjustment.
 * A confident miss ("sure" but wrong) is flagged so it comes first in tomorrow's reviews.
 */
export function finishAttempt(qid, grade, { bonus = 0, calib = [] } = {}) {
  const e = ensure(qid);
  const day = today();
  if (e.current?.finished) return;
  e.current.finished = true;
  const overconfident = calib.some(([c, g]) => c === "sure" && g === "bad");
  e.attempts.push({ day, grade, ...(calib.some(([c]) => c) ? { calib } : {}), ...(overconfident ? { overconfident: true } : {}) });
  if (grade === "good") e.box = Math.min(5, Math.max(1, e.box) + 1);
  else if (grade === "mid") e.box = Math.max(1, e.box);
  else e.box = 1;
  e.due = addDays(day, grade === "good" ? INTERVALS[e.box] : 1);
  const d = (state.days[day] ??= { xp: 0, done: 0 });
  d.xp += XP[grade] + bonus;
  d.done += 1;
  changed();
}

// ---------- focus: concepts the learner wants to dig into ----------
export const isFocus = (slug) => !!state.focus?.[slug];
export const focusList = () => Object.keys(state.focus || {}).filter((k) => state.focus[k]);
export function toggleFocus(slug) {
  state.focus = { ...(state.focus || {}), [slug]: !isFocus(slug) };
  changed();
}

// ---------- settings (synced with progress) ----------
export const setting = (k) => state.settings?.[k] ?? DEFAULTS[k];
export function setSetting(k, v) {
  state.settings = { ...(state.settings || {}), [k]: v };
  changed();
}

export const wasOverconfident = (qid) => !!attemptsOf(qid).at(-1)?.overconfident;

/** For each confidence level: how many answers, and how many were right (good = 1, partly = 0.5). */
export function calibration() {
  const out = { sure: { n: 0, right: 0 }, unsure: { n: 0, right: 0 }, guess: { n: 0, right: 0 } };
  for (const e of Object.values(state.questions)) {
    for (const a of e.attempts) {
      for (const [c, g] of a.calib || []) {
        if (!out[c]) continue;
        out[c].n++;
        out[c].right += g === "good" ? 1 : g === "mid" ? 0.5 : 0;
      }
    }
  }
  return out;
}

// ---------- stats ----------
export const days = () => state.days;
export const totalXp = () => Object.values(state.days).reduce((s, d) => s + d.xp, 0);
export const doneToday = () => state.days[today()]?.done || 0;
export function streak() {
  let n = 0, day = today();
  if (!state.days[day]?.done) day = addDays(day, -1); // today not played yet: the streak is still alive
  while (state.days[day]?.done) { n++; day = addDays(day, -1); }
  return n;
}
export const level = (xp = totalXp()) => {
  // 100 XP for level 2, then each level needs 50 more than the previous one.
  let lvl = 1, need = 100, left = xp;
  while (left >= need) { left -= need; lvl++; need += 50; }
  return { lvl, into: left, need };
};
export const overdueDays = (qid) => (state.questions[qid]?.due ? daysBetween(state.questions[qid].due, today()) : 0);

// ---------- sync with the private Worker route ----------
function mergeEntry(a, b) {
  if (!a) return b;
  if (!b) return a;
  // Keep the one with more history; on a tie, the most recent attempt in progress.
  if (b.attempts.length !== a.attempts.length) return b.attempts.length > a.attempts.length ? b : a;
  return (b.current?.day || "") > (a.current?.day || "") ? b : a;
}
function merge(a, b) {
  const out = empty();
  for (const id of new Set([...Object.keys(a.questions), ...Object.keys(b.questions)])) out.questions[id] = mergeEntry(a.questions[id], b.questions[id]);
  for (const day of new Set([...Object.keys(a.days), ...Object.keys(b.days)])) {
    const x = a.days[day], y = b.days[day];
    out.days[day] = !x ? y : !y ? x : (y.done > x.done ? y : x);
  }
  const bNewer = (b.updatedAt || 0) >= (a.updatedAt || 0);
  out.focus = bNewer ? { ...a.focus, ...b.focus } : { ...b.focus, ...a.focus };
  out.settings = bNewer ? { ...a.settings, ...b.settings } : { ...b.settings, ...a.settings };
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}

export { merge as mergeProgress }; // for tests

/** Fetches the remote copy and merges it in. Returns true if that changed anything here. */
async function fetchAndMerge() {
  const r = await fetch("api/progress", { headers: { accept: "application/json" }, cache: "no-store" });
  if (!r.ok || !r.headers.get("content-type")?.includes("json")) return null;
  const remote = await r.json();
  if (!remote) return false;
  const before = JSON.stringify(state);
  state = merge(state, remote);
  const changedHere = JSON.stringify(state) !== before;
  if (changedHere) persist();
  return changedHere;
}

export const sync = {
  status: "local", // local | syncing | synced | error
  timer: null,
  /** On load, and when the tab comes back: returns true when another device's progress arrived. */
  async pull() {
    try {
      const got = await fetchAndMerge();
      if (got === null) { if (this.status !== "error") this.set("local"); return false; }
      this.set("synced");
      if (got) for (const fn of listeners) fn();
      return got;
    } catch { if (this.status !== "local") this.set("error"); return false; }
  },
  schedulePush() {
    if (this.status === "local") return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(), 1500);
  },
  /**
   * Merge with the remote copy before writing it, so a tab left open on another device
   * can't overwrite answers given elsewhere since it loaded.
   */
  async push() {
    this.set("syncing");
    try {
      // After "Reset everything", overwrite instead of merging the old progress back in.
      const got = this.replaceNext ? false : await fetchAndMerge();
      this.replaceNext = false;
      if (got) for (const fn of listeners) fn();
      const r = await fetch("api/progress", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(state) });
      this.set(r.ok ? "synced" : "error");
    } catch { this.set("error"); }
  },
  set(s) { this.status = s; document.dispatchEvent(new CustomEvent("sync-status", { detail: s })); },
};
