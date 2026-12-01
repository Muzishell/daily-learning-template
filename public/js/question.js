// One question card, and the kinds of parts a question can contain:
// choice, open, spot (click the buggy lines), order (put steps in order), fill (blanks in code),
// challenge (write code in the editor and run tests), and explain (explain a concept back, built by main.js).
// Open and explain parts can ask Claude for feedback when /api/coach is available (see coach.js).

import { coach, explainBack, gradeAnswer } from "./coach.js";
import { mountEditor, runTests } from "./editor.js";
import { copyPrompt, sendToClaude, studyPrompt } from "./study.js";
import * as store from "./store.js";
import { el, inline, prose, seededOrder, plural } from "./util.js";

// Concept lessons, filled by main.js from concepts.json. Opening one is handled by main.js.
export const concepts = new Map();
const openConcept = (slug) => document.dispatchEvent(new CustomEvent("open-concept", { detail: slug }));
export const conceptLinks = (slugs, label) => {
  const known = (slugs || []).filter((s) => concepts.has(s));
  if (!known.length) return null;
  return el("div", { class: "dig" }, el("span", { class: "muted small" }, label),
    known.map((s) => el("button", { type: "button", class: "btn ghost small-btn", onclick: () => openConcept(s) }, `📖 ${concepts.get(s).title}`)));
};

export const MODE_LABEL = { topic: "Topic", code: "Code", architecture: "Fix the architecture", build: "Write code" };
const RANK = { bad: 0, mid: 1, good: 2 };
const worst = (gs) => gs.reduce((a, g) => (RANK[g] < RANK[a] ? g : a), "good");
export const partType = (p) => p.type || (p.choices ? "choice" : "open");

/** The version of the question for the current attempt: on a review, a variant if the question has some. */
function effective(q) {
  const cur = store.current(q.id);
  if (cur.review && q.variants?.length) {
    const variantIndex = (cur.review - 1) % q.variants.length;
    return { ...q, ...q.variants[variantIndex], variantOf: true, variantIndex };
  }
  return q;
}

function statusBadge(q) {
  const box = store.boxOf(q.id), att = store.attemptsOf(q.id);
  if (!att.length) return el("span", { class: "badge new" }, "New");
  if (store.isDue(q.id)) {
    const late = store.overdueDays(q.id);
    return el("span", { class: "badge due" }, late > 0 ? `Review · due ${plural(late, "day")} ago` : "Review today");
  }
  if (box >= 5 && store.lastGrade(q.id) === "good") return el("span", { class: "badge mastered" }, "Mastered");
  return el("span", { class: "badge", title: "Leitner box: higher means you know it better" }, `Box ${box}/5`);
}

export function renderQuestion(q, opts = {}) {
  const card = el("article", { class: "card", id: `q-${q.id}`, tabindex: "-1", "data-qid": q.id });
  const rerender = () => {
    const fresh = renderQuestion(q, opts);
    card.replaceWith(fresh);
    return fresh;
  };
  const eq = effective(q);
  const cur = store.current(q.id);

  add(card,
    el("div", { class: "meta" },
      el("span", { class: `tag mode mode-${q.mode}` }, MODE_LABEL[q.mode] || q.mode),
      el("span", { class: "tag" }, q.project),
      (q.tags || []).map((t) => el("span", { class: "tag" }, t)),
      opts.showDate ? el("span", { class: "tag" }, q.date) : null,
      el("span", { class: "spacer" }),
      statusBadge(q)),
    el("h2", {}, eq.title),
    eq.variantOf ? el("p", { class: "variant-note" }, "Same idea, new angle: this is a review question.") : null,
    eq.prompt ? prose(eq.prompt) : null,
  );
  if (eq.code) card.append(renderCode(eq.code));
  if (eq.diagram) card.append(el("div", { class: "diagram", role: "img", "aria-label": eq.diagramAlt || "Architecture diagram" }, eq.diagram));

  const seed = `${q.id}:${cur.review || 0}`;
  for (let i = 0; i < eq.parts.length; i++) {
    if (i > 0 && !store.partState(q.id, i - 1).grade) break;
    const ctx = {
      q: eq, qid: q.id, date: q.date, part: eq.parts[i], i, seed: `${seed}:${i}`, st: store.partState(q.id, i), multi: eq.parts.length > 1,
      save: () => store.savePart(),
      redraw: () => { const f = rerender(); f.querySelector(".reveal:last-of-type")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); },
      grade: (g) => {
        ctx.st.raw = g; // the real result, kept for calibration
        if (ctx.st.hintUsed && g === "good") g = "mid"; // a hint caps the grade at "partly"
        if (ctx.st.conf === "guess" && g === "good") g = "mid"; // a lucky guess isn't knowledge: it comes back tomorrow
        ctx.st.grade = g;
        const grades = eq.parts.map((_, j) => store.partState(q.id, j).grade);
        if (grades.every(Boolean)) {
          const g2 = worst(grades);
          const calib = eq.parts.map((_, j) => { const ps = store.partState(q.id, j); return [ps.conf || null, ps.raw || ps.grade]; });
          store.finishAttempt(q.id, g2, { bonus: q.mode === "build" && g2 === "good" ? 10 : 0, calib });
          toast(`+${store.XP[g2] + (q.mode === "build" && g2 === "good" ? 10 : 0)} XP`, g2);
        } else store.savePart();
        const fresh = rerender();
        fresh.querySelector(".part:last-of-type")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        opts.onChange?.();
      },
    };
    card.append(renderPart(ctx));
  }

  if (cur.finished) {
    const g = store.lastGrade(q.id);
    const e = store.entry(q.id);
    card.append(el("div", { class: `outcome ${g}` },
      el("span", {}, store.wasOverconfident(q.id) ? "Confidently wrong: the most useful kind of mistake." : { good: "Nailed it.", mid: "Partly there.", bad: "Missed this time." }[g]),
      el("span", { class: "muted" }, ` Comes back on ${e.due}${g === "good" ? ` (box ${e.box}/5)` : ", to make it stick"}.`)));
    add(card, conceptLinks(q.concepts, g === "good" ? "Go further:" : "Dig deeper before it comes back:"));
    if (q.sources?.length) card.append(el("div", { class: "sources", html: `Sources: ${q.sources.map(inline).join(" · ")}` }));
    card.append(studyActions(q, eq));
    if (opts.allowRetry !== false) {
      card.append(el("div", { class: "actions" }, el("button", {
        type: "button", class: "link",
        onclick: () => { store.startAttempt(q.id); rerender(); opts.onChange?.(); },
      }, "Try again (counts as a review)")));
    }
  }
  return card;
}

/** "I don't get the answer": opens claude.ai with the question, your answers and the explanations (see study.js). */
function studyActions(q, eq) {
  const status = el("span", { class: "muted small", role: "status" });
  const say = (text) => { status.textContent = text; };
  return el("div", { class: "actions study" },
    el("button", {
      type: "button", class: "btn ghost small-btn", title: "Opens Claude with this question, your answer and the explanation, to go through it in depth",
      onclick: async () => {
        const { fits, copied } = await sendToClaude(studyPrompt(q, eq));
        say(fits ? (copied ? "Opened in Claude (also copied)." : "Opened in Claude.")
          : copied ? "Too long for a link: it's copied, paste it in the Claude tab." : "Too long for a link, and the clipboard is blocked: use “Copy the prompt”.");
      },
    }, "🤔 I don't get the answer"),
    el("button", {
      type: "button", class: "link small", title: "Copy the same prompt, for Claude Code or another chat",
      onclick: async () => say(await copyPrompt(studyPrompt(q, eq)) ? "Copied." : "The browser blocked the clipboard."),
    }, "Copy the prompt"),
    status);
}

export function renderCode({ file, startLine = 1, highlight = [], source }, { onLineClick, lineClass } = {}) {
  const lines = source.replace(/\n$/, "").split("\n");
  const pre = el("pre", {}, lines.map((l, i) => {
    const n = startLine + i;
    const cls = `ln${highlight.includes(n) ? " hl" : ""}${lineClass ? ` ${lineClass(n)}` : ""}`;
    if (onLineClick) return el("button", { type: "button", class: cls, "data-n": String(n), "aria-label": `Line ${n}: ${l.trim()}`, onclick: () => onLineClick(n) }, l || " ");
    return el("span", { class: cls, "data-n": String(n) }, l || " ");
  }));
  return el("div", { class: `code${onLineClick ? " pickable" : ""}` }, file ? el("div", { class: "file" }, file) : null, pre);
}

function renderPart(ctx) {
  const { part, i, multi } = ctx;
  const wrap = el("section", { class: `part part-${partType(part)}` });
  if (multi) wrap.append(el("div", { class: "step" }, `Step ${i + 1} of ${ctx.q.parts.length}${part.label ? ` · ${part.label}` : ""}`));
  if (part.prompt) wrap.append(prose(part.prompt));
  if (!["challenge", "explain"].includes(partType(part))) add(wrap, confidenceBar(ctx));
  if (part.hint && partType(part) !== "challenge") add(wrap, hintBox(ctx));
  const render = { choice, open, spot, order, fill, challenge, explain }[partType(part)];
  add(wrap, render(ctx));
  return wrap;
}

/** "How sure are you?" before answering. Optional, but it feeds reviews and the calibration chart. */
const CONF = [["sure", "Sure"], ["unsure", "Unsure"], ["guess", "Guessing"]];
function confidenceBar({ st, save, redraw }) {
  if (st.grade) return st.conf ? el("div", { class: "conf done muted small" }, `You said: ${CONF.find(([k]) => k === st.conf)[1].toLowerCase()}`) : null;
  return el("div", { class: "conf", role: "group", "aria-label": "How sure are you?" },
    el("span", { class: "muted small" }, "How sure are you?"),
    CONF.map(([k, label]) => el("button", {
      type: "button", class: `chip conf-${k}`, "aria-pressed": String(st.conf === k),
      onclick: (e) => {
        st.conf = st.conf === k ? null : k; save();
        e.currentTarget.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains(`conf-${st.conf}`))));
      },
    }, label)));
}

/** A hint stays hidden until asked for. Using it caps the grade at "partly". */
function hintBox({ part, st, save }) {
  const box = el("div", { class: "hint" }, el("b", {}, "Hint: "), el("span", { html: inline(part.hint) }));
  if (st.hintUsed) return box;
  if (st.grade) return null;
  const btn = el("button", {
    type: "button", class: "link small", title: "A right answer with the hint counts as partly",
    onclick: () => { st.hintUsed = true; save(); btn.replaceWith(box); },
  }, "Show hint (a right answer then counts as partly)");
  return btn;
}

// DOM append() turns null into the text "null": these skip empty children.
const add = (node, ...kids) => node.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
const set = (node, ...kids) => { node.replaceChildren(); add(node, ...kids); };

const verdict = (g, text) => el("p", { class: `verdict ${g}` }, text || { good: "Right.", mid: "Partly right.", bad: "Not quite." }[g]);

// ---------- choice ----------
function choice({ part, st, seed, grade, save, redraw }) {
  const order = seededOrder(part.choices.length, seed);
  const answered = st.choice != null;
  // "Answer first": recall before recognition. The choices stay hidden until you've committed to an answer.
  if (!answered && store.setting("recallFirst") && !st.recalled) {
    const ta = el("textarea", { class: "recall", rows: "2", "aria-label": "Your answer, before seeing the choices", placeholder: "Your answer in a few words, before seeing the choices. (Ctrl+Enter shows them)" });
    ta.value = st.recall || "";
    ta.addEventListener("input", () => { st.recall = ta.value; save(); });
    const show = () => { st.recalled = true; save(); redraw(); };
    ta.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); show(); } });
    return [ta, el("div", { class: "actions" },
      el("button", { type: "button", class: "btn", "data-reveal": "", onclick: show }, "Show the choices"),
      el("span", { class: "muted small" }, "No idea? Show them anyway: noticing that you don't know is useful too."))];
  }
  const recalled = st.recall?.trim() ? el("p", { class: "recall-echo muted small" }, el("b", {}, "You wrote: "), st.recall) : null;
  const box = el("div", { class: "choices", role: "group" });
  order.forEach((ci, pos) => {
    let cls = "choice";
    if (answered && ci === part.answer) cls += " right";
    else if (answered && ci === st.choice) cls += " wrong";
    box.append(el("button", {
      type: "button", class: cls, disabled: answered, "data-key": String(pos + 1),
      onclick: () => { st.choice = ci; grade(ci === part.answer ? "good" : "bad"); },
    }, el("kbd", { "aria-hidden": "true" }, String(pos + 1)), el("span", { html: inline(part.choices[ci]) })));
  });
  if (!answered) return [recalled, box];
  const right = st.choice === part.answer;
  return [recalled, box, el("div", { class: "reveal" }, verdict(right ? (st.hintUsed || st.conf === "guess" ? "mid" : "good") : "bad", right && st.hintUsed ? "Right, with the hint." : right && st.conf === "guess" ? "Right, but it was a guess, so it comes back tomorrow." : !right && st.conf === "sure" ? "Not quite, and you were sure. Worth a careful read." : null), prose(part.explanation))];
}

