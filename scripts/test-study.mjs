// Tests the "I don't get the answer" prompt (public/js/study.js): it carries the question, my answer, the right one
// and the explanations, for every kind of part.
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
globalThis.document = { addEventListener() {}, dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const store = await import("../public/js/store.js");
const { concepts } = await import("../public/js/question.js");
const { studyPrompt } = await import("../public/js/study.js");

concepts.set("owning-side", { slug: "owning-side", title: "Owning side", summary: "Doctrine writes the owning side.", keyPoints: ["inversedBy owns"] });
const q = {
  id: "2026-01-01-t1", date: "2026-01-01", mode: "topic", project: "DDIA", title: "Which side?", prompt: "Look at this.",
  code: { file: "src/Event.php", startLine: 30, source: "a\nb\n" }, concepts: ["owning-side", "unknown"], sources: ["book:ddia p.3-5"],
  parts: [
    { choices: ["right one", "wrong one"], answer: 0, explanation: "Because owning." },
    { type: "open", prompt: "Why?", modelAnswer: "The model.", rubric: ["point A", "point B"], explanation: "" },
    { type: "spot", code: { source: "x\ny\n", startLine: 1 }, lines: [2], explanation: "Line 2." },
    { type: "order", items: ["first", "second", "third"], explanation: "In order." },
    { type: "fill", code: { source: "f({{0}})" }, blanks: [["a", "b"]], explanation: "Fill." },
    { type: "challenge", starter: "function f() {}", tests: "test('t', () => {})", solution: "function f() { return 1 }", explanation: "Solve." },
  ],
};
const states = [
  { choice: 1, conf: "sure", grade: "bad" }, { text: "my idea", ticks: { 0: true }, grade: "mid" }, { picked: [1], grade: "bad" },
  { order: [1, 0, 2], grade: "mid" }, { values: ["c"], grade: "bad" }, { code: "function f() { return 2 }", gaveUp: true, grade: "bad" },
];
states.forEach((s, i) => Object.assign(store.partState(q.id, i), s));
const p = studyPrompt(q, q);

for (const bit of [
  "don't understand the answer", "## Which side?", "Topic question, on DDIA, from the quiz of 2026-01-01", "`src/Event.php` (lines 30-31)",
  "1. right one  ← right answer", "2. wrong one  ← my answer", "How sure I was: sure.", "Explanation the quiz gave: Because owning.", "Result: missed.",
  "My answer:\n```\nmy idea\n```", "Reference answer: The model.", "- point A (covered)", "- point B (not covered)",
  "Lines to find: 2. Lines I picked: 1.", "My order:\n1. second\n2. first", "- {{0}}: I wrote `c`, accepted: `a` or `b`",
  "My code:\n```js\nfunction f() { return 2 }", "I gave up and showed the solution.", "**Owning side**: Doctrine writes the owning side. Key points: inversedBy owns",
  "Sources: book:ddia p.3-5",
]) assert.ok(p.includes(bit), `missing: ${bit}\n---\n${p}`);
assert.ok(!p.includes("unknown"), "an unknown concept is left out");
// Code containing ``` still gets a fence that holds it.
Object.assign(store.partState(q.id, 1), { text: "see ```js x```" });
assert.ok(studyPrompt(q, q).includes("````\nsee ```js x```\n````"));
console.log("OK: study prompt test.");
