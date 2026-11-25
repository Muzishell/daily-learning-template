// The only server code, under /api/ (everything else is static assets, served without running this script):
// - GET/PUT /api/progress: quiz progress follows the learner across devices (KV).
// - GET/POST /api/coach: Claude grades open answers and runs "explain it back" (see coach.js).
//
// Identity comes from Cloudflare Access. We don't trust a plain header: we verify the signed
// Cf-Access-Jwt-Assertion token against the team's public keys, and check its audience and expiry.
// Until ACCESS_TEAM_DOMAIN and ACCESS_AUD are set, the routes answer 503 and the site stays local-only.
// The coach also needs the ANTHROPIC_API_KEY secret; without it, the site falls back to self-grading.

import Anthropic from "@anthropic-ai/sdk";
import { CoachError, DAILY_LIMIT, EXPLAIN_SCHEMA, GRADE_SCHEMA, MAX_ANSWER, askClaude, explainPrompt, gradePrompt, loadConcept, loadPart } from "./coach.js";

const MAX_BYTES = 10_000_000; // progress keeps your last answer and Claude's feedback per question; KV allows 25 MiB
const CERTS_TTL_MS = 60 * 60 * 1000;
const CERTS_MIN_REFRESH_MS = 60 * 1000; // an unknown kid refetches at most once a minute
let certsCache = { at: 0, url: "", keys: [] };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const b64urlBytes = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function accessKeys(teamDomain, fetchImpl, { refresh = false, now = Date.now() } = {}) {
  const url = `${teamDomain}/cdn-cgi/access/certs`;
  const age = now - certsCache.at;
  if (certsCache.url === url && age < (refresh ? CERTS_MIN_REFRESH_MS : CERTS_TTL_MS)) return certsCache.keys;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const { keys } = await res.json();
  certsCache = { at: now, url, keys };
  return keys;
}

/** For tests: forget the cached certs. */
export const resetCertsCache = () => { certsCache = { at: 0, url: "", keys: [] }; };

/** Returns the verified email, or null. Exported for tests. */
export async function verifyAccessJwt(token, { teamDomain, aud, now = Date.now(), fetchImpl = fetch }) {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;
  let header, payload;
  try { header = b64urlJson(h); payload = b64urlJson(p); } catch { return null; }
  if (header.alg !== "RS256") return null;
  // Access rotates its signing keys: a kid we haven't seen means our cached list is stale, so refetch it.
  let jwk = (await accessKeys(teamDomain, fetchImpl, { now })).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await accessKeys(teamDomain, fetchImpl, { refresh: true, now })).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const auds = [payload.aud].flat();
  if (!auds.includes(aud)) return null;
  if (typeof payload.exp !== "number" || payload.exp * 1000 < now) return null;
  if (typeof payload.nbf === "number" && payload.nbf * 1000 > now + 60_000) return null; // not valid yet (1 min clock skew)
  if (payload.iss && payload.iss !== teamDomain) return null;
  return typeof payload.email === "string" ? payload.email : null;
}

const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The verified email behind the request, or null. */
async function identify(request, env, fetchImpl) {
  return verifyAccessJwt(request.headers.get("Cf-Access-Jwt-Assertion"), {
    teamDomain: env.ACCESS_TEAM_DOMAIN.replace(/\/$/, ""), aud: env.ACCESS_AUD, fetchImpl,
  }).catch(() => null);
}

export async function handleProgress(request, env, fetchImpl = fetch) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !env.PROGRESS) return json({ error: "sync not configured" }, 503);
  const email = await identify(request, env, fetchImpl);
  if (!email) return json({ error: "unauthenticated" }, 401);
  // Key by a hash: the KV listing never shows the address.
  const key = `progress:${await sha256(email.toLowerCase())}`;

  if (request.method === "GET") {
    const value = await env.PROGRESS.get(key);
    return new Response(value ?? "null", { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  if (request.method === "PUT") {
    const body = await request.text();
    if (body.length > MAX_BYTES) return json({ error: "too large" }, 413);
    let parsed;
    try { parsed = JSON.parse(body); } catch { return json({ error: "not JSON" }, 400); }
    if (parsed?.version !== 2 || typeof parsed.questions !== "object") return json({ error: "not a progress file" }, 400);
    await env.PROGRESS.put(key, body);
    return new Response(null, { status: 204 });
  }
  return json({ error: "method not allowed" }, 405);
}

/**
 * GET answers whether the coach is available. POST body:
 * - { kind: "grade", date, qid, variant, part, answer }: grade an open part against its reference and rubric;
 * - { kind: "explain", slug, turns: [{ text }, { followUp, text }?] }: feedback on an explanation of a lesson.
 * `opts.client` replaces the Anthropic client in tests.
 */
export async function handleCoach(request, env, { fetchImpl = fetch, client } = {}) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !env.ANTHROPIC_API_KEY) return json({ error: "coach not configured" }, 503);
  const email = await identify(request, env, fetchImpl);
  if (!email) return json({ error: "unauthenticated" }, 401);
  if (request.method === "GET") return json({ ok: true, model: "Claude" });
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

  const raw = await request.text();
  if (raw.length > 4 * MAX_ANSWER) return json({ error: "too large" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "not JSON" }, 400); }

  // A daily cap per person, so a bug that loops can't run up the bill. KV counts are approximate, which is fine here.
  if (env.PROGRESS) {
    const key = `coach:${await sha256(email.toLowerCase())}:${new Date().toISOString().slice(0, 10)}`;
    const used = Number(await env.PROGRESS.get(key)) || 0;
    if (used >= DAILY_LIMIT) return json({ error: `Daily limit of ${DAILY_LIMIT} Claude calls reached. Self-grade for today.` }, 429);
    await env.PROGRESS.put(key, String(used + 1), { expirationTtl: 2 * 86400 });
  }

  const origin = new URL(request.url).origin;
  try {
    if (body.kind === "grade") {
      const found = await loadPart(env.ASSETS, origin, body);
      if (!found) return json({ error: "no open part with a reference answer here" }, 404);
      const out = await askClaude({ apiKey: env.ANTHROPIC_API_KEY, client, prompt: gradePrompt(found, body.answer), schema: GRADE_SCHEMA, model: env.COACH_MODEL || undefined });
      return json(out);
    }
    if (body.kind === "explain") {
      const c = await loadConcept(env.ASSETS, origin, body.slug);
      const turns = Array.isArray(body.turns) ? body.turns.slice(0, 2) : [];
      if (!c) return json({ error: "unknown concept" }, 404);
      if (!turns.length) return json({ error: "nothing to evaluate" }, 400);
      const out = await askClaude({ apiKey: env.ANTHROPIC_API_KEY, client, prompt: explainPrompt(c, turns), schema: EXPLAIN_SCHEMA, model: env.COACH_MODEL || undefined });
      return json(out);
    }
    return json({ error: "unknown kind" }, 400);
  } catch (e) {
    if (e instanceof CoachError) return json({ error: e.message }, e.status);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "The Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret." }, 502);
    if (e instanceof Anthropic.PaymentRequiredError) return json({ error: "The Anthropic account is out of credits." }, 502);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "Claude is rate limited right now. Try again in a minute." }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: `Claude API error (${e.status ?? "network"}). Try again.` }, 502);
    return json({ error: "Couldn't reach Claude. Try again." }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/progress") return handleProgress(request, env);
    if (url.pathname === "/api/coach") return handleCoach(request, env);
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    return env.ASSETS.fetch(request);
  },
};