// ---------- open: self-graded, or graded by Claude ----------
const GRADE_WORD = { good: "Got it", mid: "Partly", bad: "Missed it" };
const thinking = (text) => el("p", { class: "muted coach-wait", role: "status" }, el("span", { class: "spinner", "aria-hidden": "true" }), text);

function open({ q, qid, date, part, i, st, save, grade, redraw }) {
  const ta = el("textarea", { "aria-label": part.label || "Your answer", placeholder: "Write your answer before revealing. Rough is fine. (Ctrl+Enter reveals)" });
  ta.value = st.text || "";
  if (!st.revealed) {
    const reveal = () => { st.revealed = true; save(); redraw(); };
    const status = el("div", { "aria-live": "polite" });
    const askBtn = coach.available ? el("button", {
      type: "button", class: "btn coach-btn", disabled: !ta.value.trim(), title: "Claude compares your answer with the reference and the rubric, then you confirm the grade",
      onclick: async () => {
        askBtn.disabled = true; ta.disabled = true;
        set(status, thinking("Claude is reading your answer…"));
        try {
          st.ai = await gradeAnswer({ date, qid, variant: q.variantIndex ?? null, part: i, answer: ta.value });
          st.ticks = Object.fromEntries((st.ai.rubric || []).map((r, ri) => [ri, r.covered === "yes"]));
          reveal();
        } catch (e) {
          askBtn.disabled = false; ta.disabled = false;
          set(status, el("p", { class: "verdict bad" }, e.message));
        }
      },
    }, "✨ Ask Claude to grade") : null;
    ta.addEventListener("input", () => { st.text = ta.value; save(); if (askBtn) askBtn.disabled = !ta.value.trim(); });
    ta.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); askBtn && !askBtn.disabled ? askBtn.click() : reveal(); } });
    return [ta, el("div", { class: "actions" }, askBtn, el("button", { type: "button", class: `btn${askBtn ? " ghost" : ""}`, "data-reveal": "", onclick: reveal }, askBtn ? "Reveal and grade myself" : "Reveal the answer")), status];
  }
  ta.addEventListener("input", () => { st.text = ta.value; save(); });
  ta.readOnly = !!st.ai;
  return [ta, revealed()];

  function revealed() {
    const ai = st.ai;
    const mark = { yes: "✓", partly: "~", no: "✗" };
    const rubric = el("ul", { class: "rubric" }, (part.rubric || []).map((r, ri) => {
      const id = `${qid}-p${i}-r${ri}`;
      const cb = el("input", { type: "checkbox", id, checked: !!st.ticks?.[ri] });
      cb.addEventListener("change", () => { st.ticks = { ...(st.ticks || {}), [ri]: cb.checked }; save(); });
      const note = ai?.rubric?.[ri];
      return el("li", {}, cb, el("div", {}, el("label", { for: id, html: inline(r) }),
        note ? el("div", { class: `coach-note ${note.covered}` }, el("span", { "aria-hidden": "true" }, `${mark[note.covered] || ""} `), el("span", { html: inline(note.note) })) : null));
    }));
    const btn = (g, label, key) => el("button", {
      type: "button", class: `btn ${ai?.grade === g && !st.grade ? "suggested" : "ghost"}${st.grade === g ? ` on ${g}` : ""}`, "aria-pressed": String(st.grade === g), "data-key": key,
      disabled: !!st.grade, onclick: () => grade(g),
    }, el("kbd", { "aria-hidden": "true" }, key), label, ai?.grade === g && !st.grade ? el("span", { class: "small" }, " · Claude's grade") : null);
    return el("div", { class: "reveal" },
      ai ? coachCard(ai.grade, ai.feedback, ai.misconception ? [ai.misconception] : []) : null,
      el("h3", {}, "Reference answer"), prose(part.modelAnswer),
      part.rubric?.length ? [el("h3", {}, ai ? "Rubric, as Claude read your answer" : "Did your answer cover…"), rubric] : null,
      st.grade ? null : [
        ai ? el("p", { class: "muted small" }, "Confirm Claude's grade, or pick another one if you disagree.") : null,
        el("div", { class: "actions grade" }, btn("good", st.hintUsed ? "Got it (with hint)" : "Got it", "1"), btn("mid", "Partly", "2"), btn("bad", "Missed it", "3"))]);
  }
}

