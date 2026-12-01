// "I don't get the answer": turns a finished question into a prompt for Claude, with everything it needs to
// explain the answer in depth (the question, the code, each part with your answer and the right one, the
// explanations, the lessons it relies on), then opens claude.ai with it and copies it to the clipboard.
// Nothing goes through the Worker: your browser opens claude.ai, under your own account.

import { MODE_LABEL, concepts, partType } from "./question.js";
import * as store from "./store.js";

const CLAUDE_NEW = "https://claude.ai/new";
// Past this many characters, the prompt is too long to travel in the address bar: it is only copied, and pasted by hand.
const MAX_URL = 12000;
const GRADE = { good: "got it", mid: "partly", bad: "missed" };

const fence = (source, lang = "") => {
  const ticks = "`".repeat(Math.max(3, ...[...String(source).matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}${lang}\n${String(source).replace(/\n$/, "")}\n${ticks}`;
};
const codeBlock = ({ file, startLine = 1, source }) => {
  const end = startLine + source.replace(/\n$/, "").split("\n").length - 1;
  return `${file ? `\`${file}\` (lines ${startLine}-${end}):\n` : ""}${fence(source)}`;
};

/** What was answered on one part, and what the right answer was, as Markdown lines. */
function partLines(part, st) {
  const out = [];
  const type = partType(part);
  if (type === "choice") {
    if (st.recall?.trim()) out.push(`My answer before seeing the choices: ${st.recall.trim()}`);
    out.push("Choices:", ...part.choices.map((c, k) => `${k + 1}. ${c}${k === part.answer ? "  ← right answer" : ""}${k === st.choice && k !== part.answer ? "  ← my answer" : ""}${k === st.choice && k === part.answer ? " (my answer too)" : ""}`));
  } else if (type === "open") {
    out.push(`My answer:\n${st.text?.trim() ? fence(st.text.trim()) : "(left empty)"}`, `Reference answer: ${part.modelAnswer}`);
    if (part.rubric?.length) out.push("Rubric:", ...part.rubric.map((r, k) => `- ${r}${st.ticks ? (st.ticks[k] ? " (covered)" : " (not covered)") : ""}`));
    if (st.ai?.feedback) out.push(`Claude's feedback when grading: ${st.ai.feedback}`);
    if (st.ai?.misconception) out.push(`Misconception it spotted: ${st.ai.misconception}`);
  } else if (type === "spot") {
    out.push(codeBlock(part.code), `Lines to find: ${part.lines.join(", ")}. Lines I picked: ${(st.picked || []).sort((a, b) => a - b).join(", ") || "none"}.`);
  } else if (type === "order") {
    out.push("The right order:", ...part.items.map((t, k) => `${k + 1}. ${t}`));
    if (st.order) out.push("My order:", ...st.order.map((item, k) => `${k + 1}. ${part.items[item]}`));
  } else if (type === "fill") {
    out.push(codeBlock(part.code), "Blanks ({{n}} in the code):", ...part.blanks.map((answers, k) => `- {{${k}}}: I wrote \`${st.values?.[k] ?? ""}\`, accepted: ${answers.map((a) => `\`${a}\``).join(" or ")}`));
  } else if (type === "challenge") {
    out.push(`Starter code:\n${fence(part.starter, "js")}`, `Tests:\n${fence(part.tests, "js")}`);
    if (st.code && st.code !== part.starter) out.push(`My code:\n${fence(st.code, "js")}`);
    out.push(`Reference solution:\n${fence(part.solution, "js")}`);
    if (st.gaveUp) out.push("I gave up and showed the solution.");
  }
  if (st.hintUsed && part.hint) out.push(`I used the hint: ${part.hint}`);
  if (st.conf) out.push(`How sure I was: ${{ sure: "sure", unsure: "unsure", guess: "guessing" }[st.conf] || st.conf}.`);
  if (part.explanation) out.push(`Explanation the quiz gave: ${part.explanation}`);
  if (st.grade) out.push(`Result: ${GRADE[st.grade]}.`);
  return out;
}

/** The whole prompt for one question (`eq` is the version shown: the question itself, or a review variant). */
export function studyPrompt(q, eq) {
  const lines = [
    "I'm learning with a daily quiz about my own projects (and the books I read), and I don't understand the answer to the question below.",
    "Explain it in depth: what the question is really about, why the right answer is right, where my answer went wrong or fell short, and the concept behind it, with a small example. If a piece of code is quoted, walk through it. If something in the quiz looks wrong or debatable to you, say so.",
    "Then ask me one question to check that I understood, and wait for my answer.",
    "Answer in the language of the question.",
    "",
    `## ${eq.title}`,
    `${MODE_LABEL[q.mode] || q.mode} question, on ${q.project}${q.date && q.date !== "lesson" ? `, from the quiz of ${q.date}` : ""}${eq.variantOf ? " (a review, asked from a new angle)" : ""}.`,
  ];
  if (eq.prompt) lines.push("", eq.prompt);
  if (eq.code) lines.push("", codeBlock(eq.code));
  if (eq.diagram) lines.push("", eq.diagramAlt ? `Diagram (${eq.diagramAlt}):` : "Diagram:", fence(eq.diagram));
  eq.parts.forEach((part, i) => {
    const st = store.partState(q.id, i);
    lines.push("", eq.parts.length > 1 ? `### Step ${i + 1}${part.label ? `: ${part.label}` : ""}` : "### My answer");
    if (part.prompt) lines.push(part.prompt);
    lines.push(...partLines(part, st));
  });
  const lessons = (q.concepts || []).map((s) => concepts.get(s)).filter(Boolean);
  if (lessons.length) {
    lines.push("", "## Concepts it relies on (from my lessons)");
    for (const c of lessons) lines.push(`- **${c.title}**: ${c.summary}${c.keyPoints?.length ? ` Key points: ${c.keyPoints.join(" / ")}` : ""}`);
  }
  if (q.sources?.length) lines.push("", `Sources: ${q.sources.join(", ")}. You don't have them: the code above is quoted from them.`);
  return lines.join("\n");
}

/** Copies the prompt, and opens claude.ai with it when it fits in a URL. Returns what happened, to tell the user. */
export async function sendToClaude(prompt) {
  const url = `${CLAUDE_NEW}?q=${encodeURIComponent(prompt)}`;
  const fits = url.length <= MAX_URL;
  // Open first, still inside the click, or the browser blocks the new tab.
  window.open(fits ? url : CLAUDE_NEW, "_blank", "noopener");
  let copied = false;
  try { await navigator.clipboard.writeText(prompt); copied = true; } catch { /* no clipboard (http, or denied) */ }
  return { fits, copied };
}

export async function copyPrompt(prompt) {
  try { await navigator.clipboard.writeText(prompt); return true; } catch { return false; }
}
