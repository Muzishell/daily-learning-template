// Tests the progress logic in public/js/store.js: Leitner scheduling, XP, streak, settings and the sync merge.
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
globalThis.document = { dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const store = await import("../public/js/store.js");
const { addDays, today } = await import("../public/js/util.js");

const answer = (qid, grade, calib) => { store.current(qid); store.finishAttempt(qid, grade, calib ? { calib } : {}); };
const cases = {
  "good climbs a box and waits longer each time": () => {
    store.resetAll();
    answer("q", "good");
    assert.equal(store.boxOf("q"), 2);
    assert.equal(store.entry("q").due, addDays(today(), store.INTERVALS[2]));
    store.startAttempt("q"); answer("q", "good");
    assert.equal(store.boxOf("q"), 3);
    assert.equal(store.entry("q").due, addDays(today(), 7));
  },
  "partly keeps the box and comes back tomorrow, missed goes back to box 1": () => {
    store.resetAll();
    answer("q", "good"); store.startAttempt("q"); answer("q", "good");
    store.startAttempt("q"); answer("q", "mid");
    assert.equal(store.boxOf("q"), 3);
    assert.equal(store.entry("q").due, addDays(today(), 1));
    store.startAttempt("q"); answer("q", "bad");
    assert.equal(store.boxOf("q"), 1);
  },
  "an attempt can't be finished twice": () => {
    store.resetAll();
    answer("q", "good");
    store.finishAttempt("q", "good");
    assert.equal(store.attemptsOf("q").length, 1);
    assert.equal(store.totalXp(), store.XP.good);
  },
  "sure but wrong is flagged, and counted in calibration": () => {
    store.resetAll();
    answer("q", "bad", [["sure", "bad"]]);
    assert.ok(store.wasOverconfident("q"));
    assert.deepEqual(store.calibration().sure, { n: 1, right: 0 });
  },
  "streak and today's count": () => {
    store.resetAll();
    assert.equal(store.streak(), 0);
    answer("a", "good"); answer("b", "mid");
    assert.equal(store.doneToday(), 2);
    assert.equal(store.streak(), 1);
  },
  "settings have defaults and can be changed": () => {
    store.resetAll();
    assert.equal(store.setting("recallFirst"), true);
    store.setSetting("recallFirst", false);
    assert.equal(store.setting("recallFirst"), false);
  },
  "merge keeps answers made on either device": () => {
    const laptop = { version: 2, questions: { a: { attempts: [{ day: "2026-11-20", grade: "good" }], box: 2, due: "2026-11-23", current: null } }, days: { "2026-11-20": { xp: 10, done: 1 } }, focus: {}, settings: {}, updatedAt: 1 };
    const phone = { version: 2, questions: { b: { attempts: [{ day: "2026-11-21", grade: "bad" }], box: 1, due: "2026-11-22", current: null } }, days: { "2026-11-21": { xp: 2, done: 1 } }, focus: { kv: true }, settings: { recallFirst: false }, updatedAt: 2 };
    const m = store.mergeProgress(laptop, phone);
    assert.deepEqual(Object.keys(m.questions).sort(), ["a", "b"]);
    assert.equal(Object.keys(m.days).length, 2);
    assert.equal(m.focus.kv, true);
    assert.equal(m.settings.recallFirst, false, "the newer copy's settings win");
  },
  "merge keeps the entry with more history": () => {
    const one = { attempts: [{ day: "2026-11-20", grade: "good" }], box: 2, due: "x", current: null };
    const two = { attempts: [{ day: "2026-11-20", grade: "good" }, { day: "2026-11-23", grade: "bad" }], box: 1, due: "y", current: null };
    const base = { version: 2, days: {}, focus: {}, settings: {} };
    assert.equal(store.mergeProgress({ ...base, questions: { q: two } }, { ...base, questions: { q: one } }).questions.q.box, 1);
  },
  "import rejects a file that isn't progress": () => assert.throws(() => store.importJson('{"hello":1}')),
};
let failed = 0;
for (const [name, fn] of Object.entries(cases)) {
  try { fn(); } catch (e) { failed++; console.error(`✗ ${name}: ${e.message}`); }
}
if (failed) process.exit(1);
console.log(`OK: ${Object.keys(cases).length} progress tests.`);