function coachCard(g, feedback, misconceptions = [], extra = null) {
  return el("div", { class: `coach-card ${g}` },
    el("div", { class: "coach-head" }, el("span", { "aria-hidden": "true" }, "✨"), el("b", {}, "Claude"), el("span", { class: `badge grade-${g}` }, GRADE_WORD[g])),
    prose(feedback),
    misconceptions.filter(Boolean).map((m) => el("p", { class: "coach-miss" }, el("b", {}, "Watch out: "), el("span", { html: inline(m) }))),
    extra);
}

// ---------- explain it back ----------
// Explain a concept in your own words. Claude points out gaps and asks one follow-up question, then gives
// a final verdict. Without Claude, compare with the lesson's key points and grade yourself.
function explain({ part, st, save, grade, redraw }) {
  const box = (key, label, placeholder, locked) => {
    const ta = el("textarea", { "aria-label": label, placeholder, rows: "6" });
    ta.value = st[key] || "";
    ta.readOnly = !!locked;
    ta.addEventListener("input", () => { st[key] = ta.value; save(); });
    return ta;
  };
  const list = (title, items, cls) => (items?.length ? [el("h4", {}, title), el("ul", { class: `coach-list ${cls}` }, items.map((t) => el("li", { html: inline(t) })))] : null);
  const status = el("div", { "aria-live": "polite" });
  const final = st.ai2 || (st.ai1 && !st.ai1.followUp ? st.ai1 : null);
  const out = [];

  const ask = async (btn, turns, key) => {
    btn.disabled = true;
    set(status, thinking(key === "ai1" ? "Claude is reading your explanation…" : "Claude is weighing your answer…"));
    try { st[key] = await explainBack({ slug: part.slug, turns }); save(); redraw(); }
    catch (e) { btn.disabled = false; set(status, el("p", { class: "verdict bad" }, e.message)); }
  };
  const selfGrade = (suggested) => el("div", { class: "actions grade" }, [["good", "Got it", "1"], ["mid", "Partly", "2"], ["bad", "Missed it", "3"]].map(([g, label, key]) => el("button", {
    type: "button", class: `btn ${suggested === g ? "suggested" : "ghost"}`, "data-key": key, onclick: () => grade(g),
  }, el("kbd", { "aria-hidden": "true" }, key), label, suggested === g ? el("span", { class: "small" }, " · Claude's grade") : null)));

  // Round 1: the explanation.
  const ta1 = box("text", "Your explanation", "Explain it to a teammate who has never heard of it: what it is, why it matters in your projects, and one trap. No peeking at the lesson.", st.ai1 || st.revealed || st.grade);
  out.push(ta1);
  if (!st.ai1 && !st.revealed && !st.grade) {
    const askBtn = coach.available ? el("button", { type: "button", class: "btn coach-btn", onclick: () => { if (ta1.value.trim()) ask(askBtn, [{ text: ta1.value }], "ai1"); else ta1.focus(); } }, "✨ Get Claude's feedback") : null;
    out.push(el("div", { class: "actions" }, askBtn,
      el("button", { type: "button", class: `btn${askBtn ? " ghost" : ""}`, onclick: () => { st.revealed = true; save(); redraw(); } }, "Compare with the key points")), status);
    return out;
  }

  // Claude's first reply, and its follow-up question.
  if (st.ai1) {
    out.push(coachCard(st.ai1.grade, st.ai1.feedback, st.ai1.misconceptions, [list("You explained well", st.ai1.covered, "ok"), list("Missing or vague", st.ai1.gaps, "gap")]));
    if (st.ai1.followUp) {
      out.push(el("div", { class: "follow-up" }, el("b", {}, "Claude asks: "), el("span", { html: inline(st.ai1.followUp) })));
      const ta2 = box("text2", "Your answer to Claude's question", "Two or three sentences.", st.ai2 || st.grade);
      out.push(ta2);
      if (!st.ai2 && !st.grade) {
        const ansBtn = el("button", { type: "button", class: "btn coach-btn", onclick: () => { if (ta2.value.trim()) ask(ansBtn, [{ text: st.text }, { followUp: st.ai1.followUp, text: ta2.value }], "ai2"); else ta2.focus(); } }, "Answer");
        out.push(el("div", { class: "actions" }, ansBtn,
          el("button", { type: "button", class: "link", onclick: () => grade(st.ai1.grade) }, `Stop here and take "${GRADE_WORD[st.ai1.grade]}"`)), status);
        return out;
      }
    }
  }
  if (st.ai2) out.push(coachCard(st.ai2.grade, st.ai2.feedback, st.ai2.misconceptions, [list("Now covered", st.ai2.covered, "ok"), list("Still missing", st.ai2.gaps, "gap")]));

  // Without Claude: the key points, then grade yourself.
  if (st.revealed && !st.ai1) {
    out.push(el("div", { class: "reveal" }, el("h3", {}, "Key points a good explanation covers"),
      el("ul", { class: "plain bullets" }, (part.keyPoints || []).map((k) => el("li", { html: inline(k) }))),
      st.grade ? null : el("p", { class: "muted small" }, "How much of that did you say, without looking?")));
  }
  if (st.grade) out.push(verdict(st.grade, { good: "You can explain it.", mid: "Getting there.", bad: "Not yet: reread the lesson and try again next time." }[st.grade]));
  else out.push(final ? el("p", { class: "muted small" }, "Confirm Claude's grade, or pick another one if you disagree.") : null, selfGrade(final?.grade));
  return out;
}

