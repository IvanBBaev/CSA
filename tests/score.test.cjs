const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
let attemptSequence = 0;

const app = new vm.Script(readFileSync(path.join(__dirname, "../site/app.js"), "utf8"), {
  filename: "site/app.js",
});
const options = ["A", "B", "C", "D"].map((letter) => ({ letter, text: "Shape " + letter }));
const single = { id: 11, type: "single", text: "Pick the circle.", options, correct: ["B"] };

// Drive the app through its event handlers with in-memory storage and a synthetic bank.
function element() {
  const classes = new Set();
  return {
    children: [], dataset: {}, firstChild: {}, style: { setProperty() {} },
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      contains: (value) => classes.has(value),
      toggle(value, on = !classes.has(value)) {
        if (on) classes.add(value);
        else classes.delete(value);
      },
    },
    set className(value) {
      classes.clear();
      for (const token of value.split(" ")) classes.add(token);
    },
    set innerHTML(value) {
      this.html = value;
      for (const child of this.children) child.parentNode = null;
      this.children = [];
    },
    get innerHTML() { return this.html ?? ""; },
    appendChild(value) { this.children.push(value); value.parentNode = this; },
    addEventListener(name, callback) { this["on" + name] = callback; },
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
    scrollIntoView() {},
    click() { if (!this.disabled) this.onclick(); },
  };
}

async function boot(bank, storage) {
  const nodes = new Map();
  function createElement(tag) {
    const node = element();
    node.tagName = tag.toUpperCase();
    node.contains = (target) => node === target || node.children.includes(target);
    node.closest = (selector) => tag === "button" && selector.includes("button") ? node : null;
    node.focus = () => { document.activeElement = node; };
    return node;
  }
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, createElement((id.endsWith("Btn") || id === "homeBrand") ? "button" : "div"));
    return nodes.get(id);
  }
  get("incSingle").checked = get("incMulti").checked = true;
  get("gridPanel").classList.add("hidden");
  const document = { ...element(), documentElement: element(), createElement, getElementById: get };
  get.focused = () => document.activeElement;
  get.press = (key, extra = {}) => {
    const target = document.activeElement ?? document;
    let prevented = false;
    document.onkeydown({ key, target, preventDefault() { prevented = true; }, ...extra });
    if (!prevented && key === "Enter" && target.tagName === "BUTTON") target.click();
    return prevented;
  };
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  let now = 0;
  get.advance = (ms) => { now += ms; };
  get.setHidden = (hidden) => {
    document.hidden = hidden;
    document.onvisibilitychange();
  };
  app.runInNewContext({
    performance: { now: () => now },
    crypto: { getRandomValues(pair) { pair[0] = ++attemptSequence; return pair; } },
    document, localStorage, window: { addEventListener(type, fn) { get["on" + type] = fn; }, scrollTo() {} },
    fetch: typeof bank === "function" ? bank : async () => ({ ok: true, json: async () => bank }),
    confirm: (message) => get.confirm?.(message) ?? true,
    setInterval(callback, period) {
      get.tick = (delay = period) => { get.advance(delay); callback(); };
      return 1;
    },
    clearInterval() {},
    AbortController,
    setTimeout(callback, delay) {
      if (delay === 20000) get.expire = callback;
      return delay;
    },
    clearTimeout(id) { if (id === 20000) get.expire = undefined; },
  });
  await new Promise(setImmediate);
  return get;
}

for (const [correct, graded, skipped, expected, passed] of [
  [0, 0, 2, 0, false],
  [0, 1, 1, 0, false],
  [1, 408, 0, 0.2, false],
  [1, 219, 0, 0.5, false],
  [6, 11, 0, 54.5, false],
  [11, 20, 0, 55, false],
  [6, 10, 0, 60, false],
  [16, 23, 0, 69.5, false],
  [275, 393, 0, 69.9, false],
  [7, 10, 0, 70, true],
  [7, 10, 4, 70, true],
  [12, 17, 0, 71, true],
  [218, 219, 0, 99.5, true],
  [10, 10, 0, 100, true],
]) {
  test(`${correct}/${graded} with ${skipped} skipped: verdict, score and history agree`, async () => {
    const bank = Array.from({ length: graded + skipped }, (_, i) => ({ ...single, id: i + 1 }));
    const order = bank.map((q) => q.id);
    const answers = Object.fromEntries(order.slice(0, graded).map((id) => [id, [id <= correct ? "B" : "A"]]));
    const storage = new Map([["csa.session", JSON.stringify({ order, answers, mode: "exam" })]]);
    const get = await boot(bank, storage);
    get("resumeBtn").click();
    get("finishBtn").click();
    assert.equal(get("scorePct").textContent, expected + "%");
    assert.equal(get("verdict").textContent.includes("Pass-ready"), passed);
    assert.equal(get("verdict").textContent === "No answers to grade.", graded === 0);
    const needed = Math.floor((graded * 70 + 99) / 100);
    assert.equal(get("scoreBasis").textContent, graded
      ? `${correct} correct out of ${graded} graded. The 70% target requires ${needed} out of ${graded}.`
      : "Choose “Answer skipped questions” to try again.");
    if (!graded) assert.equal(get("retrySkippedBtn").disabled, false);
    assert.equal(get("verdict").textContent.includes("Almost there"),
      !passed && graded > 0 && correct * 100 >= 55 * graded);
    assert.equal(get("rSkipped").textContent, skipped);
    const stats = JSON.parse(storage.get("csa.stats"));
    assert.deepEqual([stats.lastPct, stats.best, stats.worst, ...stats.history], Array(4).fill(expected));
    get("newBtn").click();
    const chart = get("statHistory").innerHTML;
    assert.equal(chart.includes("dot-ok"), passed);
    assert.ok(chart.includes("avg " + expected + "%"));
  });
}

test("duplicate selections in a restored multiple answer cannot push a score to 70%", async () => {
  const bank = Array.from({ length: 10 }, (_, i) => ({ ...single, id: i + 1 }));
  bank[6] = { ...single, id: 7, type: "multi", correct: ["A", "C"] };
  const order = bank.map((q) => q.id);
  const answers = Object.fromEntries(order.map((id) => [id, [id <= 6 ? "B" : "A"]]));
  answers[7] = ["A", "A"];
  const storage = new Map([["csa.session", JSON.stringify({ order, answers, mode: "exam" })]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  assert.equal(get("scorePct").textContent, "60%");
  assert.equal(get("rCorrect").textContent, 6);
});

test("joiners and marks survive in readable image text and the fallback", async () => {
  const imageAlt = "A developer 👩\u200d💻 beside an airplane ✈\ufe0f.";
  const get = await boot([{ ...single, image: "images/item.png", imageAlt }], new Map());
  get("startBtn").click();
  const figure = get("qImage");
  assert.equal(figure.children[0].alt, imageAlt);
  figure.children[0].onerror();
  assert.equal(figure.children[0].textContent, "Image unavailable. " + imageAlt);
});

test("illustration paths accept a complete surrogate pair and escape URL delimiters", async () => {
  const image = "images/\ud83d\udfe2#1?.png";
  const get = await boot([{ ...single, image, imageAlt: "Green circle." }], new Map());
  get("startBtn").click();
  assert.equal(get("qImage").children[0].src, "images/%F0%9F%9F%A2%231%3F.png");
});

test("images expose their description, survive a late error, and clear on a text question", async () => {
  const first = { ...single, image: "images/one diagram.png", imageAlt: "A circle above a square." };
  const second = { ...single, id: 12, image: "images/two.png", imageAlt: "Two nested squares." };
  const get = await boot([first, second, { ...single, id: 13 }], new Map());
  get("startBtn").click();
  const figure = get("qImage");
  const [image] = figure.children;
  assert.equal(image.src, "images/one%20diagram.png");
  assert.equal(image.alt, first.imageAlt);
  get("nextBtn").click();
  image.onerror();
  assert.equal(figure.children[0].alt, second.imageAlt);
  figure.children[0].onerror();
  assert.equal(figure.children[0].textContent, "Image unavailable. " + second.imageAlt);
  get("nextBtn").click();
  assert.ok(figure.classList.contains("hidden"));
  assert.equal(figure.children.length, 0);
});

test("missed image questions have a full-size link with an accessible name", async () => {
  const imageQuestion = { ...single, image: "images/one diagram.png", imageAlt: "A star inside a circle." };
  const get = await boot([imageQuestion, { ...single, id: 12 }], new Map());
  get("startBtn").click();
  assert.equal(get("qImage").children.length, 1);
  get("qOptions").children[0].click();
  get("finishBtn").click();
  const [wrong, skipped] = get("reviewList").children;
  const figure = wrong.children[1].children.find((child) => child.classList.contains("qimage"));
  const [viewport, link] = figure.children;
  assert.equal(viewport.children[0].alt, imageQuestion.imageAlt);
  assert.equal(link.href, "images/one%20diagram.png");
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.match(link["aria-label"], /question 11 .*new tab/);
  assert.ok(!skipped.children[1].children.some((child) => child.classList.contains("qimage")));
});

async function historyView(stats) {
  const storage = new Map([["csa.stats", JSON.stringify(stats)]]);
  const get = await boot([single], storage);
  assert.equal(storage.get("csa.stats"), JSON.stringify(stats));
  return get;
}

test("the accessible table and chart share the latest 30 scores and lifetime attempt numbers", async () => {
  const history = [...Array(28).fill(60), 69.5, 70];
  const stamp = Date.UTC(2026, 8, 3, 12);
  const get = await historyView({ attempts: 43, history, histAt: [stamp] });
  const html = get("statHistory").innerHTML;
  assert.match(html, /<summary>View scores as a table<\/summary>/);
  assert.match(html, /<caption>Recent scores, oldest first<\/caption>/);
  assert.equal((html.match(/<th scope="col">/g) || []).length, 4);
  assert.equal((html.match(/<th scope="row">/g) || []).length, 30);
  assert.equal((html.match(/<circle /g) || []).length, 30);
  assert.match(html, /<title>Attempt 14 · #14: 60%/);
  assert.ok(html.includes('<th scope="row">42</th><td>Not recorded</td><td>69.5%</td><td>Below</td>'));
  const date = new Date(stamp).toLocaleDateString();
  assert.ok(html.includes('<th scope="row">43</th><td>' + date + '</td><td>70%</td><td>Met</td>'));
  assert.ok(html.includes("Attempt 43 · " + date + ": 70%"));
  get("scoreRows").open = true;
  get("dedupe").onchange();
  assert.ok(get("statHistory").innerHTML.includes('<details id="scoreRows" open>'));
});

test("older histories handle missing dates, zero scores and a longer retained window", async () => {
  const get = await historyView({ history: [25, ...Array(30).fill(0)], histAt: [null, 9e15] });
  const html = get("statHistory").innerHTML;
  assert.doesNotMatch(html, /25%|Invalid Date/);
  assert.equal((html.match(/<td>Not recorded<\/td>/g) || []).length, 30);
  assert.match(html, /<th scope="row">2<\/th>/);
  assert.match(html, /<th scope="row">31<\/th>/);
  assert.match(html, /<td>0%<\/td>/);
});

test("no history or malformed scores leave both history views empty", async () => {
  for (const history of [[], null, {}, [101], [-1], [70, "60"], ["<b>70</b>"]]) {
    const get = await historyView({ history });
    assert.equal(get("statHistory").innerHTML, "");
    assert.equal(get("statHistory").classList.contains("hidden"), true);
  }
});

const historyKey = "csa.stats";
const scores = {
  attempts: 43, best: 100, worst: 0, history: [69.5, 70], histAt: [1000], lastPct: 70,
};
const historyBackup = { app: "CSA", version: 1, stats: scores };

async function importHistory(get, file) {
  const input = get("historyFile");
  input.files = [typeof file === "string" ? { size: file.length, text: async () => file } : file];
  await input.onchange();
  assert.equal(input.disabled, false);
  assert.equal(input.value, "");
  return get("historyStatus").textContent;
}

test("a local download and restore round trip copies scores and no session or theme", async () => {
  const source = new Map([
    [historyKey, JSON.stringify({ ...scores, unknown: "private value" })],
    ["csa.session", JSON.stringify({ mode: "exam", order: [11], answers: { 11: ["C"] } })],
    ["csa.theme", "light"],
  ]);
  const get = await boot([single], source);
  let link;
  get("historyDownload").onclick = () => { link = get("historyDownload").href; };
  get("historyExport").click();
  assert.match(link, /^data:application\/json;charset=utf-8,/);
  const json = decodeURIComponent(link.split(",")[1]);
  assert.deepEqual(JSON.parse(json), historyBackup);
  assert.equal(get("historyDownload").href, undefined);
  const progress = JSON.stringify({ mode: "practice", order: [11], answers: {} });
  const target = new Map([["csa.session", progress], ["csa.theme", "dark"]]);
  const restored = await boot([single], target);
  let question;
  restored.confirm = (message) => { question = message; return true; };
  assert.match(await importHistory(restored, json), /History restored/);
  assert.match(question, /43 attempts/);
  assert.deepEqual(JSON.parse(target.get(historyKey)), scores);
  assert.equal(target.get("csa.session"), progress);
  assert.equal(target.get("csa.theme"), "dark");
  assert.equal(restored("statAttempts").textContent, 43);
  assert.equal(restored("statBest").textContent, "100%");
  assert.equal(restored("statWorst").textContent, "0%");
});

test("wrong app, invalid data and oversized backups never reach confirmation", async () => {
  const original = JSON.stringify(scores);
  const storage = new Map([[historyKey, original]]);
  const get = await boot([single], storage);
  let asked = 0;
  let read = 0;
  get.confirm = () => { asked++; return true; };
  const broken = [
    { attempts: 1 }, { attempts: 1.5 }, { history: [] }, { history: [null] },
    { history: [101] }, { history: [-1] }, { history: ["70"] }, { history: Array(31).fill(60) },
    { best: 65 }, { worst: 80 }, { attempts: 2, best: 71, worst: 69.5 },
    { histAt: [1, 2, 3] }, { histAt: ["day"] }, { histAt: [9e15] },
  ];
  for (const file of [
    "{", "null", JSON.stringify({ ...historyBackup, app: "CAD" }),
    JSON.stringify({ ...historyBackup, version: 2 }),
    { size: 32769, text: async () => { read++; return JSON.stringify(historyBackup); } },
    { size: 2, text: async () => { throw new Error("unreadable"); } },
    ...broken.map((change) => JSON.stringify({ ...historyBackup, stats: { ...scores, ...change } })),
  ]) {
    assert.match(await importHistory(get, file), /valid CSA history/);
    assert.equal(storage.get(historyKey), original);
  }
  assert.equal(asked, 0);
  assert.equal(read, 0);
});

test("cancellation, a concurrent score change and full storage preserve the last good value", async () => {
  const original = JSON.stringify({ ...scores, attempts: 52 });
  const storage = new Map([[historyKey, original]]);
  const get = await boot([single], storage);
  const json = JSON.stringify(historyBackup);
  get.confirm = () => false;
  assert.match(await importHistory(get, json), /cancelled/);
  assert.equal(storage.get(historyKey), original);
  get.confirm = () => true;
  const newer = JSON.stringify({ ...scores, attempts: 53 });
  const slow = { size: json.length, text: async () => { storage.set(historyKey, newer); return json; } };
  assert.match(await importHistory(get, slow), /changed/);
  assert.equal(storage.get(historyKey), newer);
  storage.set = () => { throw new Error("full"); };
  assert.match(await importHistory(get, json), /browser storage/);
  assert.equal(storage.get(historyKey), newer);
});

async function finishTopics(storage, bank, answers) {
  const order = bank.map((q) => q.id);
  storage.set("csa.session", JSON.stringify({ mode: "exam", order, answers }));
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  return get;
}

test("topic contributions use graded totals, including changed mixes and skipped questions", async () => {
  const storage = new Map();
  const bank = [
    { ...single, id: 1, text: "Choose a report." },
    { ...single, id: 2, text: "Choose a dashboard." },
    { ...single, id: 3, text: "Which roles?" },
    { ...single, id: 4, text: "Identify the workflow." },
    { ...single, id: 5, text: "A question about roles and tables." },
    { ...single, id: 6, text: "An unlabelled item." },
  ];
  const first = await finishTopics(storage, bank, { 1: ["B"], 2: ["A"], 3: ["B"], 4: ["B"] });
  assert.equal(first("scorePct").textContent, "75%");
  assert.equal(first("topicDetails").classList.contains("hidden"), true);
  const second = await finishTopics(storage, bank, {
    1: ["B"], 2: ["B"], 3: ["A"], 5: ["B"], 6: ["A"],
  });
  assert.equal(second("scorePct").textContent, "60%");
  assert.equal(second("topicDetails").classList.contains("hidden"), false);
  assert.match(second("topicDelta").textContent, /−15\.0 percentage points/);
  const rows = second("topicChanges").children;
  assert.equal(rows[0].children[0].scope, "row");
  assert.deepEqual(rows.map((row) => row.children.map((c) => c.textContent)), [
    ["Automation", "1/1", "—", "−25.0"],
    ["Users and access", "1/1", "0/1", "−25.0"],
    ["Mixed topics", "—", "1/1", "+20.0"],
    ["Reports", "1/2", "2/2", "+15.0"],
    ["Unclassified", "—", "0/1", "0.0"],
  ]);
  assert.equal(JSON.stringify(JSON.parse(storage.get(historyKey)).topicCounts).includes("Choose"), false);
  const empty = await finishTopics(storage, bank, {});
  assert.equal(empty("topicDetails").classList.contains("hidden"), true);
  assert.equal(JSON.parse(storage.get(historyKey)).topicCounts, undefined);
  const next = await finishTopics(storage, bank, { 3: ["B"] });
  assert.equal(next("topicChanges").children.length, 0);
});

test("topic history restores only recognized counts that support the previous score", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const row = { topic: "Reports", correct: 7, attempted: 10 };
  const makeFile = (topicCounts) => JSON.stringify({ ...historyBackup, stats: { ...scores, topicCounts } });
  for (const bad of [
    [], [null], [row, row], [{ ...row, correct: 8 }], [{ ...row, topic: "Unknown" }],
    [{ ...row, correct: -1 }], [{ ...row, attempted: 0 }], [{ ...row, attempted: 10.1 }],
  ]) {
    await importHistory(get, makeFile(bad));
    assert.equal(storage.has(historyKey), false);
  }
  assert.match(await importHistory(get, makeFile([{ ...row, text: "ignore" }])), /History restored/);
  assert.deepEqual(JSON.parse(storage.get(historyKey)).topicCounts, [row]);
  let link;
  get("historyDownload").onclick = () => { link = get("historyDownload").href; };
  get("historyExport").click();
  assert.deepEqual(JSON.parse(decodeURIComponent(link.split(",")[1])).stats.topicCounts, [row]);
  const next = await finishTopics(storage, [{ ...single, topic: "Reports" }], { 11: ["B"] });
  assert.match(next("topicDelta").textContent, /\+30\.0 percentage points/);
  assert.equal(next("topicChanges").children.length, 1);
});

test("a repeated correct question cannot turn 6/9 into a passing 7/10", async () => {
  const bank = Array.from({ length: 10 }, (_, i) => ({ ...single, id: i + 1 }));
  const answers = Object.fromEntries(bank.slice(0, 9).map(({ id }) => [id, [id <= 6 ? "B" : "A"]]));
  const session = JSON.stringify({ mode: "exam", order: [1, 2, 3, 4, 5, 6, 7, 8, 9, 1], answers });
  const storage = new Map([["csa.session", session]]);
  const get = await boot(bank, storage);
  assert.equal(get("resumeRow").classList.contains("hidden"), true);
  get("resumeBtn").click();
  get("finishBtn").click();
  assert.equal(storage.has(historyKey), false);
  assert.equal(storage.get("csa.session"), session);
});

test("restoring never grades stale questions, unknown choices or corrupt option orders", async () => {
  const original = { mode: "exam", order: [11], answers: { 11: ["B"] } };
  for (const change of [
    { order: [] }, { order: [12] }, { idx: -1 }, { idx: 1 }, { elapsed: -1 },
    { answers: { 11: "B" } }, { answers: { 12: ["B"] } }, { answers: { 11: ["Z"] } },
    { flagged: [12] }, { revealed: 11 },
    { shuffleMap: { 11: [0, 0, 1, 2] } }, { shuffleMap: { 11: [0, 1, 2, 4] } },
  ]) {
    const session = JSON.stringify({ ...original, ...change });
    const storage = new Map([["csa.session", session]]);
    const get = await boot([single], storage);
    assert.equal(get("resumeRow").classList.contains("hidden"), true, JSON.stringify(change));
    get("resumeBtn").click();
    assert.equal(storage.get("csa.session"), session);
    assert.equal(storage.has(historyKey), false);
  }
});

test("a shuffled restore grades the original letters once, even with repeated Finish", async () => {
  const session = {
    mode: "exam", order: [12, 11], idx: 1, elapsed: 87, flagged: [12],
    answers: { 11: ["B"], 12: ["A"] }, shuffleMap: { 11: [2, 1, 0, 3], 12: [3, 2, 1, 0] },
  };
  const storage = new Map([["csa.session", JSON.stringify(session)]]);
  const get = await boot([single, { ...single, id: 12 }], storage);
  get("resumeBtn").click();
  assert.deepEqual(get("qOptions").children.map((el) => el.dataset.letter), ["C", "B", "A", "D"]);
  assert.equal(get("qOptions").children[1].classList.contains("selected"), true);
  get("finishBtn").click();
  get("finishBtn").click();
  assert.equal(get("scorePct").textContent, "50%");
  assert.equal(JSON.parse(storage.get(historyKey)).attempts, 1);
  assert.deepEqual(JSON.parse(storage.get(historyKey)).history, [50]);
  assert.equal(storage.has("csa.session"), false);
});

test("an invalid selection or a cancelled start keeps the saved quiz intact", async () => {
  const saved = JSON.stringify({ mode: "exam", order: [11], answers: { 11: ["B"] } });
  const storage = new Map([["csa.session", saved]]);
  const get = await boot([single], storage);
  let prompts = 0;
  get.confirm = () => { prompts++; return false; };
  get("incSingle").checked = false;
  get("startBtn").click();
  assert.equal(get("toast").textContent, "Select at least one question type");
  assert.equal(prompts, 0);
  assert.equal(storage.get("csa.session"), saved);
  get("incSingle").checked = true;
  get("startBtn").click();
  assert.equal(prompts, 1);
  assert.equal(storage.get("csa.session"), saved);
  get.confirm = () => true;
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, {});
});

test("overview and home preserve position, flags and elapsed time before the first answer", async () => {
  const bank = [single, { ...single, id: 12 }];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("startBtn").click();
  get("gridToggle").click();
  get("grid").children[1].click();
  assert.equal(JSON.parse(storage.get("csa.session")).idx, 1);
  get("flagBtn").click();
  get.tick();
  get.tick();
  get("homeBrand").click();
  const resumed = await boot(bank, storage);
  resumed("resumeBtn").click();
  assert.equal(resumed("progLabel").textContent, "Question 2 of 2");
  assert.equal(resumed("flagBtn")["aria-pressed"], "true");
  assert.equal(resumed("timer").textContent, "0:02");
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, {});
});

