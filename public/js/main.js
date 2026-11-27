// Daily learnings: boot, header, views (Today, Browse, Stats) and keyboard shortcuts.

import { probeCoach } from "./coach.js";
import { MODE_LABEL, conceptLinks, concepts, renderCode, renderQuestion } from "./question.js";
import * as store from "./store.js";
import { $, $$, addDays, el, inline as inlineHtml, md as mdHtml, plural, today } from "./util.js";

let days = []; // [{ date, title, file }] newest first
const quizzes = {}; // date -> quiz
let all = []; // every question, with its date
let paths = []; // learning paths: ordered concept slugs
const view = { name: "today", day: null, mode: "all", concept: null };
const checkId = (slug) => `concept-${slug}`;
const explainId = (slug) => `explain-${slug}`;
const REVIEWS_PER_DAY = 6;
// Daily goal: as many questions as the newest quiz has outside the occasional build one, so it follows
// "daily.modes" in learnings.config.json (3 by default). store.DAILY_GOAL until a quiz exists.
let dailyGoal = store.DAILY_GOAL;

async function boot() {
  store.load();
  const index = await fetch("quizzes/index.json", { cache: "no-cache" }).then((r) => r.json());
  days = [...index.days].sort((a, b) => b.date.localeCompare(a.date));
  await Promise.all(days.map(async (d) => { quizzes[d.date] = await fetch(`quizzes/${d.file}`, { cache: "no-cache" }).then((r) => r.json()); }));
  all = days.flatMap((d) => quizzes[d.date].questions.map((q) => ({ ...q, date: d.date })));
  if (days.length) dailyGoal = Math.max(1, all.filter((q) => q.date === days[0].date && q.mode !== "build").length);
  // Concept lessons. Their "check yourself" questions join the pool, so a missed check comes back as a review.
  const lib = await fetch("concepts.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({ concepts: [] }));
  paths = lib.paths || [];
  for (const c of lib.concepts) {
    concepts.set(c.slug, c);
    if (c.checks?.length) all.push({ id: checkId(c.slug), mode: "topic", project: c.projects?.[0] || "concepts", tags: c.tags || [], title: `Check yourself: ${c.title}`, prompt: "", parts: c.checks, date: "lesson", lesson: c.slug });
    // "Explain it back": once tried, it joins the reviews like any question, so you re-explain it from memory later.
    all.push({
      id: explainId(c.slug), mode: "topic", project: c.projects?.[0] || "concepts", tags: c.tags || [], title: `Explain it back: ${c.title}`,
      prompt: "", date: "lesson", lesson: c.slug, explain: true, concepts: [c.slug],
      parts: [{ type: "explain", slug: c.slug, keyPoints: c.keyPoints?.length ? c.keyPoints : [c.summary] }],
    });
  }
  document.addEventListener("open-concept", ({ detail }) => { view.name = "learn"; view.concept = detail; render(); window.scrollTo({ top: 0 }); });

  const h = new URLSearchParams(location.hash.slice(1));
  view.name = ["today", "browse", "learn", "stats"].includes(h.get("v")) ? h.get("v") : "today";
  view.concept = concepts.has(h.get("c")) ? h.get("c") : null;
  view.day = days.some((d) => d.date === h.get("day")) ? h.get("day") : days[0]?.date;
  view.mode = h.get("mode") || "all";

  for (const b of $$(".nav button")) b.addEventListener("click", () => { view.name = b.dataset.view; view.concept = null; render(); window.scrollTo({ top: 0 }); });
  store.onChange(header);
  document.addEventListener("sync-status", ({ detail }) => {
    const s = $("#sync");
    s.textContent = { local: "Progress saved in this browser", syncing: "Syncing…", synced: "Progress synced", error: "Sync failed, saved locally" }[detail];
    s.dataset.state = detail;
  });
  store.sync.set("local");
  render();
  // Both run in the background, then redraw once: synced progress, and whether Claude can grade.
  Promise.all([store.sync.pull(), probeCoach()]).then(() => render());
  // Back on this tab after using another device: bring its answers in (only redraw if something changed).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && store.sync.status !== "local") store.sync.pull().then((got) => got && render());
  });
}

