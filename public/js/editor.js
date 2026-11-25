// In-browser editor (CodeMirror 5, vendored) and a sandboxed test runner (Web Worker, killed on timeout).

let cmPromise = null;
function loadCodeMirror() {
  cmPromise ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "vendor/codemirror/codemirror.css";
    document.head.append(css);
    const s = document.createElement("script");
    s.src = "vendor/codemirror/codemirror.min.js";
    s.onload = () => (window.CodeMirror ? resolve(window.CodeMirror) : reject(new Error("CodeMirror missing")));
    s.onerror = () => reject(new Error("Could not load the editor"));
    document.head.append(s);
  });
  return cmPromise;
}

/**
 * Mounts an editor in `host`. Returns { getValue, setValue, focus }.
 * Falls back to a plain textarea if the editor script cannot load.
 */
export function mountEditor(host, { value, onChange, label = "Code editor" }) {
  const ta = document.createElement("textarea");
  ta.className = "editor-fallback";
  ta.value = value;
  ta.spellcheck = false;
  ta.setAttribute("aria-label", label);
  host.append(ta);
  let cm = null;
  ta.addEventListener("input", () => onChange?.(ta.value));
  loadCodeMirror()
    .then((CodeMirror) => {
      cm = CodeMirror.fromTextArea(ta, {
        mode: "javascript",
        lineNumbers: true,
        indentUnit: 2,
        tabSize: 2,
        matchBrackets: true,
        autoCloseBrackets: true,
        viewportMargin: Number.POSITIVE_INFINITY,
        extraKeys: { Tab: (c) => c.execCommand(c.somethingSelected() ? "indentMore" : "insertSoftTab"), "Shift-Tab": "indentLess" },
      });
      cm.getInputField().setAttribute("aria-label", label);
      cm.on("change", () => onChange?.(cm.getValue()));
    })
    .catch(() => { /* keep the textarea */ });
  return {
    getValue: () => (cm ? cm.getValue() : ta.value),
    setValue: (v) => (cm ? cm.setValue(v) : (ta.value = v)),
    addKey: (key, fn) => {
      ta.addEventListener("keydown", (e) => { if (matches(e, key)) { e.preventDefault(); fn(); } });
      cmPromise?.then(() => cm?.addKeyMap({ [key]: fn })).catch(() => {});
    },
  };
}
const matches = (e, key) => key === "Ctrl-Enter" && (e.ctrlKey || e.metaKey) && e.key === "Enter";

// ---------- runner ----------
const WORKER_SRC = `
const fmt = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v); } catch { return String(v); } };
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const assert = {
  ok(v, msg) { if (!v) throw new Error(msg || "expected a truthy value, got " + fmt(v)); },
  equal(a, b, msg) { if (a !== b) throw new Error(msg || "expected " + fmt(b) + ", got " + fmt(a)); },
  deepEqual(a, b, msg) { if (!deepEqual(a, b)) throw new Error(msg || "expected " + fmt(b) + ", got " + fmt(a)); },
  async rejects(p, msg) { try { await (typeof p === "function" ? p() : p); } catch { return; } throw new Error(msg || "expected a rejection"); },
  throws(fn, msg) { try { fn(); } catch { return; } throw new Error(msg || "expected an exception"); },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
self.onmessage = async ({ data }) => {
  const logs = [];
  const log = (...a) => logs.push(a.map(fmt).join(" "));
  const consoleProxy = { log, info: log, warn: log, error: log };
  const tests = [];
  const test = (name, fn) => tests.push({ name, fn });
  const results = [];
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction("test", "assert", "sleep", "console", data.code + "\\n;\\n" + data.tests)(test, assert, sleep, consoleProxy);
  } catch (e) {
    self.postMessage({ error: "Your code does not run: " + (e && e.message ? e.message : String(e)), results, logs });
    return;
  }
  for (const t of tests) {
    try { await t.fn(); results.push({ name: t.name, ok: true }); }
    catch (e) { results.push({ name: t.name, ok: false, message: e && e.message ? e.message : String(e) }); }
  }
  self.postMessage({ results, logs });
};`;

let workerUrl = null;
/** Runs `code` then the `tests` script (which calls test(name, fn) and assert.*). Resolves { results, logs, error }. */
export function runTests(code, tests, timeoutMs = 4000) {
  workerUrl ??= URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
  return new Promise((resolve) => {
    const w = new Worker(workerUrl);
    const timer = setTimeout(() => {
      w.terminate();
      resolve({ results: [], logs: [], error: `Stopped after ${timeoutMs / 1000} s: an infinite loop, or a promise that never settles?` });
    }, timeoutMs);
    w.onmessage = ({ data }) => { clearTimeout(timer); w.terminate(); resolve(data); };
    w.onerror = (e) => { clearTimeout(timer); w.terminate(); resolve({ results: [], logs: [], error: e.message || "Syntax error" }); e.preventDefault(); };
    w.postMessage({ code, tests });
  });
}