// ---------- spot the bug: click the guilty line(s) ----------
function spot({ part, st, save, grade }) {
  const want = new Set(part.lines);
  const picked = new Set(st.picked || []);
  const done = !!st.grade;
  const holder = el("div");
  const draw = () => {
    const code = renderCode({ ...part.code, highlight: [] }, {
      onLineClick: done ? null : (n) => { picked.has(n) ? picked.delete(n) : picked.add(n); st.picked = [...picked]; save(); draw(); },
      lineClass: (n) => {
        if (!done) return picked.has(n) ? "picked" : "";
        if (want.has(n) && picked.has(n)) return "hit";
        if (want.has(n)) return "missed";
        return picked.has(n) ? "miss" : "";
      },
    });
    if (done) code.querySelectorAll("button").forEach((b) => (b.disabled = true));
    const hint = el("p", { class: "muted small" }, `Click the line${want.size > 1 ? "s" : ""} you suspect${want.size > 1 ? ` (${want.size} to find)` : ""}, then check.`);
    const check = el("button", {
      type: "button", class: "btn", disabled: picked.size === 0,
      onclick: () => {
        const hits = [...picked].filter((n) => want.has(n)).length, wrong = picked.size - hits;
        grade(hits === want.size && wrong === 0 ? "good" : hits > 0 ? "mid" : "bad");
      },
    }, "Check");
    holder.replaceChildren(code, ...(done ? [el("div", { class: "reveal" }, verdict(st.grade), prose(part.explanation))] : [hint, el("div", { class: "actions" }, check)]));
  };
  draw();
  return holder;
}