// ---------- header ----------
function header() {
  const xp = store.totalXp(), { lvl, into, need } = store.level(xp);
  const done = store.doneToday(), goal = dailyGoal;
  const pct = Math.min(1, done / goal);
  $("#streak").replaceChildren(el("span", { class: `flame${store.streak() ? "" : " cold"}`, "aria-hidden": "true" }, "🔥"), el("b", {}, String(store.streak())), el("span", { class: "muted" }, " day streak"));
  $("#level").replaceChildren(
    el("span", {}, el("b", {}, `Level ${lvl}`), el("span", { class: "muted" }, ` · ${xp} XP`)),
    el("span", { class: "bar", role: "progressbar", "aria-label": "Progress to next level", "aria-valuemin": "0", "aria-valuemax": String(need), "aria-valuenow": String(into) }, el("span", { style: `width:${(into / need) * 100}%` })));
  $("#goal").replaceChildren(
    el("span", { class: "ring", style: `--p:${pct}`, "aria-hidden": "true" }, pct >= 1 ? "✓" : ""),
    el("span", {}, el("b", {}, `${Math.min(done, goal)}/${goal}`), el("span", { class: "muted" }, " today")));
  $("#goal").title = `Daily goal: ${goal} questions`;
}

// ---------- views ----------
function render() {
  history.replaceState(null, "", `#v=${view.name}${view.name === "browse" ? `&day=${view.day}&mode=${view.mode}` : ""}${view.name === "learn" && view.concept ? `&c=${view.concept}` : ""}`);
  for (const b of $$(".nav button")) b.setAttribute("aria-current", b.dataset.view === view.name ? "page" : "false");
  header();
  const main = $("#main");
  main.replaceChildren(...[{ today: viewToday, browse: viewBrowse, learn: () => (view.concept ? viewLesson(view.concept) : viewLibrary()), stats: viewStats }[view.name]()].flat(Infinity).filter(Boolean));
}

const lastDay = (q) => store.attemptsOf(q.id).at(-1)?.day;
/** A due question gets a fresh attempt the first time it is shown on its review day. */
function freshIfDue(q) {
  const cur = store.entry(q.id)?.current;
  if (store.isDue(q.id) && (!cur || cur.finished || cur.day !== today())) store.startAttempt(q.id);
}

/** Questions due for review today, oldest first; reviews already answered today stay listed. */
function reviewList(shown) {
  const t = today();
  const skip = new Set(shown.map((q) => q.id));
  const due = all.filter((q) => !skip.has(q.id) && store.isDue(q.id));
  const reviewedToday = all.filter((q) => !skip.has(q.id) && !store.isDue(q.id) && store.entry(q.id)?.current?.review && lastDay(q) === t);
  const focused = (q) => ((q.concepts || [q.lesson]).some((c) => c && store.isFocus(c)) ? 0 : 1);
  const confident = (q) => (store.wasOverconfident(q.id) ? 0 : 1);
  due.sort((a, b) => focused(a) - focused(b) || confident(a) - confident(b) || store.entry(a.id).due.localeCompare(store.entry(b.id).due) || store.boxOf(a.id) - store.boxOf(b.id));
  const list = [...reviewedToday, ...due].slice(0, Math.max(REVIEWS_PER_DAY, reviewedToday.length));
  list.forEach(freshIfDue);
  return { list, more: Math.max(0, due.length - (list.length - reviewedToday.length)) };
}

const noQuizYet = () => el("section", { class: "intro" }, el("h2", {}, "No quiz yet"),
  el("p", { class: "muted" }, "The first quiz shows up here after the daily generator runs (see SETUP.md). Concept lessons appear as quizzes add them."));