test("Enter activates focused options, Check and overview buttons without advancing twice", async () => {
  const bank = [{ ...single, type: "multi", correct: ["A", "B"] }, { ...single, id: 12 }];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("startBtn").click();
  assert.equal(get.focused(), get("qText"));
  get("gridToggle").click();
  get("qOptions").children[0].focus();
  assert.equal(get.press("Enter"), false);
  assert.equal(get.focused(), get("qOptions").children[0]);
  assert.equal(get.focused()["aria-pressed"], "true");
  assert.equal(get.press("Enter", { repeat: true }), true);
  assert.equal(get("grid").children[0]["aria-label"], "Question 1, answered");
  get.press("b");
  get("feedback").children[0].focus();
  get.press("Enter");
  assert.equal(get.focused(), get("feedback"));
  assert.equal(get("progLabel").textContent, "Question 1 of 2");
  assert.deepEqual(JSON.parse(storage.get("csa.session")).revealed, [11]);
  get("grid").children[1].focus();
  get.press("Enter");
  assert.equal(get("grid").children[1]["aria-current"], "step");
  assert.equal(get.focused(), get("qText"));
  get("qOptions").children[1].focus();
  get.press("Enter");
  assert.equal(get.focused(), get("feedback"));
  assert.equal(get("progLabel").textContent, "Question 2 of 2");
  get.press("Enter");
  assert.equal(get.focused(), get("nextBtn"));
  get.press("Enter");
  assert.equal(get("scorePct").textContent, "100%");
});

test("F selects an existing answer, Shift+F flags, and browser shortcuts do not edit the quiz", async () => {
  const extra = [{ letter: "E", text: "Star" }, { letter: "F", text: "Square" }];
  const bank = [{ ...single, options: [...options, ...extra], correct: ["F"] }, { ...single, id: 12 }];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("startBtn").click();
  const before = storage.get("csa.session");
  for (const modifier of ["metaKey", "altKey", "ctrlKey", "isComposing", "defaultPrevented"]) {
    assert.equal(get.press("f", { [modifier]: true }), false);
  }
  get.press("f", { repeat: true });
  assert.equal(storage.get("csa.session"), before);
  get.press("F", { shiftKey: true });
  assert.equal(get("flagBtn")["aria-pressed"], "true");
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, {});
  get.press("f");
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, { 11: ["F"] });
  get.press("ArrowRight");
  get.press("f");
  assert.deepEqual(JSON.parse(storage.get("csa.session")).flagged, [11, 12]);
  get.press("ArrowLeft");
  assert.equal(get("progLabel").textContent, "Question 1 of 2");
});

test("blocked storage still allows in-tab resume, grading and a downloadable history", async () => {
  const denied = () => { throw new Error("storage disabled"); };
  const get = await boot([single], { get: denied, set: denied, delete: denied });
  assert.equal(get("storageNotice").hidden, false);
  get("startBtn").click();
  get("qOptions").children[1].click();
  get("homeBrand").click();
  assert.equal(get("statResume").textContent, "1/1");
  get("resumeBtn").click();
  get("finishBtn").click();
  assert.equal(get("scorePct").textContent, "100%");
  get("newBtn").click();
  assert.equal(get("statAttempts").textContent, 1);
  assert.equal(get("resumeRow").classList.contains("hidden"), true);
  let link;
  get("historyDownload").onclick = () => { link = get("historyDownload").href; };
  get("historyExport").click();
  const backup = JSON.parse(decodeURIComponent(link.split(",")[1]));
  assert.deepEqual(backup.stats.history, [100]);
  assert.match(await importHistory(get, JSON.stringify(historyBackup)), /browser storage/);
  assert.equal(get("statAttempts").textContent, 1);
});

test("a score quota failure leaves the results visible and still clears the persisted session", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  const original = storage.set.bind(storage);
  storage.set = (key, value) => {
    if (key === historyKey) throw new Error("full");
    return original(key, value);
  };
  get("qOptions").children[0].click();
  assert.equal(storage.has("csa.session"), true);
  get("finishBtn").click();
  assert.equal(get("storageNotice").hidden, false);
  assert.equal(get("rWrong").textContent, 1);
  assert.equal(storage.has(historyKey), false);
  assert.equal(storage.has("csa.session"), false);
  get("newBtn").click();
  assert.equal(get("statAttempts").textContent, 1);
});

test("an older tab can finish without overwriting or deleting newer saved answers", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const second = await boot([single], storage);
  second("resumeBtn").click();
  second("flagBtn").click();
  const newer = storage.get("csa.session");
  assert.deepEqual(JSON.parse(newer).flagged, [11]);
  for (let i = 0; i < 5; i++) first.tick();
  assert.equal(first("sessionNotice").hidden, false);
  first("qOptions").children[0].click();
  first.onpagehide({ persisted: false });
  assert.equal(storage.get("csa.session"), newer);
  first("finishBtn").click();
  assert.equal(first("rWrong").textContent, 1);
  assert.equal(first("scoreNotice").hidden, false);
  assert.equal(storage.has("csa.stats"), false);
  first.confirm = () => false;
  first("retryWrongBtn").click();
  assert.equal(first("screen-results").classList.contains("hidden"), false);
  first("newBtn").click();
  first("startBtn").click();
  assert.equal(storage.get("csa.session"), newer);
  first("resumeBtn").click();
  assert.equal(first("sessionNotice").hidden, true);
  assert.equal(first("flagBtn")["aria-pressed"], "true");
  first("flagBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).flagged, []);
});

test("finishing in another tab prevents resurrection on home, unload or a later timer tick", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const second = await boot([single], storage);
  second("resumeBtn").click();
  second("finishBtn").click();
  assert.equal(storage.has("csa.session"), false);
  first.onstorage({ key: "csa.session" });
  assert.equal(first("sessionNotice").hidden, false);
  for (let i = 0; i < 5; i++) first.tick();
  first("homeBrand").click();
  first.tick();
  first.onpagehide({ persisted: false });
  assert.equal(storage.has("csa.session"), false);
  second("newBtn").click();
  second("startBtn").click();
  const next = storage.get("csa.session");
  first.onstorage({ key: "csa.session" });
  assert.equal(first("resumeRow").classList.contains("hidden"), false);
  first.onpagehide({ persisted: false });
  assert.equal(storage.get("csa.session"), next);
});

test("damaged local totals and non-array history cannot stop a quiz from finishing", async () => {
  const broken = { attempts: "8", best: 110, worst: -2, history: { length: 1 }, histAt: true };
  for (const raw of ["null", "[]", "true", "1", "{", JSON.stringify(broken)]) {
    const storage = new Map([[historyKey, raw]]);
    const get = await boot([single], storage);
    assert.equal(storage.get(historyKey), raw);
    assert.equal(get("statHistory").innerHTML, "");
    get("startBtn").click();
    get("qOptions").children[1].click();
    get("finishBtn").click();
    const result = JSON.parse(storage.get(historyKey));
    assert.deepEqual(result.history, [100]);
    assert.deepEqual([result.attempts, result.best, result.worst], [1, 100, 100]);
    assert.equal(result.histAt.length, 1);
    assert.equal(storage.has("csa.session"), false);
  }
});

test("recover the consecutive score suffix without moving dates or renumbering attempts", async () => {
  const stamp = Date.UTC(2026, 8, 3, 12);
  const old = {
    attempts: 43, best: 100, worst: 0,
    history: [30, "<b>invalid score</b>", 70, 90],
    histAt: [1000, "missing", stamp],
  };
  const storage = new Map([[historyKey, JSON.stringify(old)]]);
  const get = await boot([single], storage);
  const html = get("statHistory").innerHTML;
  assert.match(html, /Attempt 42 · #42: 70%/);
  assert.ok(html.includes("Attempt 43 · " + new Date(stamp).toLocaleDateString() + ": 90%"));
  assert.doesNotMatch(html, /Invalid Date|invalid score|Attempt 40|Attempt 41/);
  assert.deepEqual(JSON.parse(storage.get(historyKey)), old);
  get("startBtn").click();
  get("qOptions").children[0].click();
  get("finishBtn").click();
  const saved = JSON.parse(storage.get(historyKey));
  assert.equal(saved.attempts, 44);
  assert.deepEqual(saved.history, [70, 90, 0]);
  assert.equal(saved.histAt.length, 2);
  assert.equal(saved.histAt[0], stamp);
  get("newBtn").click();
  let exported;
  get("historyDownload").onclick = () => { exported = get("historyDownload").href; };
  get("historyExport").click();
  assert.deepEqual(JSON.parse(decodeURIComponent(exported.split(",")[1])).stats, saved);
});

test("review includes correct flags once and retries only flagged image and text questions", async () => {
  const bank = [
    { ...single, image: "images/one diagram.png", imageAlt: "Circle in a box." },
    { ...single, id: 12, text: "Wrong flag" }, { ...single, id: 13, text: "Unflagged miss" },
    { ...single, id: 23, text: "Skipped flag" },
  ];
  const saved = {
    order: [11, 12, 13, 23], flagged: [11, 12, 23], mode: "exam",
    answers: { 11: ["B"], 12: ["A"], 13: ["C"] },
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify(saved)]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  const [wrong, skipped, correct] = get("reviewList").children;
  assert.equal(wrong.children.length, 3);
  assert.match(wrong.children[1].children[0].innerHTML, /Flagged.*#12/);
  assert.doesNotMatch(wrong.children[2].children[0].innerHTML, /Flagged/);
  assert.match(skipped.children[1].children[0].innerHTML, /Flagged.*#23/);
  assert.equal(correct.children.length, 2);
  assert.match(correct.children[1].children[0].innerHTML, /Flagged.*#11/);
  assert.match(correct.children[1].children.at(-1).innerHTML, /tag-ok/);
  const figure = correct.children[1].children.find((child) => child.classList.contains("qimage"));
  assert.equal(figure.children[1].href, "images/one%20diagram.png");
  const retry = get("retryFlaggedBtn");
  assert.match(retry.textContent, /\(3\)/);
  assert.equal(retry.disabled, false);

  const other = JSON.stringify({ order: [13], mode: "practice" });
  storage.set(key, other);
  get.confirm = () => false;
  retry.click();
  assert.equal(storage.get(key), other);
  get.confirm = () => true;
  retry.click();
  const fresh = JSON.parse(storage.get(key));
  assert.deepEqual(fresh.order.sort((a, b) => a - b), [11, 12, 23]);
  assert.equal(fresh.mode, "exam");
  assert.deepEqual(fresh.answers, {});
  assert.deepEqual(fresh.flagged, []);
  get("finishBtn").click();
  assert.equal(retry.disabled, true);
  assert.equal(retry.classList.contains("hidden"), true);
});

test("restoring never overwrites a score written while the confirmation was open", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const recent = JSON.stringify({ ...scores, attempts: 44 });
  let prompts = 0;
  get.confirm = () => {
    prompts++;
    storage.set(historyKey, recent);
    return true;
  };
  assert.match(await importHistory(get, JSON.stringify(historyBackup)), /scores changed/);
  assert.equal(prompts, 1);
  assert.equal(storage.get(historyKey), recent);
});

test("the eleventh option works from the keyboard, survives resume and counts toward the grade", async () => {
  const full = [..."ABCDEFGHIJK"].map((letter) => ({ letter, text: "Choice " + letter }));
  const bank = [{ id: 11, type: "multi", text: "Pick two.", options: full, correct: ["A", "K"] }];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("startBtn").click();
  assert.equal(get.press("k"), true);
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, { 11: ["K"] });
  const resumed = await boot(bank, storage);
  resumed("resumeBtn").click();
  assert.equal(resumed.press("A"), true);
  resumed("finishBtn").click();
  assert.equal(resumed("rCorrect").textContent, 1);
  assert.equal(resumed("scorePct").textContent, "100%");
});

test("an invalid answer or missing illustration description does not displace a saved quiz", async () => {
  const prior = JSON.stringify({ order: [11], mode: "exam", answers: { 11: ["B"] } });
  for (const bank of [
    [], [single, single], [{ ...single, id: -1 }],
    [{ ...single, correct: [] }], [{ ...single, correct: ["A", "B"] }],
    [{ ...single, type: "multi", correct: ["B", "B"] }],
    [{ ...single, text: "Find shapes. (Choose four.)", type: "multi", correct: ["A", "B", "C"] }],
    [{ ...single, text: "Select 2 shapes." }], [{ ...single, text: "Find shapes. (Choose 0.)" }],
    [{ ...single, text: "Choose two colors. (Select one.)" }],
    [{ ...single, text: "Pick colors. (Choose 2.) (Select one.)" }],
    [{ ...single, text: "Pick colors. (Select two)." }],
    [{ ...single, options: [options[0], options[2]], correct: ["A"] }],
    [{ ...single, correct: ["K"] }], [{ ...single, options: [options[0], options[0]] }],
    [{ ...single, image: "images/item.png" }],
    [{ ...single, image: "images/item.png", imageAlt: "item.png" }],
    [{ ...single, image: "images/item.png", imageAlt: "\u200b" }],
    [{ ...single, image: "images/item.png", imageAlt: "\u0345" }],
    [{ ...single, image: "images/i\u0307tem.png", imageAlt: "\u0130TEM.PNG" }],
    [{ ...single, image: "images/i\u0307tem.png", imageAlt: "Images/\u0130TEM.PNG" }],
    [{ ...single, image: "images/item.png", imageAlt: "\u2066 \u2069\u0000" }],
    [{ ...single, image: "images/item.png", imageAlt: "\u200d\ufe0f" }],
    [{ ...single, image: "images/item.png", imageAlt: "it\u200bem.png" }],
    [{ ...single, image: "images/item.png", imageAlt: " Im\u2060ages/ITEM.png " }],
    [{ ...single, image: "images/item.png", imageAlt: " Images/ITEM.png " }],
    [{ ...single, image: "images/item.png ", imageAlt: "A circle" }],
    [{ ...single, image: "images/item\ud800.png", imageAlt: "A circle" }],
    [{ ...single, image: "images/\udc00item.png", imageAlt: "A circle" }],
    [{ ...single, image: "images/item\u0000.png", imageAlt: "A circle" }],
    [{ ...single, image: "images/../item.png", imageAlt: "A circle" }],
    [{ ...single, image: "images/..", imageAlt: "A circle" }],
    [{ ...single, image: "images/item.png", imageAlt: "  " }],
  ]) {
    const storage = new Map([["csa.session", prior]]);
    const get = await boot(bank, storage);
    assert.match(get("bankStatus").textContent, /Could not load questions/);
    assert.equal(storage.get("csa.session"), prior);
    assert.equal(storage.has("csa.stats"), false);
  }
});

test("reload the bank once after a failed request and resume the quiz saved during the retry", async () => {
  const calls = [];
  let release;
  const source = async (path, options) => {
    calls.push([path, options.cache]);
    if (calls.length === 1) return { ok: false, status: 503, json: () => assert.fail("HTTP failure") };
    if (calls.length === 2) throw new Error("Temporarily offline");
    if (calls.length === 3) {
      return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("cancelled")));
      });
    }
    return { ok: true, json: () => new Promise((resolve) => { release = resolve; }) };
  };
  const storage = new Map();
  const get = await boot(source, storage);
  const focus = get.focused;
  const retry = get("bankRetryBtn");
  assert.match(get("bankStatus").textContent, /HTTP 503/);
  assert.equal(get("screen-start").classList.contains("hidden"), true);
  get("homeBrand").click();
  assert.equal(focus(), retry);
  await retry.onclick();
  assert.match(get("bankStatus").textContent, /Temporarily offline/);
  assert.equal(get.expire, undefined);
  const stalled = retry.onclick();
  get.expire();
  await stalled;
  assert.match(get("bankStatus").textContent, /timed out/);
  assert.equal(focus(), retry);
  assert.equal(retry.disabled, false);
  const loaded = retry.onclick();
  await retry.onclick();
  assert.equal(retry.disabled, true);
  assert.equal(get("bankLoading")["aria-busy"], "true");
  const key = "csa.session";
  const raw = JSON.stringify({ order: [11], mode: "exam", answers: { 11: ["B"] } });
  storage.set(key, raw);
  release([single]);
  await loaded;
  assert.deepEqual(calls, [
    ["questions.json", "default"], ["questions.json", "reload"],
    ["questions.json", "reload"], ["questions.json", "reload"],
  ]);
  assert.equal(get.expire, undefined);
  assert.equal(get("bankLoading")["aria-busy"], "false");
  assert.equal(get("bankLoading").classList.contains("hidden"), true);
  assert.equal(get("screen-start").classList.contains("hidden"), false);
  assert.equal(focus(), get("resumeBtn"));
  assert.equal(storage.get(key), raw);
  get("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get(key)).answers, { 11: ["B"] });
});

test("a second finish before the storage event arrives leaves the first score intact", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const second = await boot([single], storage);
  second("resumeBtn").click();
  second("finishBtn").click();
  assert.equal(second("scoreNotice").hidden, true);
  const recorded = storage.get("csa.stats");
  assert.equal(JSON.parse(recorded).attempts, 1);
  first("finishBtn").click();
  assert.equal(first("scoreNotice").hidden, false);
  assert.equal(storage.get("csa.stats"), recorded);
  assert.equal(storage.has("csa.session"), false);
  first("newBtn").click();
  first("startBtn").click();
  first("finishBtn").click();
  assert.equal(first("scoreNotice").hidden, true);
  assert.equal(JSON.parse(storage.get("csa.stats")).attempts, 2);
});

test("replacing an untouched quiz with the same questions starts a distinct attempt", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const before = JSON.parse(storage.get("csa.session"));
  const second = await boot([single], storage);
  second("resumeBtn").click();
  second("homeBrand").click();
  second("startBtn").click();
  const after = JSON.parse(storage.get("csa.session"));
  assert.notEqual(after.attemptId, before.attemptId);
  assert.deepEqual({ ...after, attemptId: before.attemptId }, before);
  first("finishBtn").click();
  assert.equal(first("scoreNotice").hidden, false);
  assert.deepEqual(JSON.parse(storage.get("csa.session")), after);
  assert.equal(storage.has("csa.stats"), false);
});

test("a replacement confirmation cannot discard a more recent edit from another tab", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const second = await boot([single], storage);
  second("resumeBtn").click();
  first("homeBrand").click();
  first.confirm = () => { second("flagBtn").click(); return true; };
  first("startBtn").click();
  assert.equal(first("replaceNotice").hidden, false);
  assert.deepEqual(JSON.parse(storage.get("csa.session")).flagged, [11]);
  first("resumeBtn").click();
  assert.equal(first("replaceNotice").hidden, true);
  assert.equal(first("flagBtn")["aria-pressed"], "true");
});

test("next unfinished wraps, retains a flagged partial answer and warns before an incomplete exam", async () => {
  const saved = {
    order: [11, 23], idx: 1, mode: "exam", showCounts: true, flagged: [23], answers: { 23: ["A"] },
  };
  const storage = new Map([["csa.session", JSON.stringify(saved)]]);
  const get = await boot([single, { id: 23, type: "multi", text: "Pick the shapes. (Choose two.)", options, correct: ["A", "C"] }], storage);
  assert.equal(get("statResume").textContent, "0/2 · 1 to check");
  get("resumeBtn").click();
  get("gridToggle").click();
  assert.equal(get("gridToggle")["aria-expanded"], "true");
  assert.equal(get("choiceCount").textContent, "1 selected · choose 2");
  assert.equal(get("grid").children[1]["aria-label"], "Question 2, check selection count, flagged");
  assert.equal(get("grid").children[1].classList.contains("count-mismatch"), true);
  let prompts = [];
  get.confirm = (question) => { prompts.push(question); return false; };
  get("finishBtn").click();
  assert.match(prompts[0], /1 unanswered and 1 with the wrong number/);
  assert.equal(storage.has("csa.stats"), false);
  get("nextOpenBtn").click();
  assert.equal(get.focused(), get("qText"));
  assert.equal(JSON.parse(storage.get("csa.session")).idx, 0);
  assert.equal(get("choiceCount").hidden, true);
  get("qOptions").children[1].click();
  get("nextOpenBtn").click();
  assert.equal(JSON.parse(storage.get("csa.session")).idx, 1);
  assert.equal(get("qOptions").children[0]["aria-pressed"], "true");
  get("qOptions").children[1].click();
  // Right count, wrong combination. Navigation must not disclose correctness.
  assert.equal(get("nextOpenBtn").disabled, true);
  get("qOptions").children[2].click();
  assert.equal(get("nextOpenBtn").disabled, false);
  assert.equal(get("choiceCount").textContent, "3 selected · choose 2");
  get("finishBtn").click();
  assert.match(prompts[1], /^1 with the wrong number/);
  get("qOptions").children[1].click();
  assert.equal(get("nextOpenBtn").disabled, true);
  get("finishBtn").click();
  assert.equal(prompts.length, 2);
  assert.equal(get("rCorrect").textContent, 2);
});

test("hidden counts do not leak through resume, progress, the grid or grading prompts", async () => {
  const saved = { order: [23], mode: "exam", showCounts: false, answers: { 23: ["A"] } };
  const storage = new Map([["csa.session", JSON.stringify(saved)]]);
  const get = await boot([{ id: 23, type: "multi", text: "Pick the shapes. (Choose two.)", options, correct: ["A", "C"] }], storage);
  assert.equal(get("statResume").textContent, "1/1");
  get("resumeBtn").click();
  get("gridToggle").click();
  assert.equal(get("choiceCount").textContent, "");
  assert.equal(get("countLegend").classList.contains("hidden"), true);
  assert.equal(get("gridCountBtn").classList.contains("hidden"), true);
  get("gridCountBtn").click();
  assert.equal(get("gridAllBtn")["aria-pressed"], "true");
  assert.equal(get("answeredLabel").textContent, "1 answered");
  assert.equal(get("grid").children[0]["aria-label"], "Question 1, answered");
  assert.equal(get("nextOpenBtn").disabled, true);
  get.confirm = () => assert.fail("hidden count hint");
  get("finishBtn").click();
  assert.equal(get("rWrong").textContent, 1);
});

test("a checked practice answer is no longer editable or unfinished", async () => {
  const storage = new Map();
  const get = await boot([{ id: 23, type: "multi", text: "Pick the shapes. (Choose two.)", options, correct: ["A", "C"] }], storage);
  get("showCounts").checked = true;
  get("startBtn").click();
  get("gridToggle").click();
  get("qOptions").children[0].click();
  assert.equal(get("nextOpenBtn").disabled, false);
  get("feedback").children[0].click();
  assert.equal(get("choiceCount").hidden, true);
  assert.equal(get("nextOpenBtn").disabled, true);
  get("homeBrand").click();
  assert.equal(get("statResume").textContent, "1/1");
});

test("skipped questions keep their own order, shuffled options and flags as a new resumable attempt", async () => {
  const bank = [single, { ...single, id: 12, text: "Square?" }, { ...single, id: 13, text: "Star?" }];
  const saved = {
    order: [13, 11, 12], mode: "exam", elapsed: 17, answers: { 11: ["A"] }, flagged: [11, 12],
    shuffleMap: { 13: [3, 2, 1, 0], 11: [0, 1, 3, 2], 12: [2, 0, 1, 3] },
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify(saved)]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  const previous = storage.get("csa.stats");
  assert.equal(get("rSkipped").textContent, 2);
  assert.equal(get("retrySkippedBtn").textContent, "Answer skipped questions (2)");
  get("retrySkippedBtn").click();
  const next = JSON.parse(storage.get(key));
  assert.deepEqual(next.order, [13, 12]);
  assert.deepEqual(next.flagged, [12]);
  assert.deepEqual(next.shuffleMap, { 13: [3, 2, 1, 0], 12: [2, 0, 1, 3] });
  assert.equal(next.elapsed, 0);
  assert.equal(next.mode, "exam");
  assert.deepEqual(next.answers, {});
  assert.equal(storage.get("csa.stats"), previous);
  const resumed = await boot(bank, storage);
  resumed("resumeBtn").click();
  assert.equal(resumed("qOptions").children[0].dataset.letter, "D");
  resumed("qOptions").children[2].click();
  resumed("nextBtn").click();
  assert.equal(resumed("flagBtn")["aria-pressed"], "true");
  resumed("qOptions").children[2].click();
  resumed("finishBtn").click();
  assert.equal(resumed("rCorrect").textContent, 2);
  assert.equal(resumed("retrySkippedBtn").disabled, true);
  assert.equal(resumed("retrySkippedBtn").classList.contains("hidden"), true);
  assert.equal(JSON.parse(storage.get("csa.stats")).attempts, 2);
});

test("an updated question is reopened only on confirmation and other answers stay locked", async () => {
  const followup = { ...single, id: 12, text: "Second question" };
  const key = "csa.session";
  const storage = new Map();
  const first = await boot([single, followup], storage);
  first("shuffleO").checked = true;
  first("startBtn").click();
  first("qOptions").children[1].click();
  first("flagBtn").click();
  first("nextBtn").click();
  first("qOptions").children[0].click();
  const original = storage.get(key);
  const saved = JSON.parse(original);
  assert.deepEqual(saved.revealed, [11, 12]);
  assert.equal(saved.revisions.length, 2);
  assert.ok(!original.includes(single.text));

  // Same IDs and letters, different key. The question file order is immaterial.
  const changed = { ...single, correct: ["A"] };
  const next = await boot([followup, changed], storage);
  assert.match(next("statResume").textContent, /1\/2.*1 updated/);
  let warning;
  next.confirm = (message) => { warning = message; return false; };
  next("resumeBtn").click();
  assert.match(warning, /One question has changed/);
  assert.equal(storage.get(key), original);
  next.confirm = () => true;
  next("resumeBtn").click();
  const current = JSON.parse(storage.get(key));
  assert.deepEqual(current.order, saved.order);
  assert.deepEqual(current.answers, { 12: saved.answers[12] });
  assert.deepEqual(current.revealed, [12]);
  assert.deepEqual(current.flagged, [11]);
  assert.deepEqual(current.shuffleMap, saved.shuffleMap);
  assert.equal(current.idx, 0);
  assert.equal(current.elapsed, saved.elapsed);
  assert.equal(current.attemptId, saved.attemptId);
  assert.notEqual(current.revisions[0], saved.revisions[0]);
  assert.equal(current.revisions[1], saved.revisions[1]);
  next("qOptions").children[0].click();
  assert.equal(JSON.parse(storage.get(key)).answers[11].length, 1);
  next("nextBtn").click();
  next("qOptions").children[1].click();
  assert.deepEqual(JSON.parse(storage.get(key)).answers[12], saved.answers[12]);
  assert.equal(storage.has("csa.stats"), false);
});

test("revision recovery detects a concurrent edit and never replaces it", async () => {
  const key = "csa.session";
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  first("qOptions").children[0].click();
  const other = await boot([{ ...single, text: "Reworded question" }], storage);
  other.confirm = () => { first("flagBtn").click(); return true; };
  other("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get(key)).flagged, [11]);
  assert.deepEqual(JSON.parse(storage.get(key)).answers, { 11: ["A"] });
  assert.equal(other("replaceNotice").hidden, false);
});

test("an updated option count reopens just that question with a valid order", async () => {
  const key = "csa.session";
  const storage = new Map();
  const first = await boot([single], storage);
  first("shuffleO").checked = true;
  first("startBtn").click();
  first("qOptions").children[0].click();
  const shorter = { ...single, options: options.slice(0, 3) };
  const next = await boot([shorter], storage);
  next("resumeBtn").click();
  const revised = JSON.parse(storage.get(key));
  assert.deepEqual(revised.answers, {});
  assert.deepEqual(revised.shuffleMap, { 11: [0, 1, 2] });
  assert.equal(next("qOptions").children.length, 3);
  const again = await boot([shorter], storage);
  again.confirm = () => assert.fail("the update was already accepted");
  again("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get(key)), revised);
});

test("a replacement diagram reopens the question even with the same letter key", async () => {
  const storage = new Map();
  const figure = { ...single, image: "images/original.png", imageAlt: "Circle above a triangle" };
  const get = await boot([figure], storage);
  get("startBtn").click();
  get("qOptions").children[1].click();
  const next = await boot([{ ...figure, image: "images/edited.png" }], storage);
  assert.match(next("statResume").textContent, /1 updated/);
  next("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).answers, {});
});

test("five required answers remain selectable when a printed count is hidden", async () => {
  const full = [...options, { letter: "E", text: "Shape E" }];
  const get = await boot([{
    ...single, type: "multi", text: "Pick the shapes. (Select five.)",
    options: full, correct: full.map((option) => option.letter),
  }], new Map());
  get("startBtn").click();
  assert.equal(get("qText").innerHTML, "Pick the shapes.");
  assert.equal(get("qOptions").children.length, 5);
  for (const key of "ABCDE") assert.equal(get.press(key), true);
  get("finishBtn").click();
  assert.equal(get("rCorrect").textContent, 1);
});

test("retry saves the latest in-tab answers and protects another tab's replacement", async () => {
  const storage = new Map();
  const key = "csa.session";
  const set = storage.set.bind(storage);
  let limited = true;
  storage.set = (name, value) => {
    if (limited && name === key) throw new Error("quota");
    return set(name, value);
  };
  const get = await boot([single], storage);
  get("startBtn").click();
  get("qOptions").children[1].click();
  assert.equal(storage.has(key), false);
  get("storageRetryBtn").click();
  assert.equal(get("storageNotice").hidden, false);
  assert.match(get("storageStatus").textContent, /still cannot/);
  limited = false;
  get("storageRetryBtn").click();
  assert.equal(get("storageNotice").hidden, true);
  assert.match(get("storageStatus").textContent, /changes are saved/);
  assert.deepEqual(JSON.parse(storage.get(key)).answers, { 11: ["B"] });

  limited = true;
  get("flagBtn").click();
  const replacement = JSON.stringify({ ...JSON.parse(storage.get(key)), attemptId: "700-8" });
  set(key, replacement);
  limited = false;
  get("storageRetryBtn").click();
  assert.equal(get("storageNotice").hidden, false);
  assert.match(get("storageStatus").textContent, /changed elsewhere/);
  get("finishBtn").click();
  assert.equal(get("scoreNotice").hidden, false);
  get("storageRetryBtn").click();
  assert.equal(storage.get(key), replacement);
  assert.equal(storage.has("csa.stats"), false);
});

test("retry can recover an unsaved score separately from a blocked quiz removal", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  get("qOptions").children[1].click();
  const key = "csa.session";
  const stats = "csa.stats";
  const set = storage.set.bind(storage);
  const remove = storage.delete.bind(storage);
  storage.set = (name, value) => {
    if (name === stats) throw new Error("full");
    return set(name, value);
  };
  storage.delete = () => { throw new Error("busy"); };
  get("finishBtn").click();
  assert.equal(storage.has(key), true);
  assert.equal(storage.has(stats), false);
  storage.set = set;
  get("storageRetryBtn").click();
  const history = storage.get(stats);
  assert.equal(JSON.parse(history).attempts, 1);
  assert.equal(get("storageNotice").hidden, false);
  storage.delete = remove;
  get("storageRetryBtn").click();
  assert.equal(get("storageNotice").hidden, true);
  assert.equal(storage.has(key), false);
  assert.equal(storage.get(stats), history);
});

test("retry after denied reads recovers original scores and theme without a write", async () => {
  const storage = new Map();
  const theme = "csa.theme";
  const scores = "csa.stats";
  const original = JSON.stringify({ attempts: 2, best: 90, history: [80, 90] });
  storage.set(theme, "light");
  storage.set(scores, original);
  const read = storage.get.bind(storage);
  storage.get = () => { throw new Error("permission"); };
  const get = await boot([single], storage);
  storage.get = read;
  get("storageRetryBtn").click();
  assert.equal(storage.get(theme), "light");
  assert.equal(storage.get(scores), original);
  assert.equal(get("storageNotice").hidden, true);
  assert.equal(get("statAttempts").textContent, 2);
});

test("a delayed timer catches up once and preserves fractions across a saved break", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  const key = "csa.session";
  get.tick(12750);
  assert.equal(get("timer").textContent, "0:12");
  assert.equal(JSON.parse(storage.get(key)).elapsed, 12);
  get.advance(100);
  get("homeBrand").click();
  assert.equal(JSON.parse(storage.get(key)).fractionMs, 850);
  const old = get.tick;
  get.advance(60000);
  get("resumeBtn").click();
  assert.equal(get("timer").textContent, "0:12");
  old(150);
  assert.equal(get("timer").textContent, "0:12");
  get.tick(0);
  assert.equal(get("timer").textContent, "0:13");
  get.advance(1770);
  get("finishBtn").click();
  assert.equal(get("rTime").textContent, "0:14");
  assert.equal(storage.has(key), false);
});

test("backwards clock readings cannot invent elapsed time or invalidate a saved attempt", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  get.tick(900);
  get.tick(-100);
  get.tick(190);
  assert.equal(get("timer").textContent, "0:00");
  get.tick(20);
  assert.equal(get("timer").textContent, "0:01");
  get("homeBrand").click();
  const key = "csa.session";
  const saved = JSON.parse(storage.get(key));
  assert.equal(saved.fractionMs, 10);
  storage.set(key, JSON.stringify({ ...saved, fractionMs: 2000, elapsed: Number.MAX_SAFE_INTEGER }));
  get("resumeBtn").click();
  get.tick(6000);
  get("homeBrand").click();
  const latest = JSON.parse(storage.get(key));
  assert.equal(latest.elapsed, Number.MAX_SAFE_INTEGER);
  assert.equal(latest.fractionMs ?? 0, 0);
});

test("pause hides the question, saves fractions and resumes the same attempt explicitly", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  get("qOptions").children[1].click();
  const key = "csa.session";
  get.advance(3750);
  get("pauseBtn").click();
  assert.equal(get("screen-quiz").classList.contains("hidden"), true);
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  assert.equal(get.focused(), get("pausedTitle"));
  assert.equal(get("pausedInfo").textContent, "Question 1 of 1 · Time 0:03");
  const paused = JSON.parse(storage.get(key));
  assert.equal(paused.fractionMs, 750);
  get.tick(90000);
  assert.deepEqual(JSON.parse(storage.get(key)), paused);
  get("continueBtn").click();
  assert.equal(get("screen-paused").classList.contains("hidden"), true);
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  assert.equal(get.focused(), get("qText"));
  get.tick(250);
  assert.equal(get("timer").textContent, "0:04");
  assert.deepEqual(paused.answers, { 11: ["B"] });
  get("pauseBtn").click();
  get("pauseHomeBtn").click();
  assert.equal(get.focused(), get("resumeBtn"));
  get("resumeBtn").click();
  assert.equal(JSON.parse(storage.get(key)).attemptId, paused.attemptId);
  get("finishBtn").click();
  assert.equal(get("scorePct").textContent, "100%");
  assert.equal(get("rTime").textContent, "0:04");
});

test("cancel leaving a paused quiz that another tab has replaced", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  const key = "csa.session";
  get("pauseBtn").click();
  const newer = JSON.stringify({ ...JSON.parse(storage.get(key)), attemptId: "911-2" });
  storage.set(key, newer);
  get.confirm = (message) => { assert.match(message, /without saving/); return false; };
  get("pauseHomeBtn").click();
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  get("continueBtn").click();
  assert.equal(get("sessionNotice").hidden, false);
  get.tick(6000);
  assert.equal(storage.get(key), newer);
});

test("practice a missed topic with both skips and errors, excluding correct answers", async () => {
  const bank = [
    { ...single, id: 10, text: "Which business rule applies?" },
    { ...single, id: 11, text: "Which report format?" },
    { ...single, id: 12, text: "What do these business rules share?", image: "images/shape.png", imageAlt: "Outline of a circle" },
    { ...single, id: 13, text: "What triggers a business rule?" },
  ];
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [12, 11, 10, 13], elapsed: 15, flagged: [11, 10],
    answers: { 11: ["A"], 10: ["A"], 13: ["B"] }, showCounts: true,
    shuffleMap: {
      10: [1, 0, 3, 2], 11: [0, 2, 1, 3], 12: [2, 0, 3, 1], 13: [3, 2, 0, 1],
    },
  })]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  const previous = storage.get("csa.stats");
  const buttons = get("focusChoices").children;
  assert.deepEqual(buttons.map((b) => b.textContent), ["Automation (2)", "Reports (1)"]);
  buttons[0].focus();
  get.press("Enter");
  const next = JSON.parse(storage.get(key));
  assert.deepEqual(next.order, [12, 10]);
  assert.deepEqual(next.flagged, [10]);
  assert.deepEqual(next.shuffleMap, { 10: [1, 0, 3, 2], 12: [2, 0, 3, 1] });
  assert.equal(next.mode, "practice");
  assert.equal(next.showCounts, true);
  assert.equal(next.elapsed, 0);
  assert.deepEqual(next.answers, {});
  buttons[1].click();
  assert.equal(JSON.parse(storage.get(key)).attemptId, next.attemptId);
  assert.equal(storage.get("csa.stats"), previous);
});

test("a perfect score offers no missed topic sets", async () => {
  const get = await boot([single], new Map());
  get("startBtn").click();
  get("qOptions").children[1].click();
  get("finishBtn").click();
  assert.equal(get("focusSet").classList.contains("hidden"), true);
  assert.equal(get("focusChoices").children.length, 0);
});

test("retry keeps the answer, ignores stale image events and does not steal focus on later failures", async () => {
  const q = { ...single, image: "images/one diagram.png", imageAlt: "<Square> & circle." };
  const get = await boot([q, { ...single, id: 12 }], new Map());
  get("startBtn").click();
  get("qOptions").children[1].click();
  const figure = get("qImage");
  const [first] = figure.children;
  first.onerror();
  const [message, retry] = figure.children;
  assert.equal(message.role, "status");
  assert.equal(message.textContent, "Image unavailable. " + q.imageAlt);
  assert.equal(retry["aria-label"], "Retry illustration for question 11");
  retry.click();
  const [second] = figure.children;
  assert.equal(second.src, "images/one%20diagram.png?retry=1");
  assert.equal(second.alt, q.imageAlt);
  assert.equal(get.focused(), second);
  first.onerror();
  retry.click();
  assert.equal(figure.children[0], second);
  second.onerror();
  assert.equal(get.focused(), figure.children[1]);
  figure.children[1].click();
  const [third] = figure.children;
  assert.equal(third.src, "images/one%20diagram.png?retry=2");
  const selected = get("qOptions").children[1];
  selected.focus();
  third.onerror();
  assert.equal(get.focused(), selected);
  assert.equal(selected["aria-pressed"], "true");
  const stale = figure.children[1];
  get("nextBtn").click();
  stale.click();
  assert.equal(figure.children.length, 0);
});

test("review retries restore the separate full-size link without changing the grade", async () => {
  const q = { ...single, image: "images/one.png", imageAlt: "A star." };
  const get = await boot([q], new Map());
  get("startBtn").click();
  get("qOptions").children[0].click();
  get("finishBtn").click();
  const [wrong] = get("reviewList").children;
  const figure = wrong.children[1].children.find((node) => node.classList.contains("qimage"));
  const score = get("scorePct").textContent;
  figure.children[0].children[0].onerror();
  assert.equal(figure.children[1].tagName, "BUTTON");
  figure.children[1].click();
  const [viewport, link] = figure.children;
  assert.equal(link.href, viewport.children[0].src);
  assert.equal(link.rel, "noopener noreferrer");
  assert.match(link["aria-label"], /question 11/);
  assert.equal(get("scorePct").textContent, score);
});

async function pausedQuizFile(storage) {
  const get = await boot([single, { ...single, id: 12 }], storage);
  get("shuffleO").checked = get("showCounts").checked = true;
  get("startBtn").click();
  get("qOptions").children[1].click();
  get("flagBtn").click();
  get.advance(2250);
  get("pauseBtn").click();
  let url;
  const link = get("quizDownload");
  link.onclick = () => { url = link.href; };
  get("quizExport").click();
  assert.equal(link.href, undefined);
  assert.match(get("quizExportStatus").textContent, /download requested/);
  const text = decodeURIComponent(url.split(",")[1]);
  assert.doesNotMatch(text, /attemptId|Pick the circle|Match each shape|Square|Circle|correct|stats/);
  get("pauseHomeBtn").click();
  return { get, backup: JSON.parse(text) };
}

async function importQuizFile(get, backup) {
  const input = get("quizFile");
  const text = JSON.stringify(backup);
  input.files = [{ size: text.length, text: async () => text }];
  await input.onchange();
  assert.equal(input.disabled, false);
  assert.equal(input.value, "");
  return get("quizImportStatus").textContent;
}

test("a paused quiz file restores answers, order and flags under a fresh attempt id without grading", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const before = JSON.parse(storage.get("csa.session"));
  assert.ok(backup.quiz.shuffleMap[11]);
  assert.equal(backup.quiz.fractionMs, 250);
  backup.quiz.attemptId = before.attemptId;
  backup.quiz.extra = "ignored";
  assert.match(await importQuizFile(get, backup), /Quiz restored/);
  const restored = JSON.parse(storage.get("csa.session"));
  assert.notEqual(restored.attemptId, before.attemptId);
  assert.equal(restored.extra, undefined);
  assert.deepEqual(restored.flagged, [11]);
  assert.equal(restored.elapsed, 2);
  assert.deepEqual(restored.answers, before.answers);
  assert.deepEqual(restored.shuffleMap, before.shuffleMap);
  assert.equal(storage.has("csa.stats"), false);
  get("resumeBtn").click();
  const resumed = JSON.parse(storage.get("csa.session"));
  assert.deepEqual(resumed.answers, before.answers);
  assert.equal(resumed.fractionMs, 250);
  assert.equal(storage.has("csa.stats"), false);
});

test("incompatible quiz files and stale confirmations cannot replace the saved attempt", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  const { quiz } = backup;
  get.confirm = () => assert.fail("Invalid files must not prompt.");
  for (const damaged of [
    { ...backup, app: "Other" }, { ...backup, version: 2 },
    { ...backup, quiz: { ...quiz, revisions: quiz.order.map(() => "0-0") } },
    { ...backup, quiz: { ...quiz, idx: -1 } },
    { ...backup, quiz: { ...quiz, fractionMs: 1000 } },
    { ...backup, quiz: { ...quiz, flagged: [11, 11] } },
    { ...backup, quiz: { ...quiz, flagged: [String(quiz.order[0])] } },
    { ...backup, quiz: { ...quiz, flagged: [Number.MAX_SAFE_INTEGER] } },
    { ...backup, quiz: { ...quiz, order: [quiz.order[0], quiz.order[0]],
      revisions: [quiz.revisions[0], quiz.revisions[0]] } },
    { ...backup, quiz: { ...quiz, mode: "practice", answers: {}, revealed: [11] } },
    { ...backup, quiz: { ...quiz, mode: "exam", answers: { 11: ["B"] }, revealed: [11] } },
    { ...backup, quiz: { ...quiz, answers: { 11: ["B", "B"] } } },
    { ...backup, quiz: { ...quiz, answers: { 11: ["Z"] } } },
    { ...backup, quiz: { ...quiz, shuffleMap: { 11: [0, 0] } } },
  ]) {
    assert.match(await importQuizFile(get, damaged), /valid CSA quiz file/);
    assert.equal(storage.get("csa.session"), original);
  }
  const input = get("quizFile");
  let read = false;
  input.files = [{ size: 262145, text: async () => { read = true; return ""; } }];
  await input.onchange();
  assert.equal(read, false);
  get.confirm = () => false;
  assert.match(await importQuizFile(get, backup), /cancelled/);
  assert.equal(storage.get("csa.session"), original);
  get.confirm = () => { storage.set("csa.session", "newer"); return true; };
  assert.match(await importQuizFile(get, backup), /changed/);
  assert.equal(storage.get("csa.session"), "newer");
});

test("a slow quiz import cannot replace an attempt started while the file is opening", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  let release;
  const input = get("quizFile");
  const text = JSON.stringify(backup);
  input.files = [{ size: text.length, text: () => new Promise((resolve) => { release = resolve; }) }];
  const reading = input.onchange();
  get("startBtn").click();
  const latest = storage.get("csa.session");
  get.confirm = () => assert.fail("Do not prompt over an active quiz.");
  release(text);
  await reading;
  assert.equal(storage.get("csa.session"), latest);
  assert.match(get("quizImportStatus").textContent, /changed/);
});

test("history navigation pauses a quiz while switching tabs only saves a checkpoint", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const page = get;
  get("startBtn").click();
  get("qOptions").children[1].click();
  const key = "csa.session";
  get.advance(1750);
  get.setHidden(true);
  const background = JSON.parse(storage.get(key));
  assert.equal(background.elapsed, 1);
  assert.equal(background.fractionMs, 750);
  get.advance(4900);
  get.setHidden(false);
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  page.onpagehide({ persisted: true });
  const frozen = JSON.parse(storage.get(key));
  assert.equal(frozen.elapsed, 6);
  assert.equal(frozen.fractionMs, 650);
  assert.deepEqual(frozen.answers, background.answers);
  get.tick(120000);
  page.onpageshow({ persisted: true });
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  assert.equal(get.focused(), get("pausedTitle"));
  assert.equal(get("pausedConflict").hidden, true);
  assert.deepEqual(JSON.parse(storage.get(key)), frozen);
  get("continueBtn").click();
  get.tick(350);
  assert.equal(get("timer").textContent, "0:07");
  assert.deepEqual(frozen.answers, { 11: ["B"] });
  get.advance(123);
  page.onpagehide({ persisted: false });
  assert.equal(JSON.parse(storage.get(key)).fractionMs, 123);
});

test("restoring from history checks newer saved progress even without a storage event", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const page = get;
  get("startBtn").click();
  get("qOptions").children[1].click();
  const key = "csa.session";
  page.onpagehide({ persisted: true });
  const newer = JSON.stringify({ ...JSON.parse(storage.get(key)), attemptId: "330-4" });
  storage.set(key, newer);
  page.onpageshow({ persisted: true });
  assert.equal(get("pausedConflict").hidden, false);
  get("continueBtn").click();
  get.tick(7000);
  get.setHidden(true);
  assert.equal(get("sessionNotice").hidden, false);
  assert.equal(storage.get(key), newer);
});

test("a saved grade retires its quiz across tabs when browser removal fails", async () => {
  const storage = new Map();
  const observer = await boot([single], storage);
  observer("startBtn").click();
  observer("qOptions").children[1].click();
  const get = await boot([single], storage);
  get("resumeBtn").click();
  const key = "csa.session";
  const stats = "csa.stats";
  const saved = storage.get(key);
  const id = JSON.parse(saved).attemptId;
  assert.ok(id);
  const remove = storage.delete.bind(storage);
  storage.delete = () => { throw new Error("busy"); };
  get("finishBtn").click();
  assert.equal(storage.get(key), saved);
  const graded = storage.get(stats);
  assert.equal(JSON.parse(graded).closedAttempt, id);
  assert.equal(JSON.parse(graded).attempts, 1);
  observer.onstorage({ key: stats });
  assert.equal(observer("sessionNotice").hidden, false);
  observer.tick(6000);
  observer("finishBtn").click();
  assert.equal(observer("scoreNotice").hidden, false);
  assert.equal(storage.get(stats), graded);
  assert.equal(storage.get(key), saved);

  const reloaded = await boot([single], storage);
  assert.equal(reloaded("resumeRow").classList.contains("hidden"), true);
  let link;
  reloaded("historyDownload").onclick = () => { link = reloaded("historyDownload").href; };
  reloaded("historyExport").click();
  const backup = JSON.parse(decodeURIComponent(link.split(",")[1]));
  assert.equal("closedAttempt" in backup.stats, false);
  backup.stats.closedAttempt = "700-8";
  await importHistory(reloaded, JSON.stringify(backup));
  assert.equal(JSON.parse(storage.get(stats)).closedAttempt, id);
  assert.equal(reloaded("resumeRow").classList.contains("hidden"), true);

  reloaded.confirm = () => assert.fail("A finished quiz must not need replacing.");
  reloaded("startBtn").click();
  const fresh = storage.get(key);
  assert.notEqual(JSON.parse(fresh).attemptId, id);
  storage.delete = remove;
  get("storageRetryBtn").click();
  assert.equal(storage.get(key), fresh);
  assert.equal(JSON.parse(storage.get(stats)).attempts, 1);
});

test("clear and restore a single exam choice without changing the order, flag or score", async () => {
  const sample = {
    id: 42, type: "single", text: "Which number is even?",
    options: ["A", "B", "C"].map((letter, i) => ({ letter, text: String(i + 1) })),
    correct: ["B"],
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [42], flagged: [42], answers: { 42: ["B"] },
    shuffleMap: { 42: [2, 1, 0] },
  })]]);
  const get = await boot([sample], storage);
  get("resumeBtn").click();
  const saved = () => JSON.parse(storage.get(key));
  const clear = get("clearAnswerBtn");
  assert.equal(clear.hidden, false);
  clear.focus();
  clear.click();
  assert.equal(clear.textContent, "Restore answer");
  assert.equal(get("clearAnswerStatus").textContent, "Question left unanswered.");
  assert.deepEqual(saved().answers, {});
  assert.deepEqual(saved().flagged, [42]);
  assert.deepEqual(saved().shuffleMap[42], [2, 1, 0]);
  assert.equal("cleared" in saved(), false);
  get("pauseBtn").click();
  clear.click();
  assert.deepEqual(saved().answers, {});
  get("continueBtn").click();
  clear.click();
  assert.deepEqual(saved().answers[42], ["B"]);
  assert.equal(clear.textContent, "Clear answer");
  clear.click();
  get("qOptions").children.find((b) => b.dataset.letter === "A").click();
  assert.equal(clear.textContent, "Clear answer");
  clear.click();
  clear.click();
  assert.deepEqual(saved().answers[42], ["A"]);
  assert.equal(storage.has("csa.stats"), false);
});

test("clearing an unchecked practice selection never unlocks a graded answer", async () => {
  const sample = {
    id: 42, type: "multi", text: "Which numbers are odd? (Choose two.)",
    options: ["A", "B", "C"].map((letter, i) => ({ letter, text: String(i + 1) })),
    correct: ["A", "C"],
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "practice", order: [42], revealed: [], answers: { 42: ["C", "A"] },
  })]]);
  const get = await boot([sample], storage);
  get("resumeBtn").click();
  const clear = get("clearAnswerBtn");
  clear.click();
  assert.equal(get("feedback").classList.contains("hidden"), true);
  clear.click();
  get("feedback").children[0].click();
  assert.equal(clear.hidden, true);
  const locked = storage.get(key);
  assert.deepEqual(JSON.parse(locked).revealed, [42]);
  clear.click();
  assert.equal(storage.get(key), locked);
});

test("overview filters respect hidden selection counts and preserve shuffled question numbers", async () => {
  const multiple = { id: 23, type: "multi", text: "Pick two. (Choose two.)", options, correct: ["A", "C"] };
  for (const showCounts of [false, true]) {
    const saved = {
      order: [23, 11], mode: "exam", showCounts, flagged: [11], answers: { 23: ["A"] },
    };
    const storage = new Map([["csa.session", JSON.stringify(saved)]]);
    const get = await boot([single, multiple], storage);
    get("resumeBtn").click();
    get("gridToggle").click();
    get("gridOpenBtn").click();
    assert.equal(get("gridOpenBtn")["aria-pressed"], "true");
    assert.equal(get("gridMatches").textContent, showCounts ? "Showing 2 of 2" : "Showing 1 of 2");
    get("gridFlaggedBtn").click();
    assert.equal(get("gridOpenBtn")["aria-pressed"], "false");
    assert.equal(get("grid").children.length, 1);
    const cell = get("grid").children[0];
    assert.equal(cell["aria-label"], "Question 2, unanswered, flagged");
    cell.focus();
    get.press("Enter");
    assert.equal(JSON.parse(storage.get("csa.session")).idx, 1);
    assert.equal(get.focused(), get("qText"));
    get("grid").children[0].focus();
    get.press("f", { shiftKey: true });
    assert.equal(get("gridMatches").textContent, "No matching questions");
    assert.equal(get.focused(), get("gridFlaggedBtn"));
    get.press("Escape");
    assert.equal(get.focused(), get("gridToggle"));
    assert.equal(get("gridToggle")["aria-expanded"], "false");
    get("gridToggle").click();
    assert.equal(get("gridAllBtn")["aria-pressed"], "true");
    assert.equal(get("grid").children[1]["aria-current"], "step");
  }
});

test("a removed question requires a shorter quiz confirmation and leaves the other shuffles intact", async () => {
  const key = "csa.session";
  const storage = new Map();
  const middle = { ...single, id: 12, text: "Old question" };
  const last = { ...single, id: 13, text: "Last question" };
  const first = await boot([single, middle, last], storage);
  first("shuffleO").checked = true;
  first("startBtn").click();
  first("qOptions").children[0].click();
  first("flagBtn").click();
  first("nextBtn").click();
  first("qOptions").children[1].click();
  first("flagBtn").click();
  const before = storage.get(key);
  const old = JSON.parse(before);
  const next = await boot([last, single], storage);
  assert.match(next("statResume").textContent, /1\/2.*1 removed/);
  let warning;
  next.confirm = (message) => { warning = message; return false; };
  next("resumeBtn").click();
  assert.match(warning, /One question was removed.*2 questions/);
  assert.equal(storage.get(key), before);
  next.confirm = () => true;
  next("resumeBtn").click();
  const current = JSON.parse(storage.get(key));
  assert.deepEqual(current.order, [11, 13]);
  assert.deepEqual(current.answers, { 11: old.answers[11] });
  assert.deepEqual(current.flagged, [11]);
  assert.deepEqual(current.revealed, [11]);
  assert.deepEqual(current.shuffleMap, { 11: old.shuffleMap[11], 13: old.shuffleMap[13] });
  assert.deepEqual(current.revisions, [old.revisions[0], old.revisions[2]]);
  assert.equal(current.idx, 1);
  assert.equal(current.attemptId, old.attemptId);
  assert.equal(storage.has("csa.stats"), false);
});

test("a completely retired bank cannot resume or be replaced without confirmation", async () => {
  const storage = new Map();
  const first = await boot([single], storage);
  first("startBtn").click();
  const before = storage.get("csa.session");
  const next = await boot([{ ...single, id: 42 }], storage);
  assert.equal(next("resumeRow").classList.contains("hidden"), true);
  let warning;
  next.confirm = (message) => { warning = message; return false; };
  next("startBtn").click();
  assert.match(warning, /Replace/);
  assert.equal(storage.get("csa.session"), before);
});

test("letter controls respect the device layout and can be disabled without losing native keys", async () => {
  const storage = new Map();
  const question = { id: 33, type: "multi", text: "Choose two.", options, correct: ["A", "B"] };
  const get = await boot([question], storage);
  assert.equal(get("letterMode").value, "typed");
  get("letterMode").value = "physical";
  get("letterMode").onchange();
  get("startBtn").click();
  assert.equal(get.press("\u0444", { code: "KeyA", isComposing: true }), false);
  assert.equal(get.press("\u0444", { code: "KeyA" }), true);
  assert.equal(get.press("f", { code: "KeyB" }), true);
  assert.equal(get("flagBtn")["aria-pressed"], "false");
  assert.equal(get.press("\u0430", { code: "KeyF", shiftKey: true }), true);
  assert.equal(get("flagBtn")["aria-pressed"], "true");
  const answers = () => JSON.parse(storage.get("csa.session")).answers[33];
  assert.deepEqual(answers(), ["A", "B"]);
  get("homeBrand").click();
  const resumed = await boot([question], storage);
  assert.equal(resumed("letterMode").value, "physical");
  resumed("letterMode").value = "off";
  resumed("letterMode").onchange();
  resumed("resumeBtn").click();
  assert.equal(resumed("letterHint").hidden, true);
  assert.equal(resumed("flagHint").hidden, true);
  assert.equal(resumed("flagBtn")["aria-keyshortcuts"], undefined);
  assert.equal(resumed.press("a", { code: "KeyA" }), false);
  assert.equal(resumed.press("F", { shiftKey: true }), false);
  assert.equal(resumed("flagBtn")["aria-pressed"], "true");
  assert.deepEqual(answers(), ["A", "B"]);
  resumed("qOptions").children[0].focus();
  assert.equal(resumed.press("Enter", { repeat: true }), true);
  assert.deepEqual(answers(), ["A", "B"]);
  assert.equal(resumed.press("Enter"), false);
  assert.deepEqual(answers(), ["B"]);
});

test("overview controls keep quiz shortcuts out of the active question", async () => {
  const bank = [single, { ...single, id: 12 }];
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({ order: [11, 12], mode: "exam" })]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  const press = (target, key, extra) => { target.focus(); get.press(key, extra); };
  const focused = get.focused;
  get("gridToggle").click();
  const filter = get("gridFlaggedBtn");
  get("gridPanel").appendChild(filter);
  press(filter, "Enter");
  assert.equal(filter["aria-pressed"], "true");
  const before = storage.get(key);
  press(filter, "a");
  press(filter, "F", { shiftKey: true });
  press(filter, "ArrowRight");
  assert.equal(storage.get(key), before);
  assert.equal(focused(), filter);
  press(filter, "Escape");
  assert.equal(focused(), get("gridToggle"));
  assert.equal(get("gridToggle")["aria-expanded"], "false");
});

test("arrow keys move through the visible overview without navigating or submitting a quiz", async () => {
  const bank = Array.from({ length: 5 }, (_, i) => ({ ...single, id: 21 + i, text: "Question " + (i + 1) }));
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    order: [25, 21, 22, 23, 24], idx: 4, mode: "exam", answers: {}, flagged: [21],
  })]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  const focused = get.focused;
  const keyOn = (cell, key, extra) => { cell.focus(); get.press(key, extra); };
  get("gridToggle").click();
  const cells = () => [...get("grid").children];
  const stops = () => cells().filter((cell) => cell.tabIndex === 0);
  assert.deepEqual(stops().map((cell) => cell.dataset.question), ["24"]);
  cells().forEach((cell, index) => { cell.offsetTop = 50 * Math.floor(index / 3); });
  keyOn(cells()[4], "ArrowRight");
  assert.equal(focused(), cells()[4]);
  assert.equal(storage.has("csa.stats"), false);
  keyOn(cells()[4], "ArrowUp");
  assert.equal(focused(), cells()[1]);
  keyOn(cells()[1], "ArrowRight");
  assert.equal(focused(), cells()[2]);
  keyOn(cells()[2], "ArrowDown");
  assert.equal(focused(), cells()[4]);
  keyOn(cells()[4], "Home");
  assert.equal(focused(), cells()[0]);
  keyOn(cells()[0], "End");
  keyOn(cells()[4], "ArrowLeft");
  assert.deepEqual(stops().map((cell) => cell.dataset.question), ["23"]);
  keyOn(cells()[3], "a");
  keyOn(cells()[3], "F", { shiftKey: true });
  assert.equal(focused(), cells()[3]);
  const saved = JSON.parse(storage.get(key));
  assert.deepEqual(saved.flagged, [21, 23]);
  assert.deepEqual(saved.answers, {});
  assert.equal(saved.idx, 4);
  assert.equal(get("flagBtn")["aria-pressed"], "false");
  get("gridFlaggedBtn").focus();
  get("gridFlaggedBtn").click();
  assert.deepEqual(stops().map((cell) => cell.dataset.question), ["21"]);
  keyOn(cells()[0], "End");
  assert.equal(focused(), cells()[1]);
  keyOn(cells()[1], "Enter");
  assert.equal(JSON.parse(storage.get(key)).idx, 3);
  assert.equal(focused(), get("qText"));
});

test("resume keeps an unanswered choice editable even when an old checked marker remains", async () => {
  const saved = { mode: "practice", order: [11, 12], answers: { 12: ["A"] }, revealed: [11, 12] };
  const storage = new Map([["csa.session", JSON.stringify(saved)]]);
  const get = await boot([single, { ...single, id: 12 }], storage);
  get("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).revealed, [12]);
  get("qOptions").children[1].click();
  const current = JSON.parse(storage.get("csa.session"));
  assert.deepEqual(current.answers, { 11: ["B"], 12: ["A"] });
  assert.deepEqual(current.revealed, [12, 11]);
});

test("answer counts stay on the original attempt and distinguish all skipped from all wrong", async () => {
  const prior = {
    attempts: 43, history: Array(30).fill(70), best: 100, worst: 0,
    tallies: { 14: [7, 3, 0], 41: [9, 1, 0], 42: [7, 3, 2] },
  };
  const storage = new Map([[historyKey, JSON.stringify(prior)]]);
  const get = await boot([single], storage);
  assert.doesNotMatch(get("statHistory").innerHTML, /9 correct/);
  get("startBtn").click();
  get("finishBtn").click();
  get("newBtn").click();
  get("startBtn").click();
  get("qOptions").children[0].click();
  get("finishBtn").click();
  get("newBtn").click();
  assert.deepEqual(JSON.parse(storage.get(historyKey)).tallies, {
    42: [7, 3, 2], 44: [0, 0, 1], 45: [0, 1, 0],
  });
  const html = get("statHistory").innerHTML;
  assert.ok(html.includes('<th scope="col">Answers</th>'));
  assert.ok(html.includes('<th scope="row">42</th><td>Not recorded</td><td>70%</td><td>Met</td><td>7 correct, 3 wrong, 2 skipped</td>'));
  assert.ok(html.includes('<td>0%</td><td>None graded</td><td>0 correct, 0 wrong, 1 skipped</td>'));
  assert.ok(html.includes('<td>0%</td><td>Below</td><td>0 correct, 1 wrong, 0 skipped</td>'));
});

test("restoring score counts is atomic and requires a matching attempt and percentage", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const withCounts = (tallies) => JSON.stringify({ ...historyBackup, stats: { ...scores, tallies } });
  assert.match(await importHistory(get, withCounts({ 43: [7, 3, 2] })), /History restored/);
  const before = storage.get(historyKey);
  assert.deepEqual(JSON.parse(before).tallies, { 43: [7, 3, 2] });
  get.confirm = () => assert.fail("Invalid counts must not prompt.");
  for (const bad of [null, [], { 44: [7, 3, 0] }, { 43: [7, 3, -1] },
    { 43: [7, 3, "2"] }, { 43: [6, 4, 0] }, { 43: [7, 3, 0, 1] }]) {
    assert.match(await importHistory(get, withCounts(bad)), /valid CSA history/);
    assert.equal(storage.get(historyKey), before);
  }
});

test("the latest topic comparison and the score table must describe the same graded questions", async () => {
  const withTopics = (correct, attempted) => ({
    ...scores,
    tallies: { 43: [7, 3, 2] },
    topicCounts: [{ topic: "Reports", correct, attempted }],
  });
  const file = (stats) => JSON.stringify({ ...historyBackup, stats });
  const storage = new Map();
  const get = await boot([single], storage);
  assert.match(await importHistory(get, file(withTopics(7, 10))), /History restored/);
  const old = storage.get(historyKey);
  get.confirm = () => assert.fail("Conflicting topic totals must not prompt.");
  assert.match(await importHistory(get, file(withTopics(14, 20))), /valid CSA history/);
  assert.equal(storage.get(historyKey), old);

  storage.set(historyKey, JSON.stringify(withTopics(14, 20)));
  const next = await finishTopics(storage, [single], { 11: ["B"] });
  assert.match(next("topicDelta").textContent, /Complete another graded attempt/);
  assert.deepEqual(JSON.parse(storage.get(historyKey)).tallies[43], [7, 3, 2]);
});

test("advancing at the end of an exam focuses Finish until a deliberate activation", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  const exam = element();
  exam.dataset.mode = "exam";
  get("modeSeg").onclick({ target: { closest: () => exam } });
  get("startBtn").click();
  get.press("ArrowRight");
  assert.equal(get.focused(), get("nextBtn"));
  get("qOptions").children[1].focus();
  get.press("Enter");
  get.press("ArrowRight");
  get.press("ArrowRight");
  get.press("Enter", { repeat: true });
  assert.equal(get.focused(), get("nextBtn"));
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  assert.ok(storage.has("csa.session"));
  get.press("Enter");
  assert.equal(get("scorePct").textContent, "100%");
  assert.equal(storage.has("csa.session"), false);
});

test("repeated matching count hints may load but stay hidden as a group", async () => {
  const text = "Pick a shape. (Select 1). (Choose one.)";
  for (const show of [false, true]) {
    const get = await boot([{ ...single, text }], new Map());
    get("showCounts").checked = show;
    get("startBtn").click();
    assert.equal(get("qText").innerHTML, show ? text : "Pick a shape.");
  }
});

test("the topic picker uses result labels before duplicate removal, limits and shuffle", async () => {
  const storage = new Map();
  const question = { ...single, text: "Which report is shown?" };
  const duplicate = { ...question, id: 12 };
  const tagged = { ...single, id: 13, topic: "Reports" };
  const mixed = { ...single, id: 14, text: "Reports and tables" };
  const bank = [question, duplicate, tagged, mixed, { ...single, id: 15 }];
  const get = await boot(bank, storage);
  const topic = get("studyTopic");
  const labels = ["Reports", "Mixed topics", "Unclassified"].sort((a, b) => a.localeCompare(b));
  assert.deepEqual(topic.children.map((o) => o.textContent), ["All topics", ...labels]);
  topic.value = "Reports";
  topic.onchange();
  assert.equal(get("topicPool").textContent, "3 matching questions");
  get("dedupe").checked = true;
  get("dedupe").onchange();
  assert.equal(get("topicPool").textContent, "2 matching questions");
  assert.equal(get("countAll").textContent, "All (2)");
  assert.equal(Number(get("statTotal").textContent), 2);
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [11, 13]);

  const resumed = await boot(bank, storage);
  resumed("studyTopic").value = "Mixed topics";
  resumed("studyTopic").onchange();
  assert.equal(resumed("topicPool").textContent, "1 matching question");
  resumed("resumeBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [11, 13]);
});

test("a topic with no matching types leaves the saved quiz untouched", async () => {
  const saved = JSON.stringify({ order: [11], mode: "exam", answers: { 11: ["B"] } });
  const storage = new Map([["csa.session", saved]]);
  const get = await boot([single, {
    ...single, id: 16, type: "multi", text: "Pick the pair. (Choose two.)", topic: "Knowledge", correct: ["A", "B"],
  }], storage);
  get("studyTopic").value = "Knowledge";
  get("incMulti").checked = false;
  get("incMulti").onchange();
  assert.equal(get("topicPool").textContent, "0 matching questions");
  get("startBtn").click();
  assert.equal(get("toast").textContent, "No questions match this topic and these filters");
  assert.equal(storage.get("csa.session"), saved);
  get("studyTopic").value = "";
  get("studyTopic").onchange();
  assert.equal(get("topicPool").textContent, "1 matching question");
});

test("the illustration filter precedes duplicate removal and respects the selected topic", async () => {
  const panel = { image: "images/figure.png", imageAlt: "Circle above a box." };
  const bank = [
    { ...single, topic: "Reports" },
    { ...single, id: 12, topic: "Reports", ...panel },
    { ...single, id: 13, topic: "Knowledge", text: "Choose an article.", ...panel },
    { ...single, id: 14, topic: "Automation", text: "Choose an action." },
  ];
  const storage = new Map();
  const get = await boot(bank, storage);
  assert.equal(get("imagesOnly").disabled, false);
  get("imagesOnly").checked = true;
  get("imagesOnly").onchange();
  assert.equal(get("topicPool").textContent, "2 matching questions");
  get("dedupe").checked = true;
  get("studyTopic").value = "Automation";
  get("studyTopic").onchange();
  get("startBtn").click();
  assert.equal(storage.has("csa.session"), false);
  assert.match(get("toast").textContent, /No illustrations/);
  get("studyTopic").value = "Reports";
  get("studyTopic").onchange();
  assert.equal(get("countAll").textContent, "All (1)");
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [12]);
  assert.equal(get("qImage").children[0].alt, panel.imageAlt);

  const plain = await boot([single], new Map());
  assert.equal(plain("imagesOnly").disabled, true);
  assert.ok(plain("imageChoice").classList.contains("hidden"));
});

test("illustrated practice keeps the missed order, flags and answer permutations only", async () => {
  const illustrated = { ...single, image: "images/item.png", imageAlt: "Nested rings." };
  const bank = [single, ...[12, 13, 14].map((id) => ({ ...illustrated, id }))];
  const saved = {
    order: [14, 11, 12, 13], mode: "exam", answers: { 11: ["C"], 12: ["B"], 13: ["A"] },
    flagged: [11, 13], shuffleMap: {
      11: [1, 0, 3, 2], 12: [0, 1, 2, 3], 13: [3, 2, 1, 0], 14: [2, 1, 0, 3],
    },
  };
  const storage = new Map([["csa.session", JSON.stringify(saved)]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  get("finishBtn").click();
  const button = get("retryImagesBtn");
  assert.equal(button.textContent, "Practice missed illustrations (2)");
  const previous = button.onclick;
  button.click();
  const practice = JSON.parse(storage.get("csa.session"));
  assert.equal(practice.mode, "practice");
  assert.deepEqual(practice.order, [14, 13]);
  assert.deepEqual(practice.flagged, [13]);
  assert.deepEqual(practice.answers, {});
  assert.deepEqual(practice.shuffleMap, { 14: saved.shuffleMap[14], 13: saved.shuffleMap[13] });
  get("qOptions").children[0].click();
  const progress = storage.get("csa.session");
  previous();
  assert.equal(storage.get("csa.session"), progress);

  const clean = await boot([single], new Map());
  clean("startBtn").click();
  clean("finishBtn").click();
  assert.equal(clean("retryImagesBtn").disabled, true);
  assert.ok(clean("retryImagesBtn").classList.contains("hidden"));
});

test("retry cannot revive a quiz graded elsewhere when its old bytes are still present", async () => {
  const storage = new Map();
  const key = "csa.session";
  const stats = "csa.stats";
  const get = await boot([single], storage);
  get("startBtn").click();
  const original = storage.get(key);
  const closedAttempt = JSON.parse(original).attemptId;
  const set = storage.set.bind(storage);
  storage.set = (name, value) => {
    if (name === key) throw new Error("quota");
    return set(name, value);
  };
  get("flagBtn").click();
  assert.equal(get("storageNotice").hidden, false);
  storage.set = set;
  const grade = JSON.stringify({ attempts: 1, best: 100, closedAttempt });
  storage.set(stats, grade);
  get("storageRetryBtn").click();
  assert.match(get("storageStatus").textContent, /changed elsewhere/);
  assert.equal(get("sessionNotice").hidden, false);
  assert.equal(storage.get(key), original);
  get("finishBtn").click();
  assert.equal(get("scoreNotice").hidden, false);
  assert.equal(storage.get(key), original);
  assert.equal(storage.get(stats), grade);
});

test("Finish checks a recovered history before clearing a quiz another tab already graded", async () => {
  const storage = new Map();
  const key = "csa.session";
  const stats = "csa.stats";
  const read = storage.get.bind(storage);
  storage.get = (name) => {
    if (name === stats) throw new Error("offline");
    return read(name);
  };
  const get = await boot([single], storage);
  get("startBtn").click();
  const original = storage.get(key);
  storage.get = read;
  const closedAttempt = JSON.parse(original).attemptId;
  const grade = JSON.stringify({ attempts: 4, best: 100, closedAttempt });
  storage.set(stats, grade);
  get("finishBtn").click();
  assert.equal(get("scoreNotice").hidden, false);
  assert.equal(storage.get(key), original);
  get("storageRetryBtn").click();
  assert.equal(storage.get(stats), grade);
  get("newBtn").click();
  assert.ok(get("resumeRow").classList.contains("hidden"));
});

test("count review skips blanks and wraps from an overfilled question to an underfilled one", async () => {
  const shape = { id: 23, type: "multi", text: "Pick the shapes. (Choose two.)", options, correct: ["A", "C"] };
  const saved = {
    order: [23, 11, 24], idx: 2, mode: "exam", showCounts: true, flagged: [23],
    answers: { 23: ["A"], 24: ["A", "B", "C"] },
  };
  const storage = new Map([["csa.session", JSON.stringify(saved)]]);
  const get = await boot([shape, single, { ...shape, id: 24, text: "Pick another pair. (Choose two.)" }], storage);
  get("resumeBtn").click();
  get("gridToggle").click();
  assert.equal(get("gridCountBtn").classList.contains("hidden"), false);
  get("gridCountBtn").click();
  const labels = () => get("grid").children.map((cell) => cell["aria-label"]);
  assert.deepEqual(labels(), ["Question 1, check selection count, flagged", "Question 3, check selection count"]);
  assert.equal(get("nextOpenBtn").textContent, "Next count to check");
  get("nextOpenBtn").click();
  assert.equal(JSON.parse(storage.get("csa.session")).idx, 0);
  get("qOptions").children[1].click(); // Right count, wrong choices.
  assert.deepEqual(labels(), ["Question 3, check selection count"]);
  get("nextOpenBtn").click();
  assert.equal(JSON.parse(storage.get("csa.session")).idx, 2);
  get("qOptions").children[1].click();
  assert.equal(get("nextOpenBtn").disabled, true);
  assert.equal(get("gridMatches").textContent, "No matching questions");
  get("gridOpenBtn").click();
  assert.deepEqual(labels(), ["Question 2, unanswered"]);
  assert.equal(get("nextOpenBtn").disabled, false);
  assert.equal(get("nextOpenBtn").textContent, "Next unfinished");
});

test("compare a result with an earlier selected attempt without altering the history", async () => {
  const bank = [{ ...single, topic: "Reports" }, { ...single, id: 12, text: "Which role?", topic: "Users and access" }];
  const storage = new Map();
  await finishTopics(storage, bank, { 11: ["B"] });
  await finishTopics(storage, bank, { 12: ["A"] });
  const third = await finishTopics(storage, bank, { 11: ["A"], 12: ["B"] });
  const saved = storage.get(historyKey);
  const select = third("topicBaseline");
  assert.equal(third("topicCompareRow").hidden, false);
  assert.deepEqual(select.children.map((o) => o.textContent), ["Attempt #2 · 0%", "Attempt #1 · 100%"]);
  assert.equal(select.value, "2");
  assert.match(third("topicDelta").textContent, /\+50\.0 percentage points/);
  select.value = "1";
  select.onchange();
  assert.match(third("topicDelta").textContent, /−50\.0 percentage points/);
  const row = third("topicChanges").children[0].children;
  assert.deepEqual(row.map((cell) => cell.textContent), ["Reports", "1/1", "0/1", "−100.0"]);
  assert.equal(storage.get(historyKey), saved);
  const skipped = await finishTopics(storage, bank, {});
  assert.equal(skipped("topicCompareRow").hidden, true);
  const next = await finishTopics(storage, bank, { 12: ["B"] });
  assert.equal(next("topicBaseline").value, "");
  assert.equal(next("topicDetails").classList.contains("hidden"), true);
  next("topicBaseline").value = "3";
  next("topicBaseline").onchange();
  assert.match(next("topicDelta").textContent, /\+50\.0 percentage points/);
});

test("topic history survives transfer and validates each lifetime number against its own tally", async () => {
  const report = { topic: "Reports", correct: 7, attempted: 10 };
  const history = {
    attempts: 43, history: [70, 70], best: 70, worst: 70,
    tallies: { 42: [7, 3, 0], 43: [14, 6, 0] },
    topicHistory: { 42: [report] },
    topicCounts: [{ ...report, correct: 14, attempted: 20 }], topicAttempt: 43,
  };
  const asFile = (changes) => JSON.stringify({ ...historyBackup, stats: { ...history, ...changes } });
  const storage = new Map();
  const get = await boot([single], storage);
  assert.match(await importHistory(get, asFile({})), /History restored/);
  const stored = storage.get(historyKey);
  get.confirm = () => assert.fail("Invalid topics must not reach confirmation.");
  for (const invalid of [
    { topicHistory: [] }, { topicHistory: null }, { topicHistory: { 41: [report] } },
    { topicHistory: { 43: history.topicCounts } }, { topicHistory: { 42: history.topicCounts } },
    { topicAttempt: 42 }, { topicCounts: undefined },
  ]) assert.match(await importHistory(get, asFile(invalid)), /valid CSA history/);
  assert.equal(storage.get(historyKey), stored);
  let link;
  get("historyDownload").onclick = () => { link = get("historyDownload").href; };
  get("historyExport").click();
  const backup = JSON.parse(decodeURIComponent(link.split(",")[1]));
  assert.deepEqual(backup.stats.topicHistory, history.topicHistory);
  assert.equal(backup.stats.topicAttempt, 43);
  const next = await finishTopics(storage, [single], { 11: ["B"] });
  next("topicBaseline").value = "42";
  next("topicBaseline").onchange();
  assert.match(next("topicDelta").textContent, /\+30\.0 percentage points/);
});

test("rotation prunes the oldest topic rows and a legacy append cannot inherit the last breakdown", async () => {
  const rows = [{ topic: "Reports", correct: 1, attempted: 1 }];
  const history = {
    attempts: 31, history: Array(30).fill(100), best: 100, worst: 100,
    topicHistory: { 2: rows, 3: rows }, topicCounts: rows, topicAttempt: 30,
  };
  const storage = new Map([[historyKey, JSON.stringify(history)]]);
  const next = await finishTopics(storage, [single], { 11: ["B"] });
  assert.equal(next("topicBaseline").value, "");
  assert.deepEqual(next("topicBaseline").children.map((option) => option.value), ["", "30", "3"]);
  const latest = JSON.parse(storage.get(historyKey));
  assert.deepEqual(Object.keys(latest.topicHistory), ["3", "30"]);
  assert.equal(latest.topicAttempt, 32);
});

for (const changed of ["session", "stats"]) {
  test("a last-minute change to " + changed + " prevents both clearing the quiz and recording its score", async () => {
    const storage = new Map();
    const session = "csa.session";
    const stats = "csa.stats";
    const get = await boot([single], storage);
    get("startBtn").click();
    const initial = storage.get(session);
    const replacement = changed === "session"
      ? JSON.stringify({ ...JSON.parse(initial), elapsed: 360 })
      : JSON.stringify({ attempts: 8, best: 100 });
    const read = storage.get.bind(storage);
    let reads = 0;
    storage.get = (name) => {
      if (name === "csa." + changed && ++reads === 2) storage.set(name, replacement);
      return read(name);
    };
    get("finishBtn").click();
    storage.get = read;
    assert.ok(reads >= 2);
    assert.equal(get("scoreNotice").hidden, false);
    assert.equal(storage.get(session), changed === "session" ? replacement : initial);
    assert.equal(storage.get(stats), changed === "stats" ? replacement : undefined);
  });
}

test("compare any two earlier graded attempts from home across intervening and trailing skips", async () => {
  const storage = new Map();
  const bank = [{ ...single, topic: "Reports" }];
  for (const answers of [{ 11: ["B"] }, {}, { 11: ["A"] }, { 11: ["B"] }, {}]) {
    await finishTopics(storage, bank, answers);
  }
  const original = storage.get(historyKey);
  const get = await boot(bank, storage);
  assert.equal(get("pastTopics").hidden, false);
  get("pastTopics").open = true;
  const earlier = get("pastEarlier"), later = get("pastLater");
  const values = (select) => select.children.map((o) => o.value);
  assert.deepEqual(values(later), ["4", "3"]);
  assert.deepEqual(values(earlier), ["3", "1"]);
  assert.equal(later.value, "4");
  assert.equal(earlier.value, "3");
  assert.match(get("pastTopicDelta").textContent, /\+100\.0 percentage points/);
  earlier.value = "1";
  earlier.onchange();
  assert.match(get("pastTopicDelta").textContent, /of 0\.0 percentage points/);
  later.value = "3";
  later.onchange();
  assert.deepEqual(values(earlier), ["1"]);
  assert.deepEqual(get("pastTopicChanges").children[0].children.map((c) => c.textContent),
    ["Reports", "1/1", "0/1", "−100.0"]);
  get.onstorage({ key: historyKey });
  assert.equal(later.value, "3");
  assert.equal(storage.get(historyKey), original);
  assert.equal(storage.has("csa.session"), false);

  storage.delete(historyKey);
  get.onstorage({ key: historyKey });
  assert.equal(get("pastTopics").hidden, true);
  assert.equal(get("pastTopics").open, false);
  assert.equal(get("pastTopicChanges").children.length, 0);
  assert.equal(get("pastTopicDelta").textContent, "");
  assert.equal(earlier.onchange, null);
  assert.equal(later.children.length, 0);
});

test("only numerically matched topic rows qualify for the history comparison", async () => {
  const report = { topic: "Reports", correct: 1, attempted: 2 };
  const stats = {
    attempts: 43, history: [0, 50, 50], topicCounts: [report], topicAttempt: 43,
    topicHistory: { 41: [report], 42: [report] }, tallies: { 42: [2, 2, 1] },
  };
  const storage = new Map([[historyKey, JSON.stringify(stats)]]);
  const get = await boot([single], storage);
  assert.equal(get("pastTopics").hidden, true);
  stats.tallies[42] = [1, 1, 3];
  storage.set(historyKey, JSON.stringify(stats));
  get.onstorage({ key: historyKey });
  assert.equal(get("pastTopics").hidden, false);
  assert.equal(get("pastEarlier").value, "42");
  assert.equal(get("pastLater").value, "43");
});

test("a paused copy keeps its own time and answers without touching a saved attempt or adding scores", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  get("quizCopy").checked = true;
  assert.match(await importQuizFile(get, backup), /Opened a copy/);
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  assert.equal(get("copyNotice").hidden, false);
  assert.equal(get("pausedConflict").hidden, true);
  assert.equal(storage.get("csa.session"), original);

  // The file opens with no running timer. Changes in a different tab must survive.
  get.advance(30000);
  const newer = JSON.stringify({ ...JSON.parse(original), elapsed: 40 });
  storage.set("csa.session", newer);
  get("continueBtn").click();
  get.tick(5750);
  get("pauseBtn").click();
  const link = get("quizDownload");
  let url;
  link.onclick = () => { url = link.href; };
  get("quizExport").click();
  const updated = JSON.parse(decodeURIComponent(url.split(",")[1]));
  assert.deepEqual(updated.quiz.answers, backup.quiz.answers);
  assert.deepEqual(updated.quiz.flagged, backup.quiz.flagged);
  assert.equal(updated.quiz.elapsed, 8);
  assert.equal(updated.quiz.copyOnly, undefined);
  assert.equal(updated.quiz.attemptId, undefined);
  assert.equal(get("sessionNotice").hidden, true);

  get("continueBtn").click();
  get("finishBtn").click();
  assert.equal(get("screen-results").classList.contains("hidden"), false);
  assert.equal(get("scoreNotice").hidden, true);
  assert.equal(storage.has("csa.stats"), false);
  assert.equal(storage.get("csa.session"), newer);
  get.confirm = () => false;
  get("retryFlaggedBtn").click();
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  get.tick(6000);
  get("pauseBtn").click();
  get("pauseHomeBtn").click();
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  get.confirm = () => true;
  get("pauseHomeBtn").click();
  assert.equal(get("copyNotice").hidden, true);
  assert.equal(storage.get("csa.session"), newer);
  assert.equal(storage.has("csa.stats"), false);
  get("resumeBtn").click();
  assert.equal(JSON.parse(storage.get("csa.session")).elapsed, 40);
  assert.equal(get("copyNotice").hidden, true);
});

test("blocked storage permits a file copy and still rejects mismatched question revisions", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const before = [...storage];
  storage.get = () => { throw new Error("blocked"); };
  get("homeBrand").click();
  assert.match(await importQuizFile(get, backup), /storage/);
  get("quizCopy").checked = true;
  const stale = JSON.parse(JSON.stringify(backup));
  stale.quiz.revisions[0] = "outdated";
  assert.match(await importQuizFile(get, stale), /valid/);
  assert.equal(get("screen-start").classList.contains("hidden"), false);
  assert.match(await importQuizFile(get, backup), /Opened a copy/);
  get("continueBtn").click();
  get("finishBtn").click();
  assert.equal(get("screen-results").classList.contains("hidden"), false);
  assert.deepEqual([...storage], before);
});

test("a slow file copy cannot displace the active quiz", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  let deliver;
  get("quizCopy").checked = true;
  const input = get("quizFile");
  input.files = [{ size: 512, text: () => new Promise((resolve) => { deliver = resolve; }) }];
  const reading = input.onchange();
  assert.equal(get("quizCopy").disabled, true);
  get("resumeBtn").click();
  const active = storage.get("csa.session");
  deliver(JSON.stringify(backup));
  await reading;
  assert.equal(get("quizCopy").disabled, false);
  assert.equal(get("copyNotice").hidden, true);
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  assert.match(get("quizImportStatus").textContent, /changed/);
  assert.equal(storage.get("csa.session"), active);
});

function holdImport(input) {
  let release;
  input.files = [{ size: 512, text: () => new Promise((resolve) => { release = resolve; }) }];
  const reading = input.onchange();
  assert.equal(input.disabled, true);
  return async (data) => {
    release(JSON.stringify(data));
    await reading;
  };
}

test("cancelling a pending file lets a second read finish without being overwritten", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  get.confirm = () => assert.fail("Cancelled files must never be applied");
  const input = get("quizFile");
  const late = holdImport(input);
  const history = holdImport(get("historyFile"));
  assert.equal(get("cancelQuiz").hidden, false);
  get("cancelQuiz").click();
  assert.equal(get("cancelQuiz").hidden, true);
  assert.equal(get.focused(), input);
  assert.equal(input.disabled, false);
  assert.equal(get("historyFile").disabled, true);
  assert.equal(get("quizCopy").disabled, false);
  get("quizCopy").checked = true;
  const next = holdImport(input);
  await late(backup);
  assert.equal(input.disabled, true);
  assert.equal(get("cancelQuiz").hidden, false);
  assert.match(get("quizImportStatus").textContent, /Reading/);
  get("cancelHistory").click();
  assert.equal(get("historyFile").disabled, false);
  await next(backup);
  await history(historyBackup);
  assert.match(get("historyStatus").textContent, /cancelled/);
  assert.match(get("quizImportStatus").textContent, /Opened a copy/);
  assert.equal(get("copyNotice").hidden, false);
  assert.equal(storage.has("csa.stats"), false);
  assert.equal(storage.get("csa.session"), original);
});

test("returning home or navigating back cannot revive an earlier file selection", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const page = get;
  get("quizCopy").checked = true;
  const copy = holdImport(get("quizFile"));
  get("resumeBtn").click();
  get("pauseBtn").click();
  get("pauseHomeBtn").click();
  const current = storage.get("csa.session");
  get.confirm = () => assert.fail("An abandoned import must not ask for confirmation");
  assert.equal(get("quizFile").disabled, false);
  await copy(backup);
  assert.equal(get("screen-start").classList.contains("hidden"), false);
  assert.equal(get("copyNotice").hidden, true);
  const history = holdImport(get("historyFile"));
  page.onpagehide({ persisted: true });
  page.onpageshow({ persisted: true });
  assert.equal(get("historyFile").disabled, false);
  await history(historyBackup);
  assert.match(get("historyStatus").textContent, /changed/);
  assert.equal(storage.has("csa.stats"), false);
  assert.equal(storage.get("csa.session"), current);
});

test("jumping through the review preserves attempt positions, flags and grades", async () => {
  const bank = [single, { ...single, id: 22 }, { ...single, id: 23 }];
  const answers = { 11: ["B"], 22: ["A"] };
  const storage = new Map([["csa.session", JSON.stringify({
    mode: "exam", order: [23, 11, 22], answers, flagged: [11, 22],
  })]]);
  const get = await boot(bank, storage);
  const focused = get.focused;
  get("resumeBtn").click();
  get("finishBtn").click();
  assert.equal(focused(), get("verdict"));
  const scores = storage.get("csa.stats");
  assert.ok(scores);
  const list = get("reviewList");
  const picker = get("reviewTarget");
  const jump = get("reviewJumpBtn");
  const [wrong, skipped, flagged] = list.children.map((card) => card.children[1]);
  assert.deepEqual(picker.children.map((option) => option.textContent), [
    "Question 3 · #22 · Incorrect · Flagged",
    "Question 1 · #23 · Skipped",
    "Question 2 · #11 · Correct · Flagged",
  ]);
  assert.equal(wrong["aria-label"], picker.children[0].textContent);
  assert.equal(get("reviewJump").classList.contains("hidden"), false);
  function key(key, overrides = {}) {
    let handled = false;
    list.onkeydown({ key, target: focused(), ...overrides, preventDefault() { handled = true; } });
    return handled;
  }
  get("reviewBtn").click();
  assert.equal(key("ArrowDown"), true);
  assert.equal(focused(), wrong);
  assert.equal(wrong["aria-keyshortcuts"], "Space");
  assert.equal(key(" ", { target: list }), false);
  assert.equal(key(" ", { isComposing: true }), false);
  assert.equal(key(" ", { shiftKey: true }), false);
  assert.equal(key(" "), true);
  assert.equal(key(" ", { repeat: true }), true);
  assert.equal(focused(), wrong);
  assert.match(wrong["aria-label"], /Selected$/);
  assert.match(get("practiceSelection").textContent, /^1 question selected/);
  assert.equal(get("practiceSelectionBtn").disabled, false);
  assert.equal(key("ArrowDown"), true);
  assert.equal(key(" "), true);
  assert.match(get("practiceSelection").textContent, /^2 questions/);
  assert.equal(key(" "), true);
  assert.equal(key("Home"), true);
  assert.equal(key(" "), true);
  assert.equal(get("practiceSelectionBtn").disabled, true);
  assert.doesNotMatch(wrong["aria-label"], /Selected/);
  assert.equal(key("End", { ctrlKey: true }), false);
  assert.equal(key("Escape", { target: wrong.children[0] }), false);
  assert.equal(focused(), wrong);
  picker.value = "1";
  jump.click();
  assert.equal(focused(), skipped);
  assert.equal(key("End"), true);
  assert.equal(focused(), flagged);
  assert.equal(picker.value, "2");
  assert.equal(key("ArrowUp"), true);
  assert.equal(focused(), skipped);
  assert.equal(key("Home"), true);
  assert.equal(focused(), wrong);
  assert.equal(key("Escape"), true);
  assert.equal(focused(), picker);
  assert.equal(picker.value, "0");
  assert.equal(storage.get("csa.stats"), scores);
  assert.equal(storage.has("csa.session"), false);
  get("retrySkippedBtn").click();
  const prior = focused();
  jump.click();
  assert.equal(focused(), prior);
  assert.equal(key("End", { target: list }), false);
});

test("a perfect unflagged attempt has no inactive review controls in the tab order", async () => {
  const get = await boot([single], new Map());
  get("startBtn").click();
  get("qOptions").children[1].click();
  get("finishBtn").click();
  assert.equal(get("reviewJump").classList.contains("hidden"), true);
  assert.equal(get("reviewTarget").disabled, true);
  assert.equal(get("reviewJumpBtn").disabled, true);
  assert.equal(get("reviewList").onkeydown, null);
  assert.equal(get("reviewList")["aria-describedby"], undefined);
  assert.equal(get("moreAnswersBtn").hidden, false);
  get("moreAnswersBtn").click();
  assert.equal(get("reviewJump").classList.contains("hidden"), false);
  assert.equal(get("reviewTarget").disabled, false);
  assert.equal(get("reviewTarget").children.length, 1);
  assert.match(get("reviewTarget").children[0].textContent, /Correct/);
  assert.equal(get("moreAnswersBtn").hidden, true);
});

function practiceBox(entry) {
  return entry.children[0].children[0].children[0];
}

async function selectedPracticeReview() {
  const bank = [single, { ...single, id: 22 }, { ...single, id: 23, image: "images/one.png", imageAlt: "Circle" }];
  const answers = { 11: ["B"], 22: ["A"] };
  // Original attempt shuffles all three questions. The selected set drops 11.
  const shuffleMap = { 22: [2, 1, 0, 3], 23: [3, 0, 1, 2] };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [23, 11, 22], answers, flagged: [11, 22],
    shuffleMap: { 11: [1, 0, 2, 3], ...shuffleMap },
  })]]);
  const get = await boot(bank, storage);
  const focused = get.focused;
  get("resumeBtn").click();
  get("finishBtn").click();
  const prior = storage.get("csa.stats");
  const list = get("reviewList");
  const [wrong, skipped, correct] = list.children.map((card) => practiceBox(card.children[1]));
  return { get, storage, key, shuffleMap, focused, prior, list, wrong, skipped, correct };
}

test("a chosen practice set crosses sections in the original order, with fresh answers", async () => {
  const { get, storage, key, shuffleMap, focused, prior, list, wrong, skipped, correct } = await selectedPracticeReview();
  const button = get("practiceSelectionBtn");
  assert.equal(button.disabled, true);
  assert.match(wrong["aria-label"], /question 3 .*#22/);
  function toggle(box) {
    box.checked = !box.checked;
    box.onchange();
  }
  toggle(correct);
  assert.equal(button.disabled, false);
  toggle(correct);
  assert.equal(button.disabled, true);
  toggle(wrong);
  toggle(skipped);
  assert.match(get("practiceSelection").textContent, /^2 questions/);
  assert.match(get("reviewTarget").children[0].textContent, /Selected/);
  let handled = false;
  list.onkeydown({ key: "Escape", target: skipped, preventDefault() { handled = true; } });
  assert.equal(handled, true);
  assert.equal(focused(), get("reviewTarget"));
  assert.equal(get("reviewTarget").value, "1");

  const other = JSON.stringify({ mode: "exam", order: [22] });
  storage.set(key, other);
  get.confirm = () => false;
  button.click();
  assert.equal(storage.get(key), other);
  assert.equal(skipped.checked, true);
  get.confirm = () => true;
  button.click();
  const fresh = JSON.parse(storage.get(key));
  assert.deepEqual(fresh.order, [23, 22]);
  assert.deepEqual(fresh.answers, {});
  assert.deepEqual(fresh.flagged, [22]);
  assert.deepEqual(fresh.shuffleMap, shuffleMap);
  assert.equal(fresh.mode, "practice");
  assert.equal(fresh.elapsed, 0);
  assert.equal(storage.get("csa.stats"), prior);
  button.click();
  assert.equal(JSON.parse(storage.get(key)).attemptId, fresh.attemptId);
});

test("practising selected answers from a copy cannot replace the local quiz", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  get("quizCopy").checked = true;
  await importQuizFile(get, backup);
  get("continueBtn").click();
  get("finishBtn").click();
  const first = get("reviewList").children.find((card) => card.children.length > 1);
  const box = practiceBox(first.children[1]);
  box.checked = true;
  box.onchange();
  get.confirm = () => assert.fail("This is an isolated copy");
  get("practiceSelectionBtn").click();
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  assert.equal(get("copyNotice").hidden, false);
  assert.equal(storage.get("csa.session"), original);
  assert.equal(storage.has("csa.stats"), false);
});

test("adopting browser scores resolves one conflict and leaves the keyboard choice alone", async () => {
  const storage = new Map();
  const stats = "csa.stats";
  const letters = "csa.letterMode";
  const get = await boot([single], storage);
  get("startBtn").click();
  const set = storage.set.bind(storage);
  storage.set = (key, value) => {
    if (key === stats || key === letters) throw new Error("blocked");
    return set(key, value);
  };
  get("letterMode").value = "off";
  get("letterMode").onchange();
  get("finishBtn").click();
  storage.set = set;
  const scores = JSON.stringify({ attempts: 2, best: 90, history: [80, 90] });
  storage.set(stats, scores);
  storage.set(letters, "physical");
  get("storageRetryBtn").click();
  assert.equal(get("storageChoices").hidden, true);
  get("newBtn").click();
  assert.equal(get("storageChoices").hidden, false);
  assert.equal(get("browserSessionBtn").hidden, true);
  assert.equal(get("browserScoresBtn").hidden, false);
  assert.equal(get("browserLettersBtn").hidden, false);
  get.confirm = () => false;
  get("browserScoresBtn").click();
  assert.equal(get("statAttempts").textContent, 1);
  get.confirm = () => true;
  get("browserScoresBtn").click();
  assert.equal(get("statAttempts").textContent, 2);
  assert.equal(get("browserScoresBtn").hidden, true);
  assert.equal(get("storageChoices").hidden, false);
  assert.equal(get("letterMode").value, "off");
  const read = storage.get.bind(storage);
  storage.get = () => { throw new Error("no permission"); };
  get("browserLettersBtn").click();
  assert.match(get("storageStatus").textContent, /Cannot read/);
  assert.equal(get("letterMode").value, "off");
  storage.get = read;
  get("browserLettersBtn").click();
  assert.equal(get("letterMode").value, "physical");
  assert.equal(get("storageChoices").hidden, true);
  assert.equal(get("storageNotice").hidden, true);
  get("storageRetryBtn").click();
  assert.equal(storage.get(stats), scores);
  assert.equal(storage.get(letters), "physical");
});

test("choosing a browser quiz rechecks its contents after confirmation", async () => {
  const storage = new Map();
  const key = "csa.session";
  const set = storage.set.bind(storage);
  storage.set = (name, value) => {
    if (name === key) throw new Error("blocked");
    return set(name, value);
  };
  const get = await boot([single], storage);
  get("startBtn").click();
  get("homeBrand").click();
  storage.set = set;
  const other = await boot([single], storage);
  other("startBtn").click();
  get("storageRetryBtn").click();
  assert.equal(get("browserSessionBtn").hidden, false);
  get.confirm = () => { other("flagBtn").click(); return true; };
  get("browserSessionBtn").click();
  const updated = storage.get(key);
  assert.match(get("storageStatus").textContent, /changed again/);
  assert.equal(get("storageNotice").hidden, false);
  get("storageRetryBtn").click();
  get.confirm = () => true;
  get("browserSessionBtn").click();
  assert.equal(storage.get(key), updated);
  assert.equal(get("storageNotice").hidden, true);
  get("resumeBtn").click();
  assert.equal(get("flagBtn")["aria-pressed"], "true");
});

test("Next flagged stays inside the visible filter, wraps and follows flag removal", async () => {
  const bank = [21, 22, 23].map((id) => ({ ...single, id }));
  const saved = {
    order: [23, 21, 22], mode: "exam", flagged: [22, 23],
    answers: { 22: ["B"], 23: ["A"] },
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify(saved)]]);
  const get = await boot(bank, storage);
  get("resumeBtn").click();
  const next = () => { get("nextOpenBtn").focus(); get.press("Enter"); };
  const focused = get.focused;
  get("gridToggle").click();
  get("gridFlaggedBtn").click();
  assert.equal(get("nextOpenBtn").textContent, "Next flagged question");
  next();
  assert.equal(JSON.parse(storage.get(key)).idx, 2);
  assert.equal(focused(), get("qText"));
  next();
  assert.equal(JSON.parse(storage.get(key)).idx, 0);
  get("flagBtn").click();
  next();
  assert.equal(JSON.parse(storage.get(key)).idx, 2);
  get("flagBtn").click();
  assert.equal(get("nextOpenBtn").disabled, true);
  assert.deepEqual(JSON.parse(storage.get(key)).answers, saved.answers);
  get("gridAllBtn").click();
  assert.equal(get("nextOpenBtn").disabled, false);
  next();
  assert.equal(JSON.parse(storage.get(key)).idx, 1);
});

test("open a saved quiz as a separate paused attempt without a file or a new grade", async () => {
  const storage = new Map();
  const { get, backup } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  get.confirm = () => assert.fail("opening an unchanged copy needs no replacement");
  get("resumeCopyBtn").click();
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  assert.equal(get("copyNotice").hidden, false);
  get.advance(40000);
  const link = get("quizDownload");
  let url;
  link.onclick = () => { url = link.href; };
  get("quizExport").click();
  assert.deepEqual(JSON.parse(decodeURIComponent(url.split(",")[1])), backup);
  get("continueBtn").click();
  get.tick(3000);
  get("flagBtn").click();
  get("resumeCopyBtn").click();
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
  get.confirm = () => true;
  get("finishBtn").click();
  assert.equal(get("screen-results").classList.contains("hidden"), false);
  assert.equal(get("scoreNotice").hidden, true);
  assert.equal(storage.has("csa.stats"), false);
  assert.equal(storage.get("csa.session"), original);
  get("homeBrand").click();
  get("resumeBtn").click();
  assert.equal(get("copyNotice").hidden, true);
  const saved = JSON.parse(storage.get("csa.session"));
  assert.deepEqual(saved.flagged, backup.quiz.flagged);
  assert.equal(saved.elapsed, backup.quiz.elapsed);
});

test("changes to the bank are applied to a copy only, with a stale snapshot guard", async () => {
  const storage = new Map();
  const { get } = await pausedQuizFile(storage);
  const saved = JSON.parse(storage.get("csa.session"));
  saved.revisions[0] = "0-0";
  const changed = JSON.stringify(saved);
  storage.set("csa.session", changed);
  let asked;
  get.confirm = (message) => { asked = message; return false; };
  get("resumeCopyBtn").click();
  assert.match(asked, /copy.*saved quiz will stay unchanged/i);
  assert.equal(storage.get("csa.session"), changed);
  assert.equal(get("screen-start").classList.contains("hidden"), false);

  const newer = JSON.stringify({ ...saved, elapsed: 37 });
  get.confirm = () => { storage.set("csa.session", newer); return true; };
  get("resumeCopyBtn").click();
  assert.equal(get("replaceNotice").hidden, false);
  assert.equal(get("screen-start").classList.contains("hidden"), false);
  get.confirm = () => true;
  get("resumeCopyBtn").click();
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  let url;
  const link = get("quizDownload");
  link.onclick = () => { url = link.href; };
  get("quizExport").click();
  const copy = JSON.parse(decodeURIComponent(url.split(",")[1])).quiz;
  assert.equal(copy.elapsed, 37);
  assert.notEqual(copy.revisions[0], saved.revisions[0]);
  assert.equal(storage.get("csa.session"), newer);
});

test("discard the displayed quiz only, preserving results, preferences and other sites' keys", async () => {
  const storage = new Map();
  const { get } = await pausedQuizFile(storage);
  const original = storage.get("csa.session");
  assert.equal(get("discardQuizBtn").hidden, false);
  storage.set("csa.stats", JSON.stringify({ history: [80], attempts: 1 }));
  storage.set("csa.theme", "light");
  storage.set("other.session", "unrelated");
  const keep = new Map(storage);
  keep.delete("csa.session");
  get.confirm = () => false;
  get("discardQuizBtn").click();
  assert.equal(storage.get("csa.session"), original);
  get.confirm = () => true;
  get("discardQuizBtn").click();
  assert.deepEqual(storage, keep);
  assert.equal(get("discardQuizBtn").hidden, true);
  assert.equal(get("resumeRow").classList.contains("hidden"), true);
  assert.match(get("storageStatus").textContent, /scores are unchanged/);
});

test("recheck the displayed attempt before deletion, even when Resume is unavailable", async () => {
  const storage = new Map();
  const { get } = await pausedQuizFile(storage);
  const key = "csa.session";
  const saved = storage.get(key);
  storage.set(key, "unreadable");
  get.confirm = () => true;
  get("discardQuizBtn").click();
  assert.equal(storage.get(key), "unreadable");
  assert.equal(get("resumeRow").classList.contains("hidden"), true);
  assert.match(get("discardQuizBtn").textContent, /unusable/);
  assert.match(get("storageStatus").textContent, /changed/);
  get.confirm = () => { storage.set(key, saved); return true; };
  get("discardQuizBtn").click();
  assert.equal(storage.get(key), saved);
  assert.equal(get("resumeRow").classList.contains("hidden"), false);
  get.confirm = () => true;
  storage.delete = () => { throw new Error("storage blocked"); };
  get("discardQuizBtn").click();
  assert.equal(storage.get(key), saved);
  assert.match(get("storageStatus").textContent, /Could not remove/);
  delete storage.delete;
  storage.set(key, "");
  get("discardQuizBtn").click();
  assert.equal(storage.get(key), "");
  get("discardQuizBtn").click();
  assert.equal(storage.has(key), false);
});

test("holding Enter through Pause and Home cannot activate the newly focused button", async () => {
  const get = await boot([single], new Map());
  get("startBtn").click();
  const enter = (id, repeat) => {
    get(id).focus();
    get.press("Enter", { repeat });
  };
  enter("pauseBtn", false);
  enter("pauseHomeBtn", true);
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  enter("pauseHomeBtn", false);
  enter("resumeBtn", true);
  assert.equal(get("screen-start").classList.contains("hidden"), false);
  enter("resumeBtn", false);
  assert.equal(get("screen-quiz").classList.contains("hidden"), false);
});

test("jump by quiz number across a filter without losing answers or submitting the final question", async () => {
  const saved = { order: [12, 11], mode: "exam", flagged: [12], answers: { 12: ["A"], 11: ["B"] } };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify(saved)]]);
  const get = await boot([single, { ...single, id: 12 }], storage);
  const focused = get.focused;
  get("resumeBtn").click();
  const field = get("gridNumber");
  const submit = (value) => {
    field.value = value;
    let cancelled = false;
    get("gridJump").onsubmit({ preventDefault() { cancelled = true; } });
    assert.equal(cancelled, true);
  };
  get("gridToggle").click();
  get("gridFlaggedBtn").click();
  assert.equal(get("grid").children.length, 1);
  assert.equal(get("gridRange").textContent, "(1–2)");
  const original = storage.get(key);
  for (const value of ["", "0", "3", "2.0", "1e0", "-2", "0x2"]) {
    submit(value);
    assert.equal(field["aria-invalid"], "true");
    assert.match(get("gridError").textContent, /1 to 2/);
    assert.equal(focused(), field);
    assert.equal(storage.get(key), original);
    field.oninput();
    assert.equal(get("gridError").textContent, "");
  }
  submit(" 2 ");
  assert.equal(get("gridPanel").classList.contains("hidden"), true);
  assert.equal(focused(), get("qText"));
  assert.equal(JSON.parse(storage.get(key)).idx, 1);
  assert.deepEqual(JSON.parse(storage.get(key)).answers, saved.answers);
  assert.deepEqual(JSON.parse(storage.get(key)).flagged, saved.flagged);
  get("gridToggle").click();
  assert.equal(field.value, "");
  let prevented = 0;
  field.onkeydown({ key: "Enter", repeat: true, preventDefault() { prevented++; } });
  field.onkeydown({ key: "Escape", preventDefault() { prevented++; } });
  assert.equal(prevented, 2);
  assert.equal(focused(), get("gridToggle"));
  submit("1");
  assert.equal(JSON.parse(storage.get(key)).idx, 1);
  assert.equal(storage.has("csa.stats"), false);
});

test("additional correct answers extend the review once without losing selected practice items", async () => {
  const key = "csa.session";
  const answers = { 11: ["B"], 22: ["A"], 23: ["B"] };
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [11, 22, 23], answers, flagged: [23],
  })]]);
  const bank = [single, { ...single, id: 22 }, { ...single, id: 23 }];
  const get = await boot(bank, storage);
  const focused = get.focused;
  get("resumeBtn").click();
  get("finishBtn").click();
  const prior = storage.get("csa.stats");
  const list = get("reviewList");
  const picker = get("reviewTarget");
  const wrong = practiceBox(list.children[0].children[1]);
  wrong.checked = true;
  wrong.onchange();
  assert.equal(picker.children.length, 2);
  assert.equal(get("moreAnswersBtn").textContent, "Show remaining correct answers (1)");
  const expand = get("moreAnswersBtn").onclick;
  expand();
  expand();
  assert.equal(list.children.length, 3);
  assert.equal(picker.children.length, 3);
  assert.match(picker.children[0].textContent, /Selected/);
  assert.match(picker.children[1].textContent, /#23 .*Correct .*Flagged/);
  assert.match(picker.children[2].textContent, /Question 1 .*#11 .*Correct/);
  const item = list.children[2].children[1];
  assert.equal(focused(), item);
  const correct = practiceBox(item);
  correct.checked = true;
  correct.onchange();
  assert.match(get("practiceSelection").textContent, /^2 questions/);
  get("practiceSelectionBtn").click();
  assert.deepEqual(JSON.parse(storage.get(key)).order, [11, 22]);
  assert.equal(storage.get("csa.stats"), prior);
  expand();
  assert.equal(list.children.length, 3);
});

test("starting over cannot silently overwrite a quiz without a readable attempt id", async () => {
  const storage = new Map();
  const { get } = await pausedQuizFile(storage);
  const key = "csa.session";
  for (const raw of ["", "unreadable", '{"order":[999]}']) {
    storage.set(key, raw);
    let asked = 0;
    get.confirm = () => { asked++; return false; };
    get("startBtn").click();
    assert.equal(asked, 1);
    assert.equal(storage.get(key), raw);
    assert.equal(get("screen-start").classList.contains("hidden"), false);
  }
  get.confirm = () => { storage.set(key, "newer"); return true; };
  get("startBtn").click();
  assert.equal(storage.get(key), "newer");
  assert.equal(get("replaceNotice").hidden, false);
  get.confirm = () => true;
  get("startBtn").click();
  assert.ok(JSON.parse(storage.get(key)).attemptId);
});

test("reverse one choice per question without changing shuffled options or saved flags", async () => {
  const sample = {
    id: 42, type: "multi", text: "Which numbers are odd? (Choose two.)",
    options: ["A", "B", "C"].map((letter, i) => ({ letter, text: String(i + 1) })),
    correct: ["A", "C"],
  };
  const key = "csa.session";
  const one = { ...sample, id: 43, type: "single", text: "Which number is even?", correct: ["B"] };
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [42, 43], answers: { 42: ["C"] }, flagged: [42],
    shuffleMap: { 42: [2, 1, 0], 43: [0, 1, 2] },
  })]]);
  const get = await boot([sample, one], storage);
  get("resumeBtn").click();
  const focused = get.focused;
  const press = (item, key, flags) => { item.focus(); get.press(key, flags); };
  const saved = () => JSON.parse(storage.get(key));
  const undo = get("undoChoiceBtn");
  const option = (i) => get("qOptions").children[i];
  assert.equal(undo.hidden, true);
  option(2).click();
  assert.deepEqual(saved().answers[42], ["C", "A"]);
  assert.equal(undo.hidden, false);
  const redo = get("redoChoiceBtn");
  assert.equal(redo.hidden, true);
  assert.match(undo["aria-keyshortcuts"], /Control\+Z/);
  press(option(2), "z", { ctrlKey: true, repeat: true });
  assert.deepEqual(saved().answers[42], ["C", "A"]);
  press(option(2), "z", { metaKey: true });
  assert.equal(focused(), option(2));
  assert.deepEqual(saved().answers[42], ["C"]);
  assert.equal(undo.hidden, true);
  assert.equal(redo.hidden, false);
  assert.match(redo["aria-keyshortcuts"], /Control\+Y/);
  assert.match(get("clearAnswerStatus").textContent, /undone/);
  get("nextBtn").click();
  assert.equal(undo.hidden, true);
  option(1).click();
  option(2).click();
  undo.click();
  assert.deepEqual(saved().answers[43], ["B"]);
  get("prevBtn").click();
  press(option(2), "Z", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(saved().answers, { 42: ["C", "A"], 43: ["B"] });
  assert.deepEqual(saved().flagged, [42]);
  assert.deepEqual(saved().shuffleMap[42], [2, 1, 0]);
  assert.equal("choiceEdits" in saved(), false);
  get("clearAnswerBtn").click();
  assert.equal(undo.hidden, true);
  get("clearAnswerBtn").click();
  assert.deepEqual(saved().answers[42], ["C", "A"]);
});

test("no stale choice or check button can reveal an empty, paused or graded answer", async () => {
  const sample = {
    id: 42, type: "multi", text: "Which numbers are odd? (Choose two.)",
    options: ["A", "B", "C"].map((letter, i) => ({ letter, text: String(i + 1) })),
    correct: ["A", "C"],
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({ mode: "practice", order: [42] })]]);
  const get = await boot([sample], storage);
  get("resumeBtn").click();
  const old = get("qOptions").children[0];
  const undo = get("undoChoiceBtn");
  old.click();
  const check = get("feedback").children[0];
  old.click();
  assert.deepEqual(JSON.parse(storage.get(key)).answers[42], ["A"]);
  get("pauseBtn").click();
  const paused = storage.get(key);
  undo.click();
  check.click();
  assert.equal(storage.get(key), paused);
  get("continueBtn").click();
  undo.click();
  check.click();
  assert.deepEqual(JSON.parse(storage.get(key)).answers, {});
  assert.deepEqual(JSON.parse(storage.get(key)).revealed, []);
  assert.equal(get("feedback").children.length, 0);
  get("redoChoiceBtn").click();
  get("feedback").children[0].click();
  assert.equal(undo.hidden, true);
  assert.equal(get("redoChoiceBtn").hidden, true);
  const locked = storage.get(key);
  undo.click();
  get("redoChoiceBtn").click();
  assert.equal(storage.get(key), locked);
  assert.deepEqual(JSON.parse(locked).revealed, [42]);
});

test("Resume shows the selected attempt and checks its identity before opening or copying it", async () => {
  for (const id of ["resumeBtn", "resumeCopyBtn"]) {
    const storage = new Map();
    const { get } = await pausedQuizFile(storage);
    const key = "csa.session";
    const original = JSON.parse(storage.get(key));
    assert.equal(get("resumeDetails").hidden, false);
    assert.match(get("resumeDetails").textContent, /Question 1 of \d+/);
    const replacement = JSON.stringify({
      ...original, mode: "exam", elapsed: 125,
      attemptId: original.attemptId === "1-2" ? "3-4" : "1-2",
    });
    storage.set(key, replacement);
    get(id).click();
    assert.equal(get("screen-start").classList.contains("hidden"), false);
    assert.equal(get("replaceNotice").hidden, false);
    assert.equal(get("resumeDetails").textContent, "Exam · Question 1 of " + original.order.length + " · Time 2:05");
    assert.equal(storage.get(key), replacement);
    get(id).click();
    assert.equal(get(id === "resumeBtn" ? "screen-quiz" : "screen-paused").classList.contains("hidden"), false);
    assert.equal(get("replaceNotice").hidden, true);
  }
});

