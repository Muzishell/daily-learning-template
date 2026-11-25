// Talks to /api/coach (the private Worker route that asks Claude). When the route isn't there
// (local preview, or no API key set yet), `available` stays false and the site keeps self-grading.

export const coach = { available: false };

export async function probeCoach() {
  try {
    const r = await fetch("api/coach", { headers: { accept: "application/json" }, cache: "no-store" });
    coach.available = r.ok && !!r.headers.get("content-type")?.includes("json");
  } catch { coach.available = false; }
  return coach.available;
}

async function post(body) {
  let r;
  try {
    r = await fetch("api/coach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error("Couldn't reach the server. Check your connection."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

/** → { grade, rubric: [{ covered, note }], feedback, misconception } */
export const gradeAnswer = ({ date, qid, variant, part, answer }) => post({ kind: "grade", date, qid, variant, part, answer });

/** turns: [{ text }, { followUp, text }?] → { grade, covered, gaps, misconceptions, feedback, followUp } */
export const explainBack = ({ slug, turns }) => post({ kind: "explain", slug, turns });