function viewToday() {
  const t = today();
  if (!days.length) return noQuizYet();
  const day = days.find((d) => d.date <= t) || days[0];
  // Today's file: all of it. An older "latest" file (before 7:00): only what is new, or answered today.
  const todays = all.filter((q) => q.date === day.date && (day.date === t || !store.attemptsOf(q.id).length || lastDay(q) === t));
  todays.forEach(freshIfDue);
  const { list: reviews, more } = reviewList(todays);
  const finished = (q) => store.entry(q.id)?.current?.finished && store.attemptsOf(q.id).length > 0;
  const left = [...todays, ...reviews].filter((q) => !finished(q)).length;
  const backlog = all.filter((q) => q.date < day.date && !store.attemptsOf(q.id).length).length;
  const refresh = () => { const banner = $("#done-banner"); if (banner) banner.replaceWith(doneBanner()); };

  const doneBanner = () => {
    const remaining = [...todays, ...reviews].filter((q) => !finished(q)).length;
    if (remaining) return el("div", { id: "done-banner", class: "progress-line" }, `${plural(remaining, "question")} left today`);
    return el("div", { id: "done-banner", class: "celebrate" },
      el("div", { class: "big" }, "All done for today"),
      el("div", {}, `${store.streak()} day streak · ${store.days()[t]?.xp || 0} XP earned today`),
      backlog ? el("button", { type: "button", class: "btn ghost", onclick: () => { view.name = "browse"; view.day = days.find((d) => all.some((q) => q.date === d.date && !store.attemptsOf(q.id).length))?.date || view.day; render(); } }, `Keep going: ${plural(backlog, "older question")} not tried yet`) : null);
  };

  const focus = store.focusList().filter((f) => concepts.has(f));
  return [
    focus.length ? conceptLinks(focus, "Your focus:") : null,
    (() => {
      const p = paths.find((x) => { const st = pathState(x); return st.started && st.next; });
      if (!p) return null;
      const st = pathState(p);
      return el("div", { class: "dig" }, el("span", { class: "muted small" }, `${p.title} (${st.done}/${st.total}):`),
        el("button", { type: "button", class: "btn ghost small-btn", onclick: () => openLesson(st.next) }, `Continue: ${concepts.get(st.next).title} →`));
    })(),
    el("section", { class: "intro" },
      el("h2", {}, day.date === t ? "Today's quiz" : `Latest quiz · ${day.date}`),
      el("p", { class: "muted" }, day.title, day.date !== t ? " · today's quiz is written every morning" : ""),
      left ? doneBanner() : null),
    ...todays.map((q) => renderQuestion(q, { allowRetry: false, onChange: refresh })),
    reviews.length ? el("section", { class: "intro" },
      el("h2", {}, "Reviews"),
      el("p", { class: "muted" }, "Questions you missed or half-knew come back after 1 day, and ones you knew come back after 3, 7, 16, then 35 days. On a review, the choices are shuffled, and some questions come back from a different angle."),
      more ? el("p", { class: "muted small" }, `${more} more are due and will show up tomorrow, so reviews stay short.`) : null) : null,
    ...reviews.map((q) => renderQuestion(q, { allowRetry: false, showDate: true, onChange: refresh })),
    left ? null : doneBanner(),
  ];
}

function viewBrowse() {
  if (!days.length) return noQuizYet();
  const sel = el("select", { id: "day-select", "aria-label": "Quiz day" }, days.map((d) => el("option", { value: d.date, selected: d.date === view.day }, `${d.date} · ${d.title}`)));
  sel.addEventListener("change", () => { view.day = sel.value; render(); });
  const modes = ["all", "topic", "code", "architecture", "build"];
  const chips = el("div", { class: "chips", role: "group", "aria-label": "Mode" }, modes.map((m) => el("button", {
    type: "button", class: "chip", "aria-pressed": String(view.mode === m), onclick: () => { view.mode = m; render(); },
  }, m === "all" ? "All" : MODE_LABEL[m])));
  let list = all.filter((q) => q.date === view.day);
  if (view.mode !== "all") list = list.filter((q) => q.mode === view.mode);
  return [
    el("section", { class: "intro browse-bar" }, sel, chips),
    list.length ? list.map((q) => renderQuestion(q, { onChange: header })) : el("p", { class: "empty" }, "No question of this kind that day."),
  ];
}

