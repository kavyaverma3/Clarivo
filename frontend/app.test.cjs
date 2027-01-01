const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

// Exercise the real event handlers with a small DOM and a controllable API.
function createWorkspace(fetch) {
  class Element {
    constructor() {
      this.value = "";
      this.textContent = "";
      this.hidden = false;
      this.children = [];
      this.handlers = {};
      this.style = { setProperty() {} };
      this.dataset = {};
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    addEventListener(type, handler) { this.handlers[type] = handler; }
    get childNodes() { return this.children; }
    emit(type) { return this.handlers[type]?.({ preventDefault() {}, target: this }); }
    querySelector() { return this.child ||= new Element(); }
    setAttribute() {}
    removeAttribute() {}
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    focus() {}
    scrollIntoView() {}
  }
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  };
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const document = {
    querySelector: element,
    querySelectorAll: () => [],
    createElement: () => new Element(),
    createTextNode: (text) => ({ textContent: text }),
    documentElement: new Element(),
    body: new Element(),
  };
  const window = {
    setTimeout, clearTimeout, setInterval, clearInterval,
    matchMedia: () => ({ matches: false }),
    scrollTo() {},
  };
  let clipboardText = "";
  const navigator = { clipboard: { writeText: async (text) => { clipboardText = text; } } };
  const context = {
    document, window, navigator, localStorage, sessionStorage: localStorage, fetch,
    AbortController, Intl, console,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "app.js"), "utf8"), context);
  return { element, storage, clipboard: () => clipboardText };
}

function success(source, overrides = {}) {
  return {
    ok: true,
    json: async () => ({
      status: "success",
      analysis: {
        confirmed: [{ requirement: "Website", evidence: source }],
        unclear: [], missing: [],
        questions: [{ question: "When?", priority: "high", related_requirement: "Deadline" },
          { question: "When?", priority: "high", related_requirement: "Deadline" }],
        deliverables: [],
        readiness: { status: "clarification_required", reason: "Check details." },
        draft_brief: { project_overview: "Website", scope: ["Website"], pending_decisions: [] },
        ...overrides,
      },
    }),
  };
}

test("submits the exact message, saves results and deduplicates questions", async () => {
  const source = "  Website please.\n";
  let request;
  const { element, storage } = createWorkspace(async (url, options) => {
    request = { url, options };
    return success(source);
  });
  element("#clientMessage").value = source;
  await element("#analysisForm").emit("submit");
  assert.equal(request.url, "http://127.0.0.1:8000/api/analyze");
  assert.equal(JSON.parse(request.options.body).client_message, source);
  assert.equal(element("#results").hidden, false, element("#errorMessage").textContent);
  assert.equal(element("#questionsList").children.length, 1);
  assert.equal(JSON.parse(storage.get("clarivo.projects"))[0].source, source);
  element("#clientMessage").value = "Changed";
  element("#clientMessage").emit("input");
  assert.equal(element("#results").hidden, true);
});

test("rejects unsupported evidence and reports API errors", async () => {
  const invalid = createWorkspace(async () => success("Invented"));
  invalid.element("#clientMessage").value = "Website";
  await invalid.element("#analysisForm").emit("submit");
  assert.equal(invalid.element("#results").hidden, true);
  assert.match(invalid.element("#errorMessage").textContent, /exact evidence/);
  const failed = createWorkspace(async () => ({
    ok: false, status: 500, json: async () => ({ detail: "Model unavailable" }),
  }));
  failed.element("#clientMessage").value = "Website";
  await failed.element("#analysisForm").emit("submit");
  assert.equal(failed.element("#errorMessage").textContent, "Model unavailable");
});

test("validates empty input and preserves draft whitespace", async () => {
  let called = false;
  const { element, storage } = createWorkspace(async () => { called = true; });
  element("#clientMessage").value = "  ";
  await element("#analysisForm").emit("submit");
  assert.equal(called, false);
  assert.equal(element("#validationMessage").hidden, false);
  element("#clientMessage").value = "  Draft\n";
  element("#saveProjectDraftButton").emit("click");
  assert.equal(JSON.parse(storage.get("clarivo.projects"))[0].source, "  Draft\n");
});

test("rejects incomplete responses before displaying results", async () => {
  const { element } = createWorkspace(async () => ({
    ok: true, json: async () => ({ status: "success", analysis: { confirmed: [] } }),
  }));
  element("#clientMessage").value = "Website";
  await element("#analysisForm").emit("submit");
  assert.equal(element("#results").hidden, true);
  assert.match(element("#errorMessage").textContent, /unclear/);
});

test("signing out cancels an in-flight analysis", async () => {
  let signal;
  const { element } = createWorkspace((_url, options) => new Promise((_resolve, reject) => {
    signal = options.signal;
    signal.addEventListener("abort", () => {
      const error = new Error("Cancelled");
      error.name = "AbortError";
      reject(error);
    });
  }));
  element("#clientMessage").value = "Website";
  const pending = element("#analysisForm").emit("submit");
  element("#signOutButton").emit("click");
  await pending;
  assert.equal(signal.aborted, true);
  assert.equal(element("#loadingState").hidden, true);
  assert.equal(element("#results").hidden, true);
});

test("uses explicit bakery context for the overview, labels and default title", async () => {
  const source = "Make a website for my bakery business with a menu.";
  const { element, storage } = createWorkspace(async () => success(source, {
    confirmed: [{ requirement: "Website", evidence: "website" }],
    missing: [{ requirement: "Bakery business details", reason: "Further details are needed." }],
    questions: [{ question: "What are the bakery business details?", priority: "high", related_requirement: "Bakery business details" }],
    draft_brief: { project_overview: "Website", scope: ["Website"], pending_decisions: ["Bakery business details"] },
  }));
  element("#clientMessage").value = source;
  await element("#analysisForm").emit("submit");
  assert.equal(element("#briefOverview").value, "Website for a bakery business");
  assert.equal(element("#briefPending").value, "Specific bakery details");
  assert.equal(element("#missingList").children[0].children[0].textContent, "Specific bakery details");
  assert.equal(element("#questionsList").children[0].children[1].children[0].textContent, "What are the specific bakery details?");
  const saved = JSON.parse(storage.get("clarivo.projects"))[0];
  assert.equal(saved.title, "Bakery Website");
  assert.equal(saved.source, source);
});

test("keeps explicit titles and uses New Project without enough context", async () => {
  const { element, storage } = createWorkspace(async () => success("Build a website."));
  element("#clientMessage").value = "Build a website.";
  await element("#analysisForm").emit("submit");
  assert.equal(JSON.parse(storage.get("clarivo.projects"))[0].title, "New Project");
  const named = createWorkspace(async () => success("Build a website."));
  named.element("#clientMessage").value = "Build a website.";
  named.element("#projectTitle").value = "My chosen title";
  await named.element("#analysisForm").emit("submit");
  assert.equal(JSON.parse(named.storage.get("clarivo.projects"))[0].title, "My chosen title");
});

test("copying the final brief includes edits and preserves the original request", async () => {
  const source = "  Website please.\n";
  const { element, clipboard } = createWorkspace(async () => success(source));
  element("#clientMessage").value = source;
  await element("#analysisForm").emit("submit");
  element("#briefOverview").value = "Edited overview";
  element("#briefScope").value = "Edited scope";
  element("#briefPending").value = "Confirm deadline";
  await element("#copyBriefButton").emit("click");
  assert.match(clipboard(), /Edited overview/);
  assert.match(clipboard(), /Edited scope/);
  assert.match(clipboard(), /Confirm deadline/);
  assert.ok(clipboard().endsWith(source));
});