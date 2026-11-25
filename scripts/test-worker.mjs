// Tests src/worker.js with a locally generated RSA key standing in for Cloudflare Access.
import assert from "node:assert/strict";
import { handleCoach, handleProgress, resetCertsCache, verifyAccessJwt } from "../src/worker.js";
import { readFileSync } from "node:fs";

const TEAM = "https://example.cloudflareaccess.com", AUD = "aud-123";
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "RS256" };
const fetchCerts = async (url) => { assert.equal(url, `${TEAM}/cdn-cgi/access/certs`); return new Response(JSON.stringify({ keys: [jwk] })); };
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
async function token(payload, { kid = "k1", key = privateKey } = {}) {
  const h = b64({ alg: "RS256", kid }), p = b64(payload);
  const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${h}.${p}`))).toString("base64url");
  return `${h}.${p}.${sig}`;
}
const kv = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; };
const env = (over = {}) => ({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, PROGRESS: kv(), ...over });
const exp = Math.floor(Date.now() / 1000) + 600;
const good = { aud: [AUD], email: "me@example.com", exp, iss: TEAM };
const req = (method, tok, body) => new Request("https://quiz.example/api/progress", { method, body, headers: tok ? { "Cf-Access-Jwt-Assertion": tok } : {} });
const progress = JSON.stringify({ version: 2, questions: {}, days: {} });

const cases = {
  "503 until configured": async () => assert.equal((await handleProgress(req("GET"), env({ ACCESS_AUD: "" }), fetchCerts)).status, 503),
  "401 without a token": async () => assert.equal((await handleProgress(req("GET"), env(), fetchCerts)).status, 401),
  "401 with a forged signature": async () => {
    const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"]);
    assert.equal((await handleProgress(req("GET", await token(good, { key: other.privateKey })), env(), fetchCerts)).status, 401);
  },
  "401 with the wrong audience": async () => assert.equal((await handleProgress(req("GET", await token({ ...good, aud: ["other"] })), env(), fetchCerts)).status, 401),
  "401 when expired": async () => assert.equal((await handleProgress(req("GET", await token({ ...good, exp: 1000 })), env(), fetchCerts)).status, 401),
  "PUT then GET round-trips, keyed by a hash": async () => {
    const e = env(), t = await token(good);
    assert.equal((await handleProgress(req("PUT", t, progress), e, fetchCerts)).status, 204);
    assert.equal(await (await handleProgress(req("GET", t), e, fetchCerts)).text(), progress);
    assert.ok([...e.PROGRESS.m.keys()][0].match(/^progress:[0-9a-f]{64}$/));
  },
  "GET with nothing stored returns null": async () => assert.equal(await (await handleProgress(req("GET", await token(good)), env(), fetchCerts)).text(), "null"),
  "a rotated signing key is picked up without waiting for the cache to expire": async () => {
    resetCertsCache();
    const rotated = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const jwk2 = { ...(await crypto.subtle.exportKey("jwk", rotated.publicKey)), kid: "k2", alg: "RS256" };
    let keys = [jwk], fetches = 0;
    const certs = async () => { fetches++; return new Response(JSON.stringify({ keys })); };
    const opts = (now) => ({ teamDomain: TEAM, aud: AUD, fetchImpl: certs, now });
    const t0 = Date.now();
    assert.equal(await verifyAccessJwt(await token(good), opts(t0)), "me@example.com");
    keys = [jwk, jwk2]; // Access rotates: new tokens are signed with k2
    const t2 = await token(good, { kid: "k2", key: rotated.privateKey });
    assert.equal(await verifyAccessJwt(t2, opts(t0 + 5_000)), null, "refetch is throttled to once a minute");
    assert.equal(await verifyAccessJwt(t2, opts(t0 + 90_000)), "me@example.com");
    assert.equal(fetches, 2);
    resetCertsCache();
  },
  "a token that isn't valid yet is refused": async () => assert.equal((await handleProgress(req("GET", await token({ ...good, nbf: exp })), env(), fetchCerts)).status, 401),
  "PUT rejects non-progress JSON": async () => assert.equal((await handleProgress(req("PUT", await token(good), "{}"), env(), fetchCerts)).status, 400),

  // ---------- coach ----------
  ...coachCases(),
};

function coachCases() {
  // Static files as the ASSETS binding would serve them. A small fixture site, so the tests don't depend on the
  // real quizzes (a fresh copy made with `npm run setup` has none).
  const fixtures = new URL("./fixtures/public/", import.meta.url);
  const ASSETS = { fetch: async (r) => {
    const path = new URL(r.url).pathname.slice(1);
    try { return new Response(readFileSync(new URL(path, fixtures))); } catch { return new Response("nope", { status: 404 }); }
  } };
  const coachEnv = (over = {}) => env({ ANTHROPIC_API_KEY: "test-key", ASSETS, ...over });
  const post = async (body, tok) => new Request("https://quiz.example/api/coach", { method: "POST", body: JSON.stringify(body), headers: { "Cf-Access-Jwt-Assertion": tok ?? await token(good) } });
  // A fake Anthropic client that records the request and returns a canned JSON reply.
  const fake = (reply, { stop = "end_turn" } = {}) => {
    const calls = [];
    return { calls, beta: { messages: { create: async (params) => { calls.push(params); return { stop_reason: stop, content: [{ type: "text", text: JSON.stringify(reply) }] }; } } } };
  };
  const quiz = JSON.parse(readFileSync(new URL("quizzes/index.json", fixtures)));
  const day = quiz.days[0].date;
  const qs = JSON.parse(readFileSync(new URL(`quizzes/${quiz.days[0].file}`, fixtures))).questions;
  const openQ = qs.find((q) => q.parts.some((p) => !p.type && !p.choices));
  const openPart = openQ.parts.findIndex((p) => !p.type && !p.choices);
  const choiceQ = qs.find((q) => q.parts[0].choices);
  const lib = JSON.parse(readFileSync(new URL("concepts.json", fixtures)));
  const graded = { grade: "mid", rubric: [], feedback: "ok", misconception: "" };

  return {
    "coach: 503 without the API key": async () => assert.equal((await handleCoach(await post({}), coachEnv({ ANTHROPIC_API_KEY: "" }), { fetchImpl: fetchCerts })).status, 503),
    "coach: 401 without a token": async () => assert.equal((await handleCoach(new Request("https://quiz.example/api/coach"), coachEnv(), { fetchImpl: fetchCerts })).status, 401),
    "coach: GET says it's available": async () => {
      const r = await handleCoach(new Request("https://quiz.example/api/coach", { headers: { "Cf-Access-Jwt-Assertion": await token(good) } }), coachEnv(), { fetchImpl: fetchCerts });
      assert.equal(r.status, 200);
    },
    "coach: grades an open part with the reference read from the files": async () => {
      const client = fake(graded);
      const r = await handleCoach(await post({ kind: "grade", date: day, qid: openQ.id, part: openPart, answer: "my answer" }), coachEnv(), { fetchImpl: fetchCerts, client });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), graded);
      const prompt = client.calls[0].messages[0].content;
      assert.ok(prompt.includes(openQ.parts[openPart].modelAnswer.slice(0, 40)), "reference answer in the prompt");
      assert.ok(prompt.includes("<learner_answer>\nmy answer"), "learner answer in the prompt");
      assert.equal(client.calls[0].model, "claude-opus-5-5");
      assert.equal(client.calls[0].output_config.format.type, "json_schema");
    },
    "coach: COACH_MODEL picks another model": async () => {
      const client = fake(graded);
      await handleCoach(await post({ kind: "grade", date: day, qid: openQ.id, part: openPart, answer: "x" }), coachEnv({ COACH_MODEL: "claude-sonnet-5-5" }), { fetchImpl: fetchCerts, client });
      assert.equal(client.calls[0].model, "claude-sonnet-5-5");
    },
    "coach: reads lesson checks too (a choice check is not graded)": async () => {
      const c = lib.concepts[0];
      const r = await handleCoach(await post({ kind: "grade", date: "lesson", qid: `concept-${c.slug}`, part: 0, answer: "x" }), coachEnv(), { fetchImpl: fetchCerts, client: fake(graded) });
      assert.equal(r.status, c.checks[0].modelAnswer ? 200 : 404);
    },
    "coach: refuses to grade a choice part": async () => {
      const r = await handleCoach(await post({ kind: "grade", date: day, qid: choiceQ.id, part: 0, answer: "x" }), coachEnv(), { fetchImpl: fetchCerts, client: fake(graded) });
      assert.equal(r.status, 404);
    },
    "coach: refuses a path outside the quizzes": async () => {
      const r = await handleCoach(await post({ kind: "grade", date: "../wrangler", qid: "x", part: 0, answer: "x" }), coachEnv(), { fetchImpl: fetchCerts, client: fake(graded) });
      assert.equal(r.status, 404);
    },
    "coach: explain it back, two rounds": async () => {
      const client = fake({ grade: "good", covered: ["a"], gaps: [], misconceptions: [], feedback: "ok", followUp: "" });
      const slug = lib.concepts[0].slug;
      const r = await handleCoach(await post({ kind: "explain", slug, turns: [{ text: "first" }, { followUp: "why?", text: "because" }] }), coachEnv(), { fetchImpl: fetchCerts, client });
      assert.equal(r.status, 200);
      const prompt = client.calls[0].messages[0].content;
      assert.ok(prompt.includes(lib.concepts[0].title) && prompt.includes("<follow_up_answer>\nbecause"));
    },
    "coach: a refusal becomes a clear error": async () => {
      const r = await handleCoach(await post({ kind: "explain", slug: lib.concepts[0].slug, turns: [{ text: "x" }] }), coachEnv(), { fetchImpl: fetchCerts, client: fake({}, { stop: "refusal" }) });
      assert.equal(r.status, 422);
    },
    "coach: daily limit": async () => {
      const e = coachEnv();
      const client = fake(graded);
      const body = { kind: "explain", slug: lib.concepts[0].slug, turns: [{ text: "x" }] };
      for (let i = 0; i < 80; i++) await handleCoach(await post(body), e, { fetchImpl: fetchCerts, client });
      assert.equal((await handleCoach(await post(body), e, { fetchImpl: fetchCerts, client })).status, 429);
      assert.equal(client.calls.length, 80);
    },
  };
}
let failed = 0;
for (const [name, fn] of Object.entries(cases)) {
  try { await fn(); } catch (e) { failed++; console.error(`✗ ${name}: ${e.message}`); }
}
if (failed) process.exit(1);
console.log(`OK: ${Object.keys(cases).length} worker tests.`);