test("refreshing saved actions moves focus only when the focused action disappears", async () => {
  for (const id of ["resumeBtn", "resumeCopyBtn", "discardQuizBtn", "homeBrand"]) {
    const storage = new Map();
    const { get } = await pausedQuizFile(storage);
    const action = get(id);
    const key = "csa.session";
    action.focus();
    get.onstorage({ key });
    assert.equal(get.focused(), action);
    // Simulate the browser dropping focus before the refresh finishes.
    const classes = get("resumeRow").classList;
    const add = classes.add;
    classes.add = (name) => {
      add(name);
      if (name === "hidden" && id.startsWith("resume") && get.focused() === action) get("homeBrand").focus();
    };
    storage.delete(key);
    if (id === "resumeCopyBtn") get.onpageshow({ persisted: true });
    else get.onstorage({ key });
    assert.equal(get.focused(), id === "homeBrand" ? action : get("startBtn"));
    assert.equal(storage.has(key), false);
  }
});

test("New session returns focus to Start or a preserved attempt only from results", async () => {
  for (const copy of [false, true]) {
    const storage = new Map();
    const { get } = await pausedQuizFile(storage);
    get(copy ? "resumeCopyBtn" : "resumeBtn").click();
    if (copy) get("continueBtn").click();
    const saved = storage.get("csa.session");
    get("newBtn").click();
    assert.equal(get("screen-quiz").classList.contains("hidden"), false);
    assert.equal(storage.get("csa.session"), saved);
    get("finishBtn").click();
    get("newBtn").focus();
    get.press("Enter");
    assert.equal(get("screen-start").classList.contains("hidden"), false);
    assert.equal(get.focused(), get(copy ? "resumeBtn" : "startBtn"));
    assert.equal(storage.get("csa.session"), copy ? saved : undefined);
  }
});

test("a removed attempt leaves no stale time or question details", async () => {
  const storage = new Map();
  const { get } = await pausedQuizFile(storage);
  storage.delete("csa.session");
  get("resumeBtn").click();
  assert.equal(get("resumeDetails").hidden, true);
  assert.equal(get("resumeDetails").textContent, "");
  assert.equal(get("resumeRow").classList.contains("hidden"), true);
  assert.equal(storage.has("csa.session"), false);
});

test("duplicate removal keeps variants with other choices, keys or question types", async () => {
  const shuffled = options.map((o, i) => ({ ...o, text: options[3 - i].text }));
  const variant = options.map((o) => o.letter === "A" ? { ...o, text: "Other distractor" } : o);
  const bank = [
    single,
    { ...single, id: 12, text: " Pick   the CIRCLE. (Choose one.) ", options: shuffled, correct: ["C"] },
    { ...single, id: 13, options: variant },
    { ...single, id: 14, correct: ["A"] },
    { ...single, id: 15, type: "multi", correct: ["A", "B"] },
    { ...single, id: 16, type: "multi", correct: ["B", "A"] },
  ];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("dedupe").checked = true;
  get("dedupe").onchange();
  assert.equal(get("topicPool").textContent, "4 matching questions");
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [11, 13, 14, 15]);
});

test("duplicate removal keeps distinct diagrams under the same question", async () => {
  const panel = { ...single, id: 12, image: "images/figure.png", imageAlt: "Circle above a box." };
  const bank = [
    single, panel,
    { ...panel, id: 13 },
    { ...panel, id: 14, image: "images/other.png" },
    { ...panel, id: 15, imageAlt: "The box is selected." },
  ];
  const storage = new Map();
  const get = await boot(bank, storage);
  get("dedupe").checked = true;
  get("dedupe").onchange();
  assert.equal(get("topicPool").textContent, "4 matching questions");
  get("imagesOnly").checked = true;
  get("imagesOnly").onchange();
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [12, 14, 15]);
});

test("identical option labels cannot be graded differently, but case can be significant", async () => {
  for (const [label, invalid, correct = "Task"] of [
    [" Task ", true], ["task", false],
    ["Task  name", true, "Task name"], [" Task\tname", true, "Task name"],
    ["Task\r\n name", true, "Task name"], ["Task Name", false, "Task name"],
  ]) {
    const row = {
      id: 72, type: "single", text: "Which identifier?", correct: ["B"],
      options: [{ letter: "A", text: label }, { letter: "B", text: correct }],
    };
    const get = await boot([row], new Map());
    if (invalid) assert.match(get("bankStatus").textContent, /#72 marks identical choices/);
    assert.equal(get("bankLoading").classList.contains("hidden"), !invalid);
  }
});

test("adding missed questions by topic includes skips, keeps individual choices and excludes correct answers", async () => {
  const topic = "Automation";
  const bank = [
    { ...single, topic }, { ...single, id: 22, topic },
    { ...single, id: 23 }, { ...single, id: 24, topic },
  ];
  const answers = { 11: ["B"], 22: ["A"] };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [23, 11, 24, 22], answers, flagged: [11, 22], shuffleMap: {},
  })]]);
  const get = await boot(bank, storage);
  const focused = get.focused;
  get("resumeBtn").click();
  get("finishBtn").click();
  const prior = storage.get("csa.stats");
  const groups = get("practiceGroupChoice");
  const add = get("practiceGroupBtn");
  const clear = get("practiceClearBtn");
  assert.equal(groups.children.length, 2);
  assert.equal(groups.children[0].textContent, "Automation (2)");
  const [wrong, skipped, correct] = get("reviewList").children;
  const other = practiceBox(skipped.children[1]);
  other.checked = true;
  other.onchange();
  groups.value = "Automation";
  add.click();
  add.click();
  assert.match(get("practiceSelection").textContent, /^3 questions/);
  assert.equal(practiceBox(wrong.children[1]).checked, true);
  assert.equal(practiceBox(skipped.children[2]).checked, true);
  assert.equal(!!practiceBox(correct.children[1]).checked, false);
  assert.equal(other.checked, true);
  clear.click();
  assert.equal(other.checked, false);
  assert.equal(focused(), get("reviewTarget"));
  assert.equal(clear.disabled, true);
  assert.equal(get("practiceSelectionBtn").disabled, true);
  assert.doesNotMatch(get("reviewTarget").children[0].textContent, /Selected/);
  add.click();
  get("practiceSelectionBtn").click();
  const fresh = JSON.parse(storage.get(key));
  assert.equal(fresh.mode, "practice");
  assert.deepEqual(fresh.order, [24, 22]);
  assert.deepEqual(fresh.flagged, [22]);
  assert.deepEqual(fresh.answers, {});
  assert.equal(storage.get("csa.stats"), prior);
});

test("a retry can stay out of history and leave the other tab's quiz alone through further retries", async () => {
  const storage = new Map();
  const get = await boot([single], storage);
  get("startBtn").click();
  get("finishBtn").click();
  const score = storage.get("csa.stats");
  assert.ok(score);
  assert.equal(get("retryCopyOption").hidden, false);
  assert.equal(get("retryCopy").checked, false);
  const remote = JSON.stringify({ mode: "exam", order: [11] });
  storage.set("csa.session", remote);
  for (const first of [true, false]) {
    get("retryCopy").checked = first;
    get.confirm = () => assert.fail("a copy must never offer to overwrite a saved quiz");
    get("retrySkippedBtn").click();
    assert.equal(get("copyNotice").hidden, false);
    assert.equal(get("screen-quiz").classList.contains("hidden"), false);
    assert.equal(storage.get("csa.session"), remote);
    get.confirm = () => true;
    get("finishBtn").click();
    assert.equal(get("retryCopyOption").hidden, true);
    assert.equal(storage.get("csa.session"), remote);
    assert.equal(storage.get("csa.stats"), score);
  }
  get("newBtn").click();
  assert.equal(get("copyNotice").hidden, true);
});

test("duplicate removal compares the labels learners see, preserving case", async () => {
  const withLabel = (id, text) => ({
    ...single, id, options: options.map((o) => o.letter === "B" ? { ...o, text } : o),
  });
  const storage = new Map();
  const get = await boot([single, withLabel(21, "Shape \t\n B"), withLabel(22, "Shape b")], storage);
  get("dedupe").checked = true;
  get("dedupe").onchange();
  assert.equal(get("topicPool").textContent, "2 matching questions");
  get("startBtn").click();
  assert.deepEqual(JSON.parse(storage.get("csa.session")).order, [11, 22]);
});

test("recovered repeated letters cannot hide unfinished choices or repair a grade", async () => {
  const question = { ...single, type: "multi", correct: ["A", "C"] };
  for (const letters of [["A", "A"], ["A", "A", "C"]]) {
    const saved = { order: [11], mode: "exam", showCounts: true, answers: { 11: letters } };
    const storage = new Map([["csa.session", JSON.stringify(saved)]]);
    const get = await boot([question], storage);
    assert.equal(get("statResume").textContent, "0/1 · 1 to check");
    get("resumeBtn").click();
    assert.equal(get("choiceCount").textContent,
      new Set(letters).size + " selected · choose 2 · Repeated saved choice. Clear and reselect.");
    get("finishBtn").click();
    assert.equal(get("rCorrect").textContent, 0);
  }
  const saved = { order: [11], mode: "exam", showCounts: false, answers: { 11: ["A", "A"] } };
  const get = await boot([question], new Map([["csa.session", JSON.stringify(saved)]]));
  assert.equal(get("statResume").textContent, "1/1");
  get("resumeBtn").click();
  assert.equal(get("choiceCount").textContent, "");
  get("clearAnswerBtn").click();
  get("qOptions").children[0].click();
  get("qOptions").children[2].click();
  get("finishBtn").click();
  assert.equal(get("rCorrect").textContent, 1);
});

test("wrong and flagged retries keep only their own shuffled options through a reload", async () => {
  const options = ["A", "B", "C"].map((letter) => ({ letter, text: "Choice " + letter }));
  const bank = [22, 23].map((id) => ({ id, type: "single", text: "Pick " + id, options, correct: ["A"] }));
  const key = "csa.session";
  const displayed = (view) => Array.from(view("qOptions").children, (button) => button.dataset.letter);
  for (const action of ["retryWrongBtn", "retryFlaggedBtn"]) {
    const saved = {
      mode: "exam", order: [22, 23], flagged: [22], answers: { 22: ["C"], 23: ["A"] },
      shuffleMap: { 22: [2, 0, 1], 23: [1, 0, 2] },
    };
    const storage = new Map([[key, JSON.stringify(saved)]]);
    const get = await boot(bank, storage);
    get("resumeBtn").click();
    get("finishBtn").click();
    get(action).click();
    const retry = JSON.parse(storage.get(key));
    assert.deepEqual(retry.order, [22]);
    assert.deepEqual(retry.shuffleMap, { 22: [2, 0, 1] });
    assert.deepEqual(retry.flagged, []);
    assert.deepEqual(retry.answers, {});
    assert.deepEqual(displayed(get), ["C", "A", "B"]);
    const resumed = await boot(bank, storage);
    resumed("resumeBtn").click();
    assert.deepEqual(displayed(resumed), ["C", "A", "B"]);
    resumed("qOptions").children[1].click();
    assert.deepEqual(JSON.parse(storage.get(key)).answers, { 22: ["A"] });
    resumed("finishBtn").click();
    assert.equal(Number(resumed("rCorrect").textContent), 1);
  }
});

test("older rounded scores keep compatible counts without accepting a rounded pass", async () => {
  const prior = {
    attempts: 4, best: 100, worst: 0, history: [0, 55, 70, 100],
    tallies: { 1: [1, 407, 0], 2: [6, 5, 0], 3: [16, 7, 0], 4: [218, 1, 0] },
  };
  const storage = new Map([[historyKey, JSON.stringify(prior)]]);
  const get = await boot([single], storage);
  const html = get("statHistory").innerHTML;
  assert.ok(html.includes("1 correct, 407 wrong"));
  assert.ok(html.includes("6 correct, 5 wrong"));
  assert.ok(html.includes("218 correct, 1 wrong"));
  assert.ok(!html.includes("16 correct, 7 wrong"));
  assert.deepEqual(JSON.parse(storage.get(historyKey)), prior);
  get("startBtn").click();
  get("qOptions").children[1].click();
  get("finishBtn").click();
  const saved = JSON.parse(storage.get(historyKey));
  assert.deepEqual(saved.history, [0, 55, 70, 100, 100]);
  assert.deepEqual(saved.tallies, {
    1: [1, 407, 0], 2: [6, 5, 0], 4: [218, 1, 0], 5: [1, 0, 0],
  });
});

test("a downloaded practice set reopens blank, in quiz order and without any score or flag", async () => {
  const { get, storage, key, shuffleMap, wrong, skipped } = await selectedPracticeReview();
  const button = get("practiceExport");
  const link = get("practiceDownload");
  const downloads = [];
  link.onclick = () => downloads.push(decodeURIComponent(link.href.split(",")[1]));
  const before = [...storage];
  assert.equal(button.disabled, true);
  for (const box of [wrong, skipped]) {
    box.checked = true;
    box.onchange();
  }
  assert.equal(button.disabled, false);
  button.click();
  assert.equal(link.href, undefined);
  assert.match(get("practiceExportStatus").textContent, /Practice download requested/);
  assert.equal(downloads.length, 1);
  assert.doesNotMatch(downloads[0], /attemptId|copyOnly|Circle|Square|correct|stats|images\//);
  const file = JSON.parse(downloads[0]);
  assert.equal(file.app, "CSA");
  assert.deepEqual(file.quiz.order, [23, 22]);
  assert.deepEqual(file.quiz.shuffleMap, shuffleMap);
  assert.deepEqual(file.quiz.flagged, []);
  assert.deepEqual(file.quiz.revealed, []);
  assert.deepEqual(file.quiz.answers, {});
  assert.equal(file.quiz.mode, "practice");
  assert.equal(file.quiz.idx, 0);
  assert.equal(file.quiz.elapsed, 0);
  assert.deepEqual([...storage], before);
  const oldExport = button.onclick;
  get("practiceClearBtn").click();
  assert.equal(button.disabled, true);
  assert.equal(get("practiceExportStatus").textContent, "");
  oldExport();
  assert.equal(downloads.length, 1);
  wrong.checked = true;
  wrong.onchange();
  get("homeBrand").click();
  const saved = storage.get(key);
  get("quizCopy").checked = true;
  assert.match(await importQuizFile(get, file), /Opened a copy/);
  assert.equal(storage.get(key), saved);
  assert.equal(get("screen-paused").classList.contains("hidden"), false);
  oldExport();
  assert.equal(downloads.length, 1);
});

test("review zoom scrolls the original image, returns focus on Escape and retires on a failed load", async () => {
  const q = { ...single, image: "images/one.png", imageAlt: "A star." };
  const get = await boot([q], new Map());
  get("startBtn").click();
  get("qOptions").children[0].click();
  get("finishBtn").click();
  const [wrong] = get("reviewList").children;
  const figure = wrong.children[1].children.find((node) => node.classList.contains("qimage"));
  const [view, link, zoom] = figure.children;
  const image = view.children[0];
  assert.equal(zoom["aria-pressed"], "false");
  assert.match(zoom["aria-label"], /11/);
  assert.equal(view.tabIndex, -1);
  zoom.click();
  assert.equal(view.tabIndex, 0);
  assert.equal(get.focused(), view);
  assert.equal(zoom["aria-pressed"], "true");
  assert.equal(view.classList.contains("actual-size"), true);
  assert.equal(view.children[0], image);
  assert.equal(image.src, link.href);
  view.scrollLeft = 160;
  view.scrollTop = 90;
  let handled = 0;
  const preventDefault = () => { handled++; };
  view.onkeydown({ key: "ArrowRight", preventDefault });
  view.onkeydown({ key: "Escape", ctrlKey: true, preventDefault });
  assert.equal(handled, 0);
  assert.equal(view.scrollLeft, 160);
  view.onkeydown({ key: "Escape", preventDefault });
  assert.equal(handled, 1);
  assert.equal(view.scrollLeft, 0);
  assert.equal(view.scrollTop, 0);
  assert.equal(view.tabIndex, -1);
  assert.equal(zoom["aria-pressed"], "false");
  assert.equal(get.focused(), zoom);
  zoom.click();
  image.onerror();
  const retry = figure.children[1];
  assert.equal(get.focused(), retry);
  zoom.click();
  assert.equal(get.focused(), retry);
  retry.click();
  image.onerror();
  assert.equal(figure.children[2]["aria-pressed"], "false");
  assert.equal(get.focused(), figure.children[0].children[0]);
});

test("walk several selections, keep focus, branch after undo and bound the local history", async () => {
  const sample = {
    id: 42, type: "multi", text: "Which numbers are odd? (Choose two.)",
    options: ["A", "B", "C"].map((letter, i) => ({ letter, text: String(i + 1) })),
    correct: ["A", "C"],
  };
  const key = "csa.session";
  const storage = new Map([[key, JSON.stringify({
    mode: "exam", order: [42], answers: {}, shuffleMap: { 42: [2, 1, 0] },
  })]]);
  const get = await boot([sample], storage);
  get("resumeBtn").click();
  const focused = get.focused;
  const press = (item, key, flags) => { item.focus(); get.press(key, flags); };
  const choice = (i) => get("qOptions").children[i];
  const undo = get("undoChoiceBtn");
  const redo = get("redoChoiceBtn");
  const selected = () => JSON.parse(storage.get(key)).answers[42];
  choice(0).click();
  choice(2).click();
  choice(0).click();
  assert.deepEqual(selected(), ["A"]);
  press(choice(0), "z", { ctrlKey: true });
  assert.equal(focused(), choice(0));
  assert.deepEqual(selected(), ["C", "A"]);
  assert.equal(undo.hidden, false);
  assert.equal(redo.hidden, false);
  // Model focus leaving a control as soon as it becomes hidden.
  for (const button of [undo, redo]) {
    let hidden = button.hidden;
    Object.defineProperty(button, "hidden", {
      get: () => hidden,
      set(value) {
        hidden = value;
        if (hidden && focused() === button) get("finishBtn").focus();
      },
    });
  }
  undo.focus();
  undo.click();
  assert.equal(focused(), undo);
  assert.deepEqual(selected(), ["C"]);
  undo.click();
  assert.equal(selected(), undefined);
  assert.equal(undo.hidden, true);
  assert.equal(focused(), redo);
  press(redo, "y", { ctrlKey: true });
  assert.equal(focused(), redo);
  redo.click();
  assert.equal(focused(), redo);
  redo.click();
  assert.deepEqual(selected(), ["A"]);
  assert.equal(redo.hidden, true);
  assert.equal(focused(), undo);
  undo.click();
  undo.click();
  choice(1).click();
  assert.deepEqual(selected(), ["C", "B"]);
  assert.equal(redo.hidden, true);
  redo.click();
  assert.deepEqual(selected(), ["C", "B"]);
  get("clearAnswerBtn").click();
  assert.equal(undo.hidden, true);
  assert.equal(redo.hidden, true);
  for (let index = 0; index < 33; index++) choice(1).click();
  for (let index = 0; index < 32; index++) {
    assert.equal(undo.hidden, false);
    undo.click();
  }
  assert.equal(undo.hidden, true);
  assert.deepEqual(selected(), ["B"]);
  assert.equal("choiceEdits" in JSON.parse(storage.get(key)), false);
  assert.equal(redo.hidden, false);
});
