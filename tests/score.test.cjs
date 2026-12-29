const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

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
    scrollIntoView() {},
    click() { if (!this.disabled) this.onclick(); },
  };
}

async function boot(bank, storage) {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  get("incSingle").checked = get("incMulti").checked = true;
  get("gridPanel").classList.add("hidden");
  const document = { ...element(), documentElement: element(), createElement: element, getElementById: get };
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  app.runInNewContext({
    document, localStorage, window: { addEventListener() {}, scrollTo() {} },
    fetch: async () => ({ json: async () => bank }),
    confirm: () => true,
    setInterval: () => 1, clearInterval() {},
  });
  await new Promise(setImmediate);
  return get;
}

for (const [correct, graded, skipped, expected, passed] of [
  [0, 0, 2, 0, false],
  [6, 10, 0, 60, false],
  [16, 23, 0, 69.5, false],
  [275, 393, 0, 69.9, false],
  [7, 10, 0, 70, true],
  [7, 10, 4, 70, true],
  [12, 17, 0, 71, true],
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
  assert.equal(figure.textContent, "Image unavailable. " + second.imageAlt);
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
  const [image, link] = figure.children;
  assert.equal(image.alt, imageQuestion.imageAlt);
  assert.equal(link.href, "images/one%20diagram.png");
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.match(link["aria-label"], /question 11 .*new tab/);
  assert.ok(!skipped.children[1].children.some((child) => child.classList.contains("qimage")));
});