function calibrationCard() {
  const c = store.calibration();
  const total = c.sure.n + c.unsure.n + c.guess.n;
  const row = (k, label) => {
    const { n, right } = c[k];
    const pct = n ? Math.round((right / n) * 100) : null;
    return el("div", { class: "bar-row" }, el("span", { class: "bar-label" }, label),
      el("span", { class: "bar wide", role: "img", "aria-label": `${label}: ${pct ?? 0}% right over ${n} answers` }, el("span", { style: `width:${pct ?? 0}%` })),
      el("span", { class: "muted small" }, n ? `${pct}% · ${n}` : "–"));
  };
  let verdict = total ? "A few more rated answers and this starts to mean something." : "Rate your confidence before answering to see this fill up.";
  if (c.sure.n >= 5) {
    const sure = c.sure.right / c.sure.n;
    verdict = sure >= 0.85 ? "When you're sure, you're almost always right. Nicely calibrated." : sure >= 0.65 ? "When you're sure, you're right most of the time, with some blind spots. They come first in your reviews." : "You're often wrong when you feel sure. Those are the questions worth slowing down on.";
  }
  const over = all.filter((q) => store.wasOverconfident(q.id));
  return el("section", { class: "card" }, el("h2", {}, "Confidence"),
    el("p", { class: "muted small" }, `How often you're right at each confidence level (${total} rated answers). ${verdict}`),
    el("div", { class: "bars" }, row("sure", "Sure"), row("unsure", "Unsure"), row("guess", "Guessing")),
    over.length ? [el("h3", {}, "Confidently wrong, last time"), el("ul", { class: "plain" }, over.map((q) => el("li", {}, el("a", { href: "#", onclick: (e) => { e.preventDefault(); goToQuestion(q); } }, q.title))))] : null);
}

// ---------- learning paths ----------
/** A step is done once its lesson's checks were answered well at least once. */
const stepDone = (slug) => store.attemptsOf(checkId(slug)).some((a) => a.grade === "good");
function pathState(path) {
  const done = path.steps.filter(stepDone).length;
  const next = path.steps.find((s) => !stepDone(s));
  return { done, total: path.steps.length, next, started: done > 0 || store.attemptsOf(checkId(path.steps[0])).length > 0 };
}
const openLesson = (slug) => { view.name = "learn"; view.concept = slug; render(); window.scrollTo({ top: 0 }); };

function pathCard(path) {
  const st = pathState(path);
  return el("article", { class: "card path" },
    el("div", { class: "meta" }, el("span", { class: "tag mode mode-topic" }, "Path"), el("span", { class: "spacer" }),
      el("span", { class: `badge ${st.done === st.total ? "mastered" : st.started ? "due" : "new"}` }, st.done === st.total ? "Completed" : `${st.done}/${st.total}`)),
    el("h2", {}, path.title),
    el("p", { class: "muted small" }, path.summary),
    el("ol", { class: "steps" }, path.steps.filter((s) => concepts.has(s)).map((s) => el("li", { class: stepDone(s) ? "done" : s === st.next ? "current" : "" },
      el("button", { type: "button", class: "link", onclick: () => openLesson(s) }, concepts.get(s).title)))),
    st.next ? el("div", { class: "actions" }, el("button", { type: "button", class: "btn", onclick: () => openLesson(st.next) }, st.started ? `Continue: ${concepts.get(st.next).title}` : "Start the path")) : null);
}

/** On a lesson page: where it sits in each path, and what comes next. */
function pathNav(slug) {
  return paths.filter((p) => p.steps.includes(slug)).map((p) => {
    const i = p.steps.indexOf(slug), next = p.steps[i + 1];
    return el("div", { class: "path-nav" },
      el("span", { class: "muted small" }, `${p.title} · step ${i + 1} of ${p.steps.length}`),
      next && concepts.has(next) ? el("button", { type: "button", class: "btn ghost small-btn", onclick: () => openLesson(next) }, `Next: ${concepts.get(next).title} →`) : el("span", { class: "muted small" }, "Last step"));
  });
}

// ---------- concepts ----------
function conceptStatus(slug) {
  const qs = all.filter((q) => q.concepts?.includes(slug) || q.lesson === slug);
  const tried = qs.filter((q) => store.attemptsOf(q.id).length);
  const avg = tried.length ? tried.reduce((s, q) => s + store.boxOf(q.id), 0) / tried.length : 0;
  let label = "Not started", cls = "new";
  if (tried.some((q) => store.lastGrade(q.id) !== "good")) { label = "Shaky"; cls = "due"; }
  else if (tried.length && avg >= 3) { label = "Solid"; cls = "mastered"; }
  else if (tried.length) { label = "Learning"; cls = ""; }
  return { qs, tried, avg, label, cls };
}

const focusBtn = (slug, after) => el("button", {
  type: "button", class: `btn ghost${store.isFocus(slug) ? " on mid" : ""}`, "aria-pressed": String(store.isFocus(slug)),
  title: "Focus concepts come first in reviews and are pinned on Today",
  onclick: () => { store.toggleFocus(slug); after(); },
}, store.isFocus(slug) ? "★ In focus" : "☆ Focus on this");

const goToQuestion = (q) => {
  if (q.lesson) { openLesson(q.lesson); setTimeout(() => $(`#q-${CSS.escape(q.id)}`)?.scrollIntoView({ block: "start" }), 50); return; }
  view.name = "browse"; view.day = q.date; view.mode = "all"; render();
  setTimeout(() => $(`#q-${CSS.escape(q.id)}`)?.scrollIntoView({ block: "start" }), 50);
};

function viewLibrary() {
  const order = { due: 0, new: 1, "": 2, mastered: 3 };
  const list = [...concepts.values()].map((c) => ({ c, s: conceptStatus(c.slug) }))
    .sort((a, b) => (store.isFocus(b.c.slug) - store.isFocus(a.c.slug)) || order[a.s.cls] - order[b.s.cls]);
  return [
    paths.length ? [el("section", { class: "intro" }, el("h2", {}, "Learning paths"),
      el("p", { class: "muted" }, "Lessons in order, for when a whole area feels shaky. A step counts as done once you get its checks right.")),
      el("div", { class: "concept-grid" }, paths.map(pathCard))] : null,
    el("section", { class: "intro" }, el("h2", {}, "Concepts"),
      el("p", { class: "muted" }, "Short lessons built from your own code, on the ideas behind the questions. Each one ends with a few checks, and the checks you miss come back as reviews. Shaky concepts come first.")),
    el("div", { class: "concept-grid" }, list.map(({ c, s }) => el("article", { class: "card concept" },
      el("div", { class: "meta" }, (c.projects || []).map((p) => el("span", { class: "tag" }, p)), el("span", { class: "spacer" }),
        store.isFocus(c.slug) ? el("span", { class: "badge due" }, "★ Focus") : null, el("span", { class: `badge ${s.cls}` }, s.label)),
      el("h2", {}, c.title),
      el("p", { class: "muted small" }, c.summary),
      el("span", { class: "bar wide", role: "img", "aria-label": `Average box ${s.avg.toFixed(1)} of 5` }, el("span", { style: `width:${(s.avg / 5) * 100}%` })),
      el("div", { class: "actions" },
        el("button", { type: "button", class: "btn", onclick: () => { view.concept = c.slug; render(); window.scrollTo({ top: 0 }); } }, "Open lesson"),
        el("span", { class: "muted small" }, `${s.tried.length}/${s.qs.length} questions tried`))))),
  ];
}

function viewLesson(slug) {
  const c = concepts.get(slug);
  const s = conceptStatus(slug);
  const check = all.find((q) => q.id === checkId(slug));
  const explainQ = all.find((q) => q.id === explainId(slug));
  const used = s.qs.filter((q) => !q.lesson);
  return [
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => { view.concept = null; render(); } }, "← All concepts")),
    pathNav(slug),
    el("article", { class: "card lesson" },
      el("div", { class: "meta" }, (c.projects || []).map((p) => el("span", { class: "tag" }, p)), (c.tags || []).map((t) => el("span", { class: "tag" }, t)),
        el("span", { class: "spacer" }), el("span", { class: `badge ${s.cls}` }, s.label)),
      el("h2", { class: "lesson-title" }, c.title),
      el("p", { class: "lead" }, c.summary),
      c.sections.map((sec) => [el("h3", {}, sec.heading), sec.body ? el("div", { class: "prose", html: mdHtml(sec.body) }) : null, sec.code ? renderCode(sec.code) : null]),
      c.sources?.length ? el("div", { class: "sources", html: `Sources: ${c.sources.map(inlineHtml).join(" · ")}` }) : null,
      el("div", { class: "actions" }, focusBtn(slug, render))),
    check ? [el("section", { class: "intro" }, el("h2", {}, "Check yourself"), el("p", { class: "muted small" }, "The checks you miss come back in your reviews.")), renderQuestion(check, { onChange: header })] : null,
    explainQ ? [el("section", { class: "intro" }, el("h2", {}, "Explain it back"),
      el("p", { class: "muted small" }, "Explaining is the real test of understanding. Write it without scrolling up, then get feedback. It comes back in your reviews, so you'll explain it again from memory.")),
      renderQuestion(explainQ, { onChange: header })] : null,
    used.length ? el("section", { class: "card" }, el("h2", {}, "Where it shows up in your quizzes"), el("ul", { class: "plain" }, used.map((q) => el("li", {},
      el("a", { href: "#", onclick: (e) => { e.preventDefault(); goToQuestion(q); } }, q.title),
      el("span", { class: "muted small" }, store.attemptsOf(q.id).length ? ` · last time: ${{ good: "got it", mid: "partly", bad: "missed" }[store.lastGrade(q.id)]}` : " · not tried yet"))))) : null,
    c.related?.length ? conceptLinks(c.related, "Related:") : null,
    pathNav(slug),
  ];
}

function viewStats() {
  const t = today();
  const tried = all.filter((q) => store.attemptsOf(q.id).length);
  const mastered = tried.filter((q) => store.boxOf(q.id) >= 4 && store.lastGrade(q.id) === "good");
  const dueNow = all.filter((q) => store.isDue(q.id)).length;
  const tile = (n, label) => el("div", { class: "tile" }, el("div", { class: "n" }, String(n)), el("div", { class: "muted small" }, label));

  // 12-week activity grid, Monday first.
  const weeks = 12, dayData = store.days();
  let start = addDays(t, -(weeks * 7 - 1));
  while (new Date(`${start}T12:00:00`).getDay() !== 1) start = addDays(start, -1);
  const cells = [];
  for (let d = start; d <= t; d = addDays(d, 1)) {
    const n = dayData[d]?.done || 0;
    cells.push(el("span", { class: `cell l${n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : 3}`, title: `${d}: ${plural(n, "answer")}` }));
  }

  // Mastery per project and per tag: average Leitner box of the questions tried.
  const groupBy = (key) => {
    const g = {};
    for (const q of all) for (const k of [q[key]].flat().filter(Boolean)) (g[k] ??= []).push(q);
    return Object.entries(g).map(([k, qs]) => {
      const tr = qs.filter((q) => store.attemptsOf(q.id).length);
      const avg = tr.length ? tr.reduce((s, q) => s + store.boxOf(q.id), 0) / tr.length : 0;
      return { k, n: qs.length, tried: tr.length, avg };
    }).sort((a, b) => b.n - a.n);
  };
  const bars = (rows) => el("div", { class: "bars" }, rows.map((r) => el("div", { class: "bar-row" },
    el("span", { class: "bar-label" }, r.k),
    el("span", { class: "bar wide", role: "img", "aria-label": `${r.k}: average box ${r.avg.toFixed(1)} of 5, ${r.tried} of ${r.n} tried` }, el("span", { style: `width:${(r.avg / 5) * 100}%` })),
    el("span", { class: "muted small" }, `${r.tried}/${r.n}`))));

  const weakest = tried.filter((q) => store.lastGrade(q.id) !== "good").slice(0, 6);
  const fileInput = el("input", { type: "file", accept: "application/json", class: "visually-hidden", id: "import-file" });
  fileInput.addEventListener("change", async () => {
    try { store.importJson(await fileInput.files[0].text()); render(); } catch (e) { alert(e.message); }
  });

  return [
    el("section", { class: "tiles" },
      tile(store.streak(), "day streak"), tile(store.totalXp(), "XP"), tile(`${tried.length}/${all.length}`, "questions tried"),
      tile(mastered.length, "mastered"), tile(dueNow, "due for review")),
    calibrationCard(),
    el("section", { class: "card" }, el("h2", {}, "Activity"), el("div", { class: "heat", style: `--weeks:${Math.ceil(cells.length / 7)}` }, cells)),
    el("section", { class: "card" }, el("h2", {}, "Mastery by project"), el("p", { class: "muted small" }, "Average box of the questions you tried (5 = you know it cold)."), bars(groupBy("project"))),
    el("section", { class: "card" }, el("h2", {}, "Mastery by topic"), bars(groupBy("tags").slice(0, 12))),
    weakest.length ? el("section", { class: "card" }, el("h2", {}, "To work on"), el("ul", { class: "plain" }, weakest.map((q) => el("li", {},
      el("a", { href: "#", onclick: (e) => { e.preventDefault(); goToQuestion(q); } }, q.title),
      el("span", { class: "muted small" }, ` · ${q.project} · next review ${store.entry(q.id).due}`))))) : null,
    settingsCard(),
    el("section", { class: "card" }, el("h2", {}, "Your data"),
      el("p", { class: "muted small", id: "sync-detail" }, store.sync.status === "synced" ? "Progress is synced to your private storage, so it follows you across devices." : "Progress is saved in this browser. Export it to move it to another device."),
      el("div", { class: "actions" },
        el("button", { type: "button", class: "btn ghost", onclick: () => { const a = el("a", { href: URL.createObjectURL(new Blob([store.exportJson()], { type: "application/json" })), download: `daily-learnings-${t}.json` }); a.click(); } }, "Export progress"),
        el("label", { class: "btn ghost", for: "import-file" }, "Import progress"), fileInput,
        el("button", { type: "button", class: "link danger", onclick: () => { if (confirm("Erase all progress, XP and streak?")) { store.resetAll(); render(); } } }, "Reset everything"))),
  ];
}