// ---------- order the steps ----------
function order({ part, st, seed, save, grade }) {
  const n = part.items.length;
  if (!st.order) {
    let o = seededOrder(n, seed);
    if (o.every((v, k) => v === k)) o = [...o.slice(1), o[0]]; // never start already solved
    st.order = o;
  }
  const done = !!st.grade;
  const list = el("ol", { class: "order" });
  const move = (from, to) => {
    if (to < 0 || to >= n) return;
    const o = [...st.order];
    const [x] = o.splice(from, 1);
    o.splice(to, 0, x);
    st.order = o; save(); draw(to);
  };
  let dragFrom = null;
  const draw = (focusPos) => {
    list.replaceChildren(...st.order.map((item, pos) => {
      const ok = item === pos;
      const li = el("li", {
        class: `order-item${done ? (ok ? " right" : " wrong") : ""}`, draggable: done ? null : "true",
        ondragstart: () => (dragFrom = pos), ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); if (dragFrom != null) move(dragFrom, pos); dragFrom = null; },
      },
        el("span", { class: "grip", "aria-hidden": "true" }, done ? (ok ? "✓" : String(item + 1)) : "⋮⋮"),
        el("span", { class: "order-text", html: inline(part.items[item]) }),
        done ? null : el("span", { class: "order-btns" },
          el("button", { type: "button", class: "icon", "aria-label": "Move up", disabled: pos === 0, onclick: () => move(pos, pos - 1) }, "↑"),
          el("button", { type: "button", class: "icon", "aria-label": "Move down", disabled: pos === n - 1, onclick: () => move(pos, pos + 1) }, "↓")));
      return li;
    }));
    if (focusPos != null) list.children[focusPos]?.querySelector("button:not(:disabled)")?.focus();
  };
  draw();
  if (done) {
    return [list, el("div", { class: "reveal" }, verdict(st.grade),
      el("h3", {}, "The right order"), el("ol", { class: "plain" }, part.items.map((t) => el("li", { html: inline(t) }))),
      prose(part.explanation))];
  }
  return [el("p", { class: "muted small" }, "Drag the steps, or use the arrows, then check."), list,
    el("div", { class: "actions" }, el("button", {
      type: "button", class: "btn",
      onclick: () => {
        const right = st.order.filter((item, pos) => item === pos).length;
        grade(right === n ? "good" : right >= n / 2 ? "mid" : "bad");
      },
    }, "Check"))];
}

// ---------- fill the blanks in code ----------
const norm = (s) => String(s).replace(/\s+/g, "").replace(/;$/, "");
function fill({ part, st, save, grade }) {
  const done = !!st.grade;
  st.values ??= [];
  const { file, startLine = 1, source } = part.code;
  const inputs = [];
  const lines = source.replace(/\n$/, "").split("\n").map((line, li) => {
    const bits = line.split(/\{\{(\d+)\}\}/);
    return el("span", { class: "ln", "data-n": String(startLine + li) }, bits.map((b, k) => {
      if (k % 2 === 0) return b;
      const idx = Number(b), answers = part.blanks[idx];
      const ok = done && answers.some((a) => norm(a) === norm(st.values[idx] || ""));
      const input = el("input", {
        class: `blank${done ? (ok ? " right" : " wrong") : ""}`, value: st.values[idx] || "", "aria-label": `Blank ${idx + 1}`,
        size: String(Math.max(4, ...answers.map((a) => a.length)) + 1), disabled: done, spellcheck: "false", autocomplete: "off",
      });
      input.addEventListener("input", () => { st.values[idx] = input.value; save(); });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); (inputs[inputs.indexOf(input) + 1] || checkBtn).focus(); } });
      inputs.push(input);
      return done && !ok ? [input, el("span", { class: "fix" }, answers[0])] : input;
    }));
  });
  const code = el("div", { class: "code" }, file ? el("div", { class: "file" }, file) : null, el("pre", {}, lines));
  const checkBtn = el("button", {
    type: "button", class: "btn",
    onclick: () => {
      const right = part.blanks.filter((answers, idx) => answers.some((a) => norm(a) === norm(st.values[idx] || ""))).length;
      grade(right === part.blanks.length ? "good" : right >= part.blanks.length / 2 ? "mid" : "bad");
    },
  }, "Check");
  if (done) return [code, el("div", { class: "reveal" }, verdict(st.grade), prose(part.explanation))];
  return [code, el("div", { class: "actions" }, checkBtn)];
}

