// Tests for energy-price-card.js in a simulated browser. Run: npm test
const { JSDOM } = require("jsdom");
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const same = (a, b, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), msg); // objects from the jsdom realm

const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
const src = fs.readFileSync(path.join(__dirname, "..", "energy-price-card.js"), "utf8");
w.eval(src);
w.eval(src); // loading twice as a classic script must not throw (no top-level name clashes)
const Card = w.customElements.get("energy-price-card");
const Editor = w.customElements.get("energy-price-card-editor");
assert(Card && Editor, "registered");

const H = 3600000;
const Q = 15 * 60000;
const TZ = "Europe/Amsterdam";
// Monday 7 Dec 2026, local midnight = 23:00 UTC the day before
const MID = Date.UTC(2026, 11, 6, 23, 0);
let NOW = MID + 16 * H + 10 * 60000; // 16:10 local
w.Date.now = () => NOW;
const iso = (ms) => new Date(ms).toISOString();

const PRICE = "sensor.frank_energie_prices_current_electricity_price_all_in";
const MARKET = "sensor.frank_energie_prices_current_electricity_market_price";
const GAS = "sensor.frank_energie_prices_current_gas_price_all_in";

/* n slots of `step` ms from `start`, price from fn(i) */
const slots = (start, n, step, fn) => Array.from({ length: n }, (_, i) => ({
  from: iso(start + i * step), till: iso(start + (i + 1) * step), price: fn(i),
}));
const flat = (v) => () => v;

const st = (state, attributes = {}) => ({ state: String(state), attributes });
const hassOf = (states, extra = {}) => ({
  states, language: "en",
  locale: { language: "en", number_format: "language", time_zone: "server", time_format: "24" },
  config: { time_zone: TZ },
  ...extra,
});
const priceState = (list, extra = {}) => st(0.25, { unit_of_measurement: "€/kWh", prices: list, ...extra });

const cards = [];
function render(config, states) {
  const c = new Card();
  w.document.body.appendChild(c);
  cards.push(c);
  c.setConfig(config || {});
  c.hass = hassOf(states);
  return c;
}
const $ = (c, s) => c.shadowRoot.querySelector(s);
const $$ = (c, s) => [...c.shadowRoot.querySelectorAll(s)];
/* The text as the wide layout shows it: the .short variants are hidden there. */
const wide = (el) => {
  const x = el.cloneNode(true);
  for (const s of x.querySelectorAll(".short")) s.remove();
  return x.textContent.replace(/\s+/g, " ").trim();
};
const status = (c) => wide($(c, ".status .txt"));
const bars = (c) => $$(c, "rect.bar");
const nowLine = (c) => wide($(c, ".nl"));
const fillOf = (r) => r.getAttribute("fill");

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}\n`, e);
    process.exitCode = 1;
  }
};

/* A normal day: 0.20 at night, 0.30 in the evening peak (17..20), 0.10 at 13..15. */
const dayFn = (step) => (i) => {
  const h = (i * step) / H;
  if (h >= 17 && h < 20) return 0.3;
  if (h >= 13 && h < 15) return 0.1;
  return 0.2;
};

test("empty config works with the default entities, hourly today", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, dayFn(H))) });
  assert.strictEqual(bars(c).length, 24);
  assert.strictEqual($(c, ".np").textContent, "€0.200");
  assert.match(nowLine(c), /now · until 17:00 · then €0\.300 ↑/);
  assert.match(status(c), /^Cheapest 3 h/);
  assert(!$(c, ".waitlbl").hidden, "tomorrow placeholder");
  assert.match($(c, ".waitlbl").textContent, /not in yet/); // after 13:00
  assert($(c, "rect.wait-area"));
});

test("quarter-hour prices: 96 bars a day, 192 with tomorrow", () => {
  const list = [...slots(MID, 96, Q, dayFn(Q)), ...slots(MID + 24 * H, 96, Q, dayFn(Q))];
  const c = render({}, { [PRICE]: priceState(list) });
  assert.strictEqual(bars(c).length, 192);
  assert($(c, ".waitlbl").hidden);
  assert(!$(c, "rect.wait-area"));
  assert.match(nowLine(c), /until 16:15 · then €0\.200 →/); // the next slot is a quarter later
  const r = bars(c)[0];
  assert(Number(r.getAttribute("width")) < 15 && Number(r.getAttribute("width")) > 10, "a quarter is 15 minutes wide minus the gap");
});

test("mixed day: hourly today, quarter-hour tomorrow (the switch)", () => {
  const list = [...slots(MID, 24, H, dayFn(H)), ...slots(MID + 24 * H, 96, Q, dayFn(Q))];
  const c = render({}, { [PRICE]: priceState(list) });
  assert.strictEqual(bars(c).length, 120);
  const xs = bars(c).map((r) => Number(r.getAttribute("x")));
  assert(xs[24] > 1440 + 20, "tomorrow starts after the gap between the day panels");
  assert(Math.abs(xs[25] - xs[24] - 15) < 0.01, "quarters are 15 minutes apart");
  assert(Math.abs(xs[1] - xs[0] - 60) < 0.01, "hours are 60 minutes apart");
});

test("HiDiHo01: tomorrow_prices without till are merged", () => {
  const today = slots(MID, 24, H, flat(0.2));
  const tom = Array.from({ length: 24 }, (_, i) => ({ from: iso(MID + 24 * H + i * H), price: 0.15 }));
  const c = render({}, { [PRICE]: priceState(today, { tomorrow_prices: tom }) });
  assert.strictEqual(bars(c).length, 48);
  assert.match(wide($(c, ".stats")), /▾.0\.150/);
});

test("Nord Pool style start/end/value lists", () => {
  const raw = Array.from({ length: 24 }, (_, i) => ({ start: iso(MID + i * H), end: iso(MID + (i + 1) * H), value: 0.21 }));
  const c = render({}, { [PRICE]: st(0.21, { raw_today: raw }) });
  assert.strictEqual(bars(c).length, 24);
});

test("default price entity missing: finds the sensor with an all-in price list", () => {
  const id = "sensor.frank_energie_stroomprijzen_huidige_elektriciteitsprijs_all_in";
  const c = render({}, { [id]: priceState(slots(MID, 24, H, flat(0.2))), "sensor.gas_all_in": priceState([]) });
  assert.strictEqual(bars(c).length, 24);
  const c2 = render({ price: "sensor.other" }, { [id]: priceState(slots(MID, 24, H, flat(0.2))) });
  assert.strictEqual(bars(c2).length, 0, "a configured price entity is never replaced");
  assert.match(status(c2), /sensor\.other not found/);
});

test("header: low, average, high per day; gas", () => {
  const list = [...slots(MID, 24, H, dayFn(H)), ...slots(MID + 24 * H, 24, H, (i) => (i === 12 ? -0.05 : 0.2))];
  const c = render({}, { [PRICE]: priceState(list), [GAS]: st(1.318, { unit_of_measurement: "€/m³" }) });
  const t = wide($(c, ".stats"));
  assert.match(t, /Today.*▾.0\.100.*⌀.0\.204.*▴.0\.300/);
  assert.match(t, /−0\.050/);
  assert($(c, ".stats .neg"), "a negative low is marked");
  assert(!$(c, ".gas").hidden);
  assert.strictEqual($(c, ".gas .v").textContent, "€1.318");
  const c2 = render({ gas: null }, { [PRICE]: priceState(list), [GAS]: st(1.318) });
  assert($(c2, ".gas").hidden);
});

test("tomorrow missing before 13:00 says around 13:00", () => {
  NOW = MID + 10 * H;
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))) });
  assert.match($(c, ".waitlbl").textContent, /around 13:00/);
  assert.match(wide($(c, ".stats")), /around 13:00/);
  NOW = MID + 16 * H + 10 * 60000;
});

test("levels: ±10 % around the day's median by default", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, dayFn(H))) });
  const f = bars(c).map(fillOf);
  assert.strictEqual(f[2], "var(--epc-normal)");
  assert.strictEqual(f[13], "var(--epc-cheap)");
  assert.strictEqual(f[18], "var(--epc-expensive)");
});

test("levels: a deep sunny dip does not turn the rest of the day expensive (median, not mean)", () => {
  const fn = (i) => (i >= 10 && i < 16 ? -0.1 : 0.22);
  const list = [...slots(MID, 24, H, flat(0.2)), ...slots(MID + 24 * H, 24, H, fn)];
  const c = render({}, { [PRICE]: priceState(list) });
  const f = bars(c).slice(24).map(fillOf);
  assert.strictEqual(f[2], "var(--epc-normal)");
  assert.strictEqual(f[12], "var(--epc-negative)");
});

test("levels: cheap_below / expensive_above from the config", () => {
  const c = render({ cheap_below: 0.15, expensive_above: 0.25 }, { [PRICE]: priceState(slots(MID, 24, H, dayFn(H))) });
  const f = bars(c).map(fillOf);
  assert.strictEqual(f[2], "var(--epc-normal)");
  assert.strictEqual(f[13], "var(--epc-cheap)");
  assert.strictEqual(f[18], "var(--epc-expensive)");
});

test("levels: per-slot levels from price analysis sensors win over the median", () => {
  const A = "sensor.analysis_today";
  const lv = Array.from({ length: 24 }, (_, i) => ({ from: iso(MID + i * H), level: i < 6 ? "cheap_solar" : i > 20 ? "expensive" : "normal" }));
  const c = render({ level: A }, { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))), [A]: st("x", { slots: lv, thresholds: { cheap: 0.1, expensive: 0.3 } }) });
  const f = bars(c).map(fillOf);
  assert.strictEqual(f[1], "var(--epc-cheap)");
  assert.strictEqual(f[10], "var(--epc-normal)");
  assert.strictEqual(f[22], "var(--epc-expensive)");
});

test("negative prices: blue, below the zero line, dashed zero", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, (i) => (i === 20 ? -0.08 : 0.2))) });
  const r = bars(c)[20];
  assert.strictEqual(fillOf(r), "var(--epc-negative)");
  const zero = $(c, "line.zero");
  assert(zero.classList.contains("neg"));
  assert(Number(r.getAttribute("y")) >= Number(zero.getAttribute("y1")) - 0.01, "drawn downward from zero");
  assert($(c, ".ylab.neg"));
});

test("past bars are grey, the current one is not", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))) });
  assert(bars(c)[10].classList.contains("past"));
  assert(bars(c)[16].classList.contains("cur"));
  assert(!bars(c)[17].classList.contains("past"));
});

test("cheapest block still to come, in the status line and as a band", () => {
  const list = [...slots(MID, 96, Q, flat(0.2)), ...slots(MID + 24 * H, 96, Q, (i) => (i >= 8 && i < 20 ? 0.05 : 0.2))];
  const c = render({ show_cheapest: true }, { [PRICE]: priceState(list) });
  assert.match(status(c), /Cheapest 3 h 02:00–05:00 Tue ⌀ €0\.050/);
  assert($(c, "rect.block"));
  assert(!$(c, ".blocklbl").hidden);
  const c2 = render({ cheapest_hours: 1.5 }, { [PRICE]: priceState(list) });
  assert.match(status(c2), /1\.5 h 02:00/);
  assert(!$(c2, "rect.block"), "no band without show_cheapest");
});

test("cheapest block across hourly today and quarter-hour tomorrow", () => {
  const list = [...slots(MID, 24, H, (i) => (i === 23 ? 0.05 : 0.2)), ...slots(MID + 24 * H, 96, Q, (i) => (i < 4 ? 0.05 : 0.2))];
  const c = render({ cheapest_hours: 2 }, { [PRICE]: priceState(list) });
  assert.match(status(c), /2 h 23:00–01:00 ⌀ €0\.050/);
});

test("cheapest block that started already says now", () => {
  const c = render({ cheapest_hours: 1 }, { [PRICE]: priceState(slots(MID, 24, H, (i) => (i === 16 ? 0.01 : 0.2))) });
  assert.match(status(c), /1 h now – 17:00/);
});

test("market line, only with show_market", () => {
  const list = slots(MID, 24, H, flat(0.2));
  const m = slots(MID, 24, H, flat(0.05));
  const s = { [PRICE]: priceState(list), [MARKET]: priceState(m) };
  assert(!$(render({}, s), "path.market"));
  const c = render({ show_market: true }, s);
  assert($(c, "path.market.past"));
  assert($(c, "path.market:not(.past)"));
});

test("tap a bar: time, price, level and market in the status line; tap again closes", () => {
  const s = { [PRICE]: priceState(slots(MID, 24, H, dayFn(H))), [MARKET]: priceState(slots(MID, 24, H, flat(0.05))) };
  const c = render({ show_market: true }, s);
  c._select(MID + 18 * H);
  assert.match(status(c), /Today 18:00–19:00 €0\.300 expensive · market €0\.050/);
  assert($(c, "rect.sel"));
  c._select(null);
  assert.match(status(c), /^Cheapest/);
});

test("hours_back: the chart starts that long before now", () => {
  const list = [...slots(MID, 96, Q, flat(0.2)), ...slots(MID + 24 * H, 96, Q, flat(0.2))];
  const c = render({ hours_back: 2 }, { [PRICE]: priceState(list) });
  assert.strictEqual(c._view.t0, MID + 14 * H);
  assert.strictEqual(bars(c).length, 192 - 56);
});

test("DST day: 23 hourly slots in spring, the axis keeps clock hours", () => {
  NOW = Date.UTC(2027, 2, 28, 10, 0); // Sunday 28 March 2027, 12:00 CEST
  const mid = Date.UTC(2027, 2, 27, 23, 0);
  const c = render({}, { [PRICE]: priceState(slots(mid, 23, H, flat(0.2))) });
  assert.strictEqual(bars(c).length, 23);
  assert.strictEqual(c._view.t0, mid);
  const labels = $$(c, ".axis span").map((s) => s.textContent);
  same(labels.slice(0, 4), ["Today", "06", "12", "18"]); // clock hours on a 23 hour day
  NOW = MID + 16 * H + 10 * 60000;
});

test("re-renders only when one of its own entities changes", () => {
  const s = { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))), "light.x": st("on") };
  const c = render({}, s);
  let n = 0;
  const orig = c._render.bind(c);
  c._render = () => { n++; orig(); };
  c.hass = hassOf({ ...s, "light.x": st("off") });
  assert.strictEqual(n, 0);
  c.hass = hassOf({ ...s, [PRICE]: priceState(slots(MID, 24, H, flat(0.3))) });
  assert.strictEqual(n, 1);
});

test("hold and tap go through hass-action on the price sensor", () => {
  const c = render({ hold_action: { action: "more-info" } }, { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))) });
  const got = [];
  c.addEventListener("hass-action", (e) => got.push(e.detail));
  c._run(c._config.tap_action, "tap");
  assert.strictEqual(got[0].config.entity, PRICE);
  assert.strictEqual(got[0].action, "tap");
});

test("two day panels with a gap; the day name starts each panel", () => {
  const list = [...slots(MID, 24, H, flat(0.2)), ...slots(MID + 24 * H, 24, H, flat(0.2))];
  const c = render({}, { [PRICE]: priceState(list) });
  assert.strictEqual($$(c, ".pane:not(.past)").length, 2);
  assert($(c, ".pane.past"), "today's past is shaded");
  same($$(c, ".axis span.day").map((x) => x.textContent), ["Today", "Tue"]);
  assert(!$(c, ".daysep"), "no line at midnight");
  assert.strictEqual(c._view.unit(0.495), null, "the middle of the gap is no slot");
  assert.strictEqual(c._view.unit(0), MID);
});

test("price now: tag on the marker, outlined bar, dashed line ahead", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, dayFn(H))) });
  assert.strictEqual($(c, ".nowtag").textContent, "now €0.200");
  assert(bars(c)[16].classList.contains("cur"));
  assert($(c, "line.nowlevel"), "dashed line at the price now");
  assert.strictEqual($(c, ".np").style.color, "var(--epc-normal)");
  assert($(c, "line.grid"));
  // the grid line is left out when it would lie on the price-now line
  const c2 = render({}, { [PRICE]: priceState(slots(MID, 24, H, (i) => (i === 16 ? 0.3 : 0.2))) });
  assert(!$(c2, "line.grid"));
});

test("gas also in the status line, for narrow cards", () => {
  const c = render({}, { [PRICE]: priceState(slots(MID, 24, H, flat(0.2))), [GAS]: st(1.318, { unit_of_measurement: "€/m³" }) });
  assert.strictEqual($(c, ".gas2").textContent, "Gas €1.318");
});

test("config errors", () => {
  const bad = [
    { pricez: 1 }, { price: null }, { price: "nope" }, { cheapest_hours: 0.3 }, { cheapest_hours: 13 },
    { decimals: 5 }, { colors: { pink: "#f0f" } }, { show_market: "yes" }, { cheap_below: 0.4, expensive_above: 0.2 },
    { hours_back: 30 }, { level: ["a.b", "c.d", "e.f"] },
  ];
  for (const b of bad) assert.throws(() => new Card().setConfig(b), undefined, JSON.stringify(b));
  new Card().setConfig({ market: null, gas: null, colors: { cheap: "#0f0" }, grid_options: { rows: 4 } });
});

test("editor: defaults shown, only non-defaults written, unknown keys kept", () => {
  const d = Editor.toData({});
  assert.strictEqual(d.price, PRICE);
  assert.strictEqual(d.gas, GAS);
  assert.strictEqual(d.cheapest_hours, 3);
  same(Editor.toConfig(d, { type: "custom:energy-price-card", grid_options: { rows: 4 } }),
    { type: "custom:energy-price-card", grid_options: { rows: 4 } });
  const d2 = { ...d, gas: "", show_market: true, cheapest_hours: 2, cheap_below: 0.2, colors: { ...d.colors, cheap: "#0f0" }, level: ["sensor.a", "sensor.b"] };
  const out = Editor.toConfig(d2, {});
  same(out, {
    type: "custom:energy-price-card", gas: null, level: ["sensor.a", "sensor.b"], cheapest_hours: 2, cheap_below: 0.2,
    show_market: true, colors: { cheap: "#0f0" },
  });
  same(Editor.toConfig(Editor.toData(out), {}), out, "round trip");
  new Card().setConfig(out);
  const cleared = Editor.toConfig({ ...d, price: "" }, {});
  assert(!("price" in cleared), "a cleared price falls back to the default");
  new Card().setConfig(cleared);
});

for (const c of cards) c.remove();
console.log(`${passed} tests passed`);