function settingsCard() {
  const toggle = (key, label, help) => {
    const id = `setting-${key}`;
    const cb = el("input", { type: "checkbox", id, checked: store.setting(key) });
    cb.addEventListener("change", () => store.setSetting(key, cb.checked));
    return el("div", { class: "setting" }, cb, el("div", {}, el("label", { for: id }, label), el("p", { class: "muted small" }, help)));
  };
  return el("section", { class: "card" }, el("h2", {}, "Settings"),
    toggle("recallFirst", "Answer before seeing the choices",
      "On multiple-choice questions, write your answer in a few words first, then pick. Recalling an answer sticks far better than recognizing it, and it stops the choices from giving the answer away."));
}

// ---------- keyboard ----------
const typing = (e) => e.target.closest?.("input, textarea, select, .CodeMirror, [contenteditable]");
function activeCard() {
  const focused = document.activeElement?.closest?.(".card[data-qid]");
  if (focused) return focused;
  return $$(".card[data-qid]").find((c) => {
    const r = c.getBoundingClientRect();
    return r.bottom > 80 && r.top < innerHeight && c.querySelector("[data-key]:not(:disabled), [data-reveal]");
  });
}
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
  if (/^[1-9]$/.test(e.key)) {
    const b = activeCard()?.querySelector(`[data-key="${e.key}"]:not(:disabled)`);
    if (b) { e.preventDefault(); b.click(); }
  } else if (e.key === "s" || e.key === "u" || e.key === "g") {
    const b = activeCard()?.querySelector(`.conf .conf-${{ s: "sure", u: "unsure", g: "guess" }[e.key]}`);
    if (b) { e.preventDefault(); b.click(); }
  } else if (e.key === "n" || e.key === "j" || e.key === "k") {
    const cards = $$(".card[data-qid]");
    const cur = cards.indexOf(activeCard());
    const next = e.key === "k" ? cards[Math.max(0, cur - 1)] : cards.find((c, i) => i > cur && (e.key === "j" || !c.querySelector(".outcome")));
    if (next) { e.preventDefault(); next.focus({ preventScroll: true }); next.scrollIntoView({ block: "start", behavior: "smooth" }); }
  } else if (e.key === "?") {
    $("#shortcuts").toggleAttribute("open");
  } else if (e.key === "Escape") {
    $("#shortcuts").removeAttribute("open");
  }
});

boot().catch((err) => { $("#main").replaceChildren(el("p", { class: "empty" }, `Could not load the quizzes: ${err.message}`)); });