// ---------- write code, run tests ----------
function challenge({ part, st, save, grade }) {
  st.code ??= part.starter;
  st.hints ??= 0;
  const out = el("div", { class: "results", "aria-live": "polite" });
  const host = el("div", { class: "editor" });
  const ed = mountEditor(host, { value: st.code, label: "Your solution", onChange: (v) => { st.code = v; save(); } });
  const run = async () => {
    runBtn.disabled = true;
    out.replaceChildren(el("p", { class: "muted" }, "Running…"));
    const r = await runTests(ed.getValue(), part.tests);
    runBtn.disabled = false;
    st.runs = (st.runs || 0) + 1;
    const passed = r.results.filter((t) => t.ok).length;
    set(out,
      r.error ? el("p", { class: "verdict bad" }, r.error) : el("p", { class: `verdict ${passed === r.results.length ? "good" : "bad"}` }, `${passed}/${r.results.length} tests pass`),
      el("ul", { class: "tests" }, r.results.map((t) => el("li", { class: t.ok ? "ok" : "ko" }, el("span", { "aria-hidden": "true" }, t.ok ? "✓ " : "✗ "), t.name, t.ok ? null : el("div", { class: "muted small" }, t.message)))),
      r.logs?.length ? el("pre", { class: "logs" }, r.logs.join("\n")) : null);
    if (!r.error && r.results.length && passed === r.results.length && !st.grade) {
      setTimeout(() => grade(st.gaveUp ? "bad" : st.hints > 0 ? "mid" : "good"), 600);
    }
    save();
  };
  ed.addKey("Ctrl-Enter", run);
  const runBtn = el("button", { type: "button", class: "btn", onclick: run }, "▶ Run tests");
  const hintsBox = el("div", { class: "hints" }, (part.hints || []).slice(0, st.hints).map((h, k) => el("div", { class: "hint" }, el("b", {}, `Hint ${k + 1}: `), el("span", { html: inline(h) }))));
  const actions = el("div", { class: "actions" }, runBtn,
    st.hints < (part.hints?.length || 0) && !st.grade ? el("button", { type: "button", class: "btn ghost", onclick: () => { st.hints++; save(); hintsBox.append(el("div", { class: "hint" }, el("b", {}, `Hint ${st.hints}: `), el("span", { html: inline(part.hints[st.hints - 1]) }))); if (st.hints >= part.hints.length) actions.children[1]?.remove(); } }, "Hint") : null,
    !st.grade ? el("button", { type: "button", class: "btn ghost", onclick: () => { st.gaveUp = true; grade("bad"); } }, "Show solution") : null,
    el("button", { type: "button", class: "link", onclick: () => { ed.setValue(part.starter); } }, "Reset code"),
    el("span", { class: "muted small kbd-hint" }, "Ctrl+Enter runs"));
  const parts = [host, actions, hintsBox, out];
  if (st.grade) {
    parts.push(el("div", { class: "reveal" },
      verdict(st.grade, st.gaveUp ? "Solution shown. Try writing it again from memory next time." : st.grade === "good" ? "All green, no hints." : "All green, with hints."),
      prose(part.explanation),
      el("details", { open: st.gaveUp || null }, el("summary", {}, "Reference solution"), renderCode({ source: part.solution }))));
  }
  return parts;
}

// ---------- XP toast ----------
function toast(text, grade) {
  const t = el("div", { class: `toast ${grade}`, role: "status" }, text);
  document.body.append(t);
  setTimeout(() => t.classList.add("gone"), 1400);
  setTimeout(() => t.remove(), 2000);
}
