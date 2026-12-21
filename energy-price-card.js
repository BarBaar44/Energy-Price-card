/*
 * Energy Price Card
 * Dynamic electricity prices for today and tomorrow as one bar chart, drawn by
 * the card itself (plain SVG, no charting library). Made for the Frank Energie
 * integration, works with any sensor that has a `prices` list of
 * { from, till, price } slots.
 *
 * Every slot is placed by its own start and end time, never by its index, so
 * hourly prices, quarter-hour prices (96 bars a day) and a day of each mixed
 * (the switch from hourly to quarter-hour) all draw correctly.
 *
 * Read only: tap a bar for its time and price; tap and hold on the header or
 * the status line go through Home Assistant's own action handler (hass-action).
 *
 * https://github.com/BarBaar44/Energy-Price-card  (MIT)
 */

// Everything sits in one block so the top-level names cannot clash with the
// sister cards when the files are loaded as classic scripts.
{
const VERSION = "0.2.0";

const EPC_HOLD_MS = 500;
const EPC_MOVE_PX = 10;
const EPC_TICK_MS = 30000; // the now marker moves and slots pass without a state change
const EPC_DETAIL_MS = 8000; // a tapped bar's details stay this long
const EPC_H = 3600000;
const EPC_PUBLISH_HOUR = 13; // tomorrow's prices usually arrive around this hour

/* Defaults: the entity ids a new Frank Energie installation creates (English). */
const EPC_DEFAULTS = {
  price: "sensor.frank_energie_prices_current_electricity_price_all_in",
  market: "sensor.frank_energie_prices_current_electricity_market_price",
  gas: "sensor.frank_energie_prices_current_gas_price_all_in",
  level: null,
  hours_back: null,
  cheap_below: null,
  expensive_above: null,
  cheapest_hours: 3,
  show_cheapest: false,
  show_market: false,
  decimals: 3,
};

const EPC_COLORS = {
  cheap: "var(--success-color, #43a047)",
  normal: "var(--warning-color, #ffa600)",
  expensive: "var(--error-color, #db4437)",
  negative: "var(--info-color, #039be5)",
  market: "var(--primary-text-color, #e1e1e1)",
  cheapest: "var(--success-color, #43a047)",
  now: "var(--primary-text-color, #e1e1e1)",
  tomorrow: "var(--disabled-color, #9e9e9e)",
  past: "var(--disabled-color, #9e9e9e)",
  panel: "rgba(127, 127, 127, .09)",
};

const EPC_ENTITY_KEYS = ["price", "market", "gas"];
const EPC_LEVELS = { cheap_solar: "cheap", cheap: "cheap", normal: "normal", expensive: "expensive" };

/*
 * Per-slot levels from price analysis sensors (a `slots` list with from and level):
 * start ms -> cheap | normal | expensive. cheap_solar counts as cheap.
 */
const epcLevelsOf = (states) => {
  const out = new Map();
  for (const st of states) {
    const slots = st && st.attributes && st.attributes.slots;
    if (!Array.isArray(slots)) continue;
    for (const x of slots) {
      const s = x && epcMs(x.from ?? x.start);
      const l = x && EPC_LEVELS[String(x.level || "").toLowerCase()];
      if (s != null && l) out.set(s, l);
    }
  }
  return out;
};
const EPC_KNOWN = ["type", ...EPC_ENTITY_KEYS, "level", "cheap_below", "expensive_above", "cheapest_hours", "show_cheapest",
  "show_market", "hours_back", "decimals", "colors", "tap_action", "hold_action",
  "grid_options", "layout_options", "view_layout", "visibility", "card_mod"];
const EPC_BAD = ["unknown", "unavailable", "none", ""];

const epcNum = (v) => (v === undefined || v === null || v === "" || typeof v === "boolean" || isNaN(Number(v)) ? null : Number(v));
const epcId = (v) => typeof v === "string" && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(v);
const epcState = (s) => (!s || EPC_BAD.includes(String(s.state).trim().toLowerCase()) ? null : epcNum(s.state));
const epcMs = (v) => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v < 1e11 ? v * 1000 : v;
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
};

/*
 * A price list -> slots { s, e, p } (ms, ms, price), sorted, one per start.
 * Accepts from/till/price (Frank Energie, EnergyZero and easyEnergy templates)
 * and start/end/value (Nord Pool style). A missing end is the next start, or
 * the previous slot's length.
 */
const epcParse = (list) => {
  if (!Array.isArray(list)) return [];
  const by = new Map();
  for (const it of list) {
    if (!it || typeof it !== "object") continue;
    const s = epcMs(it.from ?? it.start ?? it.start_time);
    const p = epcNum(it.price ?? it.value ?? it.total);
    if (s == null || p == null) continue;
    const e = epcMs(it.till ?? it.end ?? it.end_time);
    by.set(s, { s, e: e != null && e > s ? e : null, p });
  }
  const out = [...by.values()].sort((a, b) => a.s - b.s);
  for (let i = 0; i < out.length; i++) {
    if (out[i].e != null) continue;
    const next = out[i + 1];
    const prev = out[i - 1];
    out[i].e = next ? next.s : out[i].s + (prev ? prev.e - prev.s : EPC_H);
  }
  return out;
};

/* All slots a sensor carries: `prices` (+ `tomorrow_prices`), else `prices_today` + `prices_tomorrow`, else `raw_today` + `raw_tomorrow`. */
const epcSlotsOf = (stateObj) => {
  const a = (stateObj && stateObj.attributes) || {};
  if (Array.isArray(a.prices)) return epcParse([...a.prices, ...(Array.isArray(a.tomorrow_prices) ? a.tomorrow_prices : [])]);
  if (Array.isArray(a.prices_today) || Array.isArray(a.prices_tomorrow)) {
    return epcParse([...(a.prices_today || []), ...(a.prices_tomorrow || [])]);
  }
  return epcParse([...(a.raw_today || []), ...(a.raw_tomorrow || [])]);
};

/* Time-weighted low, average and high of a set of slots. */
const epcStats = (slots) => {
  if (!slots.length) return null;
  let lo = Infinity, hi = -Infinity, sum = 0, dur = 0;
  for (const x of slots) {
    lo = Math.min(lo, x.p);
    hi = Math.max(hi, x.p);
    sum += x.p * (x.e - x.s);
    dur += x.e - x.s;
  }
  // time-weighted median: one deep solar dip should not turn the rest of the day expensive
  const sorted = [...slots].sort((a, b) => a.p - b.p);
  let acc = 0, med = sorted[0].p;
  for (const x of sorted) {
    acc += x.e - x.s;
    med = x.p;
    if (acc >= dur / 2) break;
  }
  return { lo, hi, avg: dur ? sum / dur : 0, med };
};

/*
 * The cheapest block of `hours` that has not ended yet: consecutive slots
 * without gaps, starting at the current slot or later. Weighted by duration,
 * so it works with hourly, quarter-hour and mixed slots. Ties: the earliest.
 */
const epcCheapest = (slots, now, hours) => {
  const len = hours * EPC_H;
  if (!(len > 0)) return null;
  let best = null;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i].e <= now) continue;
    const start = slots[i].s;
    const end = start + len;
    let sum = 0, t = start, ok = false;
    for (let j = i; j < slots.length; j++) {
      const x = slots[j];
      if (x.s !== t) break; // a gap
      const take = Math.min(x.e, end) - x.s;
      sum += x.p * take;
      t = x.s + take;
      if (t >= end) { ok = true; break; }
    }
    if (!ok) continue;
    const avg = sum / len;
    if (!best || avg < best.avg - 1e-9) best = { s: start, e: end, avg };
  }
  return best;
};

/* ---- time in Home Assistant's time zone -------------------------------------------- */

const epcFmtCache = new Map();
const epcFmt = (tz, opts) => {
  const key = `${tz || ""}|${JSON.stringify(opts)}`;
  if (!epcFmtCache.has(key)) {
    try {
      epcFmtCache.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: tz || undefined, ...opts }));
    } catch (_) {
      epcFmtCache.set(key, new Intl.DateTimeFormat("en-GB", opts));
    }
  }
  return epcFmtCache.get(key);
};
const epcParts = (ms, tz) => {
  const o = {};
  for (const p of epcFmt(tz, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms))) {
    o[p.type] = p.value;
  }
  return { day: `${o.year}-${o.month}-${o.day}`, h: Number(o.hour) % 24, m: Number(o.minute), s: Number(o.second) };
};
/* The start of the day `ms` falls in (DST days included). */
const epcMidnight = (ms, tz) => {
  const p = epcParts(ms, tz);
  const guess = ms - ((p.h * 60 + p.m) * 60 + p.s) * 1000 - (((ms % 1000) + 1000) % 1000);
  for (const adj of [0, -EPC_H, EPC_H]) {
    const q = epcParts(guess + adj, tz);
    if (q.day === p.day && q.h === 0 && q.m === 0) return guess + adj;
  }
  return guess;
};

const EPC_STYLE = `
  :host { --epc-divider: var(--divider-color, rgba(127, 127, 127, .25)); }
  ha-card {
    height: 100%; box-sizing: border-box; overflow: hidden; container-type: inline-size;
    display: flex; flex-direction: column; padding: 9px 14px 8px; gap: 5px;
  }
  .tap { cursor: pointer; outline: none; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; }
  .tap.pressed { opacity: .7; }
  .tap:focus-visible { box-shadow: 0 0 0 2px var(--primary-color); border-radius: 6px; }

  .head { display: flex; align-items: center; gap: 14px; flex: none; }
  .nowbox { flex: none; min-width: 0; }
  .np { font-size: 28px; line-height: 30px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -.5px; color: var(--primary-text-color); }
  .nl { font-size: 11px; line-height: 13px; color: var(--secondary-text-color); white-space: nowrap; }
  .head .gas { margin-left: auto; }
  .stats {
    display: grid; grid-template-columns: auto auto auto auto; column-gap: 10px;
    font-size: 12px; line-height: 15px; color: var(--secondary-text-color); white-space: nowrap; min-width: 0;
  }
  .stats .lbl { color: var(--primary-text-color); font-weight: 500; }
  .stats .v { font-variant-numeric: tabular-nums; }
  .stats .wait { grid-column: 2 / -1; font-style: italic; }
  .stats .neg { color: var(--epc-negative); font-weight: 500; }
  .gas { text-align: right; font-size: 12px; line-height: 15px; color: var(--secondary-text-color); white-space: nowrap; }
  .gas .v { color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .gas[hidden] { display: none; }

  .chart { position: relative; flex: 1 1 auto; min-height: 50px; touch-action: pan-y; cursor: crosshair; user-select: none; -webkit-user-select: none; }
  .plot { position: absolute; left: 0; right: 0; top: 2px; bottom: 15px; }
  .plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; display: block; }
  .grid { stroke: var(--epc-divider); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .zero { stroke: var(--secondary-text-color); stroke-width: 1; vector-effect: non-scaling-stroke; opacity: .7; }
  .zero.neg { stroke: var(--epc-negative); stroke-dasharray: 3 3; opacity: 1; }
  .bar.past { fill: var(--epc-past); opacity: .22; }
  .panes { position: absolute; inset: -3px 0 -16px 0; pointer-events: none; }
  .pane { position: absolute; top: 0; bottom: 0; border-radius: 6px; background: var(--epc-panel); }
  .pane.past { background: var(--epc-panel); border-radius: 6px 0 0 6px; }
  .bar.cur { opacity: 1; }
  .sel { fill: var(--primary-text-color); opacity: .14; }
  .block { fill: var(--epc-cheapest); opacity: .16; }
  .block-edge { stroke: var(--epc-cheapest); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
  .market { fill: none; stroke: var(--epc-market); stroke-width: 1.5; stroke-linejoin: round; vector-effect: non-scaling-stroke; opacity: .85; }
  .market.past { opacity: .35; }
  .wait-area { fill: url(#epc-hatch); }

  .ylab {
    position: absolute; left: 0; transform: translateY(-50%); font-size: 10px; line-height: 12px;
    color: var(--secondary-text-color); font-variant-numeric: tabular-nums; pointer-events: none;
    text-shadow: 0 0 3px var(--card-background-color, var(--ha-card-background, #1c1c1c)), 0 0 3px var(--card-background-color, var(--ha-card-background, #1c1c1c));
  }
  .ylab.neg { color: var(--epc-negative); }
  .labels.right .ylab { left: auto; right: 0; }
  .nowline { position: absolute; top: -2px; bottom: 0; width: 0; border-left: 1.5px solid var(--epc-now); margin-left: -.75px; pointer-events: none; }
  .nowline::before {
    content: ""; position: absolute; top: -1px; left: -4.75px; border: 4px solid transparent; border-top: 5px solid var(--epc-now);
  }
  .nowline[hidden] { display: none; }
  .nowtag {
    position: absolute; top: -4px; left: 5px; padding: 0 5px; border-radius: 5px; font-size: 11px; line-height: 14px;
    font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums;
    background: var(--epc-tag, var(--epc-now)); color: var(--card-background-color, var(--ha-card-background, #1c1c1c));
  }
  .nowline.flip .nowtag { left: auto; right: 5px; }
  .nowlevel { stroke: var(--epc-now); stroke-width: 1; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; opacity: .7; }
  .bar.cur { stroke: var(--epc-now); stroke-width: 1.5; vector-effect: non-scaling-stroke; paint-order: stroke; }
  .waitlbl {
    position: absolute; top: 50%; transform: translate(-50%, -50%); font-size: 11px; line-height: 14px; text-align: center;
    color: var(--secondary-text-color); font-style: italic; pointer-events: none; white-space: nowrap;
  }
  .waitlbl[hidden], .blocklbl[hidden] { display: none; }
  .blocklbl.low {
    top: 14px; padding: 0 3px; border-radius: 4px;
    background: var(--card-background-color, var(--ha-card-background, #1c1c1c));
  }
  .blocklbl {
    position: absolute; top: 0; font-size: 10px; line-height: 12px; color: var(--epc-cheapest); font-weight: 500;
    white-space: nowrap; pointer-events: none;
  }
  .axis { position: absolute; left: 0; right: 0; bottom: 0; height: 12px; font-size: 10px; line-height: 12px; color: var(--secondary-text-color); pointer-events: none; }
  .axis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .axis span.day { transform: translateX(4px); }
  .axis span.day { color: var(--primary-text-color); font-weight: 500; }

  .status {
    flex: none; display: flex; align-items: center; gap: 6px; font-size: 13px; line-height: 18px; min-width: 0;
    color: var(--secondary-text-color); white-space: nowrap; overflow: hidden;
  }
  .status .txt { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .status b { color: var(--primary-text-color); font-weight: 500; font-variant-numeric: tabular-nums; }
  .dot[hidden] { display: none; }
  .gas2 { display: none; margin-left: auto; flex: none; font-variant-numeric: tabular-nums; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--secondary-text-color); }
  .up { color: var(--epc-expensive); }
  .down { color: var(--epc-cheap); }

  /* Narrow (6 columns, or a phone): shorter words. */
  .short { display: none; }
  @container (max-width: 400px) {
    .np { font-size: 24px; }
    .head .gas { display: none; }
    .gas2:not([hidden]) { display: inline; }
    .head { gap: 10px; }
    .long { display: none; }
    .short { display: inline; }
    .stats { column-gap: 7px; }
  }
  @container (max-width: 300px) {
    .opt { display: none; }
    .gas { display: none; }
  }

  .error { padding: 16px; color: var(--error-color, #db4437); font-size: 13px; }
`;

class EnergyPriceCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._seen = Object.create(null);
    this._tick = null;
    this._sel = null; // selected slot start (ms)
    this._selTimer = null;
  }

  static getConfigElement() {
    return document.createElement("energy-price-card-editor");
  }

  static getStubConfig() {
    return {};
  }

  setConfig(config) {
    const c = config || {};
    for (const k of Object.keys(c)) {
      if (!EPC_KNOWN.includes(k)) throw new Error(`Unknown option '${k}'. Known: ${EPC_KNOWN.slice(1).join(", ")}`);
    }
    const cfg = { ...EPC_DEFAULTS };
    for (const k of EPC_ENTITY_KEYS) {
      if (!(k in c)) continue;
      if (c[k] === null) {
        if (k === "price") throw new Error("price cannot be switched off: it is the price sensor the chart is drawn from");
        cfg[k] = null;
      } else if (!epcId(c[k])) {
        throw new Error(`${k}: '${c[k]}' is not an entity id`);
      } else cfg[k] = c[k];
    }
    if (c.level != null) {
      const ids = Array.isArray(c.level) ? c.level : [c.level];
      if (!ids.length || ids.length > 2 || !ids.every(epcId)) throw new Error("level: one or two entity ids (price analysis today and tomorrow, or a price level sensor)");
      cfg.level = ids;
    }
    for (const k of ["cheap_below", "expensive_above"]) {
      if (c[k] == null) continue;
      if (epcNum(c[k]) == null) throw new Error(`${k} must be a number (a price), or left out for automatic`);
      cfg[k] = epcNum(c[k]);
    }
    if (cfg.cheap_below != null && cfg.expensive_above != null && cfg.cheap_below > cfg.expensive_above) {
      throw new Error("cheap_below must not be higher than expensive_above");
    }
    if (c.cheapest_hours != null) {
      const h = epcNum(c.cheapest_hours);
      if (h == null || h < 0.25 || h > 12 || Math.abs(h * 4 - Math.round(h * 4)) > 1e-9) {
        throw new Error("cheapest_hours must be 0.25 to 12, in steps of 0.25");
      }
      cfg.cheapest_hours = h;
    }
    for (const k of ["show_cheapest", "show_market"]) {
      if (c[k] == null) continue;
      if (typeof c[k] !== "boolean") throw new Error(`${k} must be true or false`);
      cfg[k] = c[k];
    }
    if (c.hours_back != null) {
      const hb = epcNum(c.hours_back);
      if (hb == null || hb < 0 || hb > 24) throw new Error("hours_back must be 0 to 24, or left out to start at midnight");
      cfg.hours_back = hb;
    }
    if (c.decimals != null) {
      const d = epcNum(c.decimals);
      if (d == null || !Number.isInteger(d) || d < 0 || d > 4) throw new Error("decimals must be 0 to 4");
      cfg.decimals = d;
    }
    const colors = c.colors == null ? {} : c.colors;
    if (typeof colors !== "object" || Array.isArray(colors)) throw new Error("colors must be a map, such as cheap: '#4caf50'");
    for (const k of Object.keys(colors)) {
      if (!(k in EPC_COLORS)) throw new Error(`Unknown colour '${k}'. Known: ${Object.keys(EPC_COLORS).join(", ")}`);
    }
    cfg.colors = { ...EPC_COLORS, ...colors };
    cfg.tap_action = c.tap_action || { action: "more-info" };
    cfg.hold_action = c.hold_action || { action: "none" };
    this._config = cfg;
    this._seen = Object.create(null);
    this._built = false;
    this._build();
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    let changed = !this._built;
    for (const id of [...EPC_ENTITY_KEYS.map((k) => this._config[k]), ...(this._config.level || [])]) {
      if (!id) continue;
      const s = hass.states[id];
      if (this._seen[id] !== s) {
        this._seen[id] = s;
        changed = true;
      }
    }
    if (changed || !this._rendered) this._render();
  }

  connectedCallback() {
    if (!this._tick) this._tick = setInterval(() => this._render(), EPC_TICK_MS);
    if (this._hass && this._config) this._render();
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    this._tick = null;
    clearTimeout(this._selTimer);
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, rows: 4, min_columns: 6, min_rows: 3 };
  }

  /* ---- DOM, built once per config ----------------------------------------------------- */

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = "";
    const style = document.createElement("style");
    style.textContent = EPC_STYLE;
    root.appendChild(style);
    const card = document.createElement("ha-card");
    const col = this._config.colors;
    for (const [k, v] of Object.entries(col)) card.style.setProperty(`--epc-${k}`, v);
    card.innerHTML = `
      <div class="head tap" tabindex="0" role="button">
        <div class="nowbox"><div class="np"></div><div class="nl"></div></div>
        <div class="stats"></div>
        <div class="gas" hidden><div>Gas</div><div class="v"></div></div>
      </div>
      <div class="chart">
        <div class="plot">
          <div class="panes"></div>
          <svg preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <pattern id="epc-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--epc-tomorrow)" fill-opacity=".07"></rect>
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--epc-tomorrow)" stroke-opacity=".35" stroke-width="1.5"></line>
              </pattern>
            </defs>
            <g class="g"></g>
          </svg>
          <div class="labels"></div>
          <span class="waitlbl" hidden></span>
          <span class="blocklbl" hidden></span>
          <div class="nowline" hidden><span class="nowtag"></span></div>
        </div>
        <div class="axis"></div>
      </div>
      <div class="status tap" tabindex="0" role="button"><span class="dot"></span><span class="txt"></span><span class="gas2"></span></div>`;
    root.appendChild(card);
    const q = (s) => card.querySelector(s);
    this._el = {
      card, head: q(".head"), np: q(".np"), nl: q(".nl"), stats: q(".stats"), gas: q(".gas"), gasV: q(".gas .v"),
      chart: q(".chart"), plot: q(".plot"), svg: q("svg"), g: q(".g"), labels: q(".labels"),
      wait: q(".waitlbl"), panes: q(".panes"), blockLbl: q(".blocklbl"), now: q(".nowline"), axis: q(".axis"),
      nowtag: q(".nowtag"), status: q(".status"), gas2: q(".gas2"), dot: q(".status .dot"), txt: q(".status .txt"),
    };
    this._bindTap(this._el.head);
    this._bindTap(this._el.status);
    this._bindChart(this._el.chart);
    this._built = true;
  }

  _bindTap(el) {
    let timer = null, held = false, x0 = 0, y0 = 0;
    const cancel = () => {
      clearTimeout(timer);
      timer = null;
      el.classList.remove("pressed");
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      held = false;
      x0 = e.clientX;
      y0 = e.clientY;
      el.classList.add("pressed");
      timer = setTimeout(() => {
        held = true;
        cancel();
        this._run(this._config.hold_action, "hold");
      }, EPC_HOLD_MS);
    });
    el.addEventListener("pointermove", (e) => {
      if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > EPC_MOVE_PX) cancel();
    });
    el.addEventListener("pointerup", () => {
      const tap = timer && !held;
      cancel();
      if (!tap) return;
      if (el === this._el.status && this._sel != null) return this._select(null);
      this._run(this._config.tap_action, "tap");
    });
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("pointerleave", cancel);
    el.addEventListener("contextmenu", (e) => {
      if (this._config.hold_action.action !== "none") e.preventDefault();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      this._run(this._config.tap_action, "tap");
    });
  }

  /* Tap or slide over the chart: the bar under the finger shows its time and price. */
  _bindChart(el) {
    let down = false, first = null;
    const pick = (e) => {
      const r = this._el.plot.getBoundingClientRect();
      if (!r.width || !this._view) return null;
      const t = this._view.unit ? this._view.unit((e.clientX - r.left) / r.width) : null;
      if (t == null) return null;
      const x = this._view.slots.find((s) => t >= s.s && t < s.e);
      return x ? x.s : null;
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      down = true;
      first = this._sel;
      this._select(pick(e));
    });
    el.addEventListener("pointermove", (e) => {
      if (!down) return;
      const s = pick(e);
      if (s != null && s !== this._sel) {
        first = undefined;
        this._select(s);
      }
    });
    const end = (e) => {
      if (!down) return;
      down = false;
      const s = pick(e);
      if (s == null) return this._select(null);
      if (first === s) this._select(null); // a second tap on the same bar closes it
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", () => { down = false; });
  }

  _select(start) {
    clearTimeout(this._selTimer);
    this._sel = start;
    if (start != null) this._selTimer = setTimeout(() => this._select(null), EPC_DETAIL_MS);
    if (this._hass) this._render();
  }

  /* Hands an action to Home Assistant's own handler, on the price sensor. */
  _run(conf, kind) {
    if (!conf || conf.action === "none") return;
    window.dispatchEvent(new CustomEvent("haptic", { detail: kind === "hold" ? "medium" : "light" }));
    const config = { entity: this._config.price };
    config[kind === "hold" ? "hold_action" : "tap_action"] = conf;
    this.dispatchEvent(new CustomEvent("hass-action", {
      bubbles: true, composed: true, detail: { config, action: kind },
    }));
  }

  /* ---- formatting in HA's language, number format and time zone ----------------------- */

  _tz() {
    const h = this._hass || {};
    if (h.locale && h.locale.time_zone === "local") return undefined;
    return (h.config && h.config.time_zone) || undefined;
  }

  _numLocale() {
    const h = this._hass || {};
    const lang = (h.locale && h.locale.language) || h.language || "en";
    switch (h.locale && h.locale.number_format) {
      case "comma_decimal": return "en-US";
      case "decimal_comma": return "de";
      case "space_comma": return "fr";
      case "system": return undefined;
      default: return lang;
    }
  }

  _num(v, d = this._config.decimals) {
    const opts = { minimumFractionDigits: d, maximumFractionDigits: d };
    let out;
    try {
      out = new Intl.NumberFormat(this._numLocale(), opts).format(v);
    } catch (_) {
      out = v.toFixed(d);
    }
    return out.replace(/^-/, "−");
  }

  /* "€0.231": the currency from the sensor's unit (€/kWh), in front when it is a symbol. */
  _money(v, unit, d) {
    const cur = String(unit || "€/kWh").split("/")[0].trim();
    const n = this._num(v, d);
    if (!cur) return n;
    if (/^[€$£¥]$/.test(cur)) return n.startsWith("−") ? `−${cur}${n.slice(1)}` : `${cur}${n}`;
    return `${n} ${cur}`;
  }

  _time(ms) {
    const h12 = this._hass && this._hass.locale && this._hass.locale.time_format === "12";
    return epcFmt(this._tz(), { hour: "2-digit", minute: "2-digit", hourCycle: h12 ? "h12" : "h23" }).format(new Date(ms));
  }

  _weekday(ms) {
    return epcFmt(this._tz(), { weekday: "short" }).format(new Date(ms));
  }

  /*
   * Only for the default price entity: when it is not there (another version of the
   * integration, a Dutch installation), use the sensor that carries an all-in price list.
   */
  _findPrice() {
    if (this._found !== undefined && (this._found === null || this._hass.states[this._found])) {
      return this._found ? this._hass.states[this._found] : null;
    }
    const ids = Object.keys(this._hass.states).filter((id) => id.startsWith("sensor.")
      && Array.isArray((this._hass.states[id].attributes || {}).prices) && /all_in/.test(id) && !/gas/.test(id)).sort();
    const pick = ids.find((id) => /current|huidige/.test(id)) || ids[0] || null;
    this._found = pick;
    return pick ? this._hass.states[pick] : null;
  }

  /* ---- levels --------------------------------------------------------------------------- */

  /* Cheap and expensive prices: from the config, else a price level sensor's thresholds, else ±10 % around the day's median. */
  _thresholds(dayStats) {
    const c = this._config;
    let cheap = c.cheap_below;
    let exp = c.expensive_above;
    for (const id of c.level || []) {
      const a = (this._hass.states[id] && this._hass.states[id].attributes) || {};
      const t = a.thresholds || {};
      cheap = cheap ?? epcNum(a.cheap_threshold) ?? epcNum(t.cheap);
      exp = exp ?? epcNum(a.expensive_threshold) ?? epcNum(t.expensive);
    }
    if (dayStats) {
      const band = Math.abs(dayStats.med) * 0.1;
      if (cheap == null) cheap = dayStats.med - band;
      if (exp == null) exp = dayStats.med + band;
    }
    return { cheap, exp };
  }

  /* Order: negative; the slot's own level from an analysis sensor; cheap_below / expensive_above; level thresholds; ±10 % around the day's median. */
  _level(p, th, s) {
    if (p < 0) return "negative";
    const own = s != null && this._levels && this._levels.get(s);
    if (own && this._config.cheap_below == null && this._config.expensive_above == null) return own;
    if (th.cheap != null && p <= th.cheap) return "cheap";
    if (th.exp != null && p > th.exp) return "expensive";
    return "normal";
  }

  /* ---- render ----------------------------------------------------------------------------- */

  _render() {
    if (!this._config || !this._hass || !this._built) return;
    this._rendered = true;
    const c = this._config;
    const e = this._el;
    const tz = this._tz();
    const now = Date.now();
    const t0 = epcMidnight(now, tz);
    const t1d = epcMidnight(t0 + 36 * EPC_H, tz); // start of tomorrow
    const t2d = epcMidnight(t0 + 60 * EPC_H, tz); // end of tomorrow
    const priceState = this._hass.states[c.price] || (c.price === EPC_DEFAULTS.price ? this._findPrice() : null);
    const unit = priceState && priceState.attributes && priceState.attributes.unit_of_measurement;
    const all = epcSlotsOf(priceState).filter((x) => x.e > t0 && x.s < t2d);
    const today = all.filter((x) => x.s < t1d);
    const tomorrow = all.filter((x) => x.s >= t1d);
    const marketOn = c.show_market && c.market;
    const market = marketOn ? epcSlotsOf(this._hass.states[c.market]).filter((x) => x.e > t0 && x.s < t2d) : [];
    const statsT = epcStats(today);
    const statsM = epcStats(tomorrow);
    const thT = this._thresholds(statsT);
    const thM = this._thresholds(statsM);
    const thOf = (x) => (x.s >= t1d ? thM : thT);
    this._levels = epcLevelsOf((c.level || []).map((id) => this._hass.states[id]));
    const cur = all.find((x) => now >= x.s && now < x.e) || null;
    const idx = cur ? all.indexOf(cur) : -1;
    const next = idx >= 0 && all[idx + 1] && all[idx + 1].s === cur.e ? all[idx + 1] : null;
    const block = epcCheapest(all, now, c.cheapest_hours);
    if (this._sel != null && !all.some((x) => x.s === this._sel)) this._sel = null;
    const sel = this._sel != null ? all.find((x) => x.s === this._sel) : null;
    // the chart starts at midnight, or `hours_back` before now (narrow phones: more room for what is ahead)
    const c0 = c.hours_back == null ? t0 : Math.max(t0, Math.floor((now - c.hours_back * EPC_H) / (15 * 60000)) * 15 * 60000);
    const shown = all.filter((x) => x.e > c0);
    this._view = { t0: c0, t1: t2d, slots: shown };

    this._renderHead(statsT, statsM, unit, now, t1d, cur, next, thOf);
    this._renderChart({ all: shown, market: market.filter((x) => x.e > c0), t0: c0, t1d, t2d, now, cur, block, sel, thOf, unit, tomorrowMissing: !tomorrow.length });
    this._renderStatus({ cur, next, block, sel, thOf, unit, now, t1d, market, priceState });
  }

  _renderHead(statsT, statsM, unit, now, t1d, cur, next, thOf) {
    const e = this._el;
    const c = this._config;
    // the price now, big, in its level colour
    if (cur) {
      e.np.textContent = this._money(cur.p, unit);
      e.np.style.color = `var(--epc-${this._level(cur.p, thOf(cur), cur.s)})`;
      const arrow = next ? (next.p > cur.p ? '<span class="up">↑</span>' : next.p < cur.p ? '<span class="down">↓</span>' : "→") : "";
      let nl = `<span class="long">now · </span>until ${this._time(cur.e)}`;
      if (next) nl += `<span class="long"> · then ${this._money(next.p, unit)}</span> ${arrow}`;
      if (this._nlKey !== nl) {
        e.nl.innerHTML = nl;
        this._nlKey = nl;
      }
    } else {
      e.np.textContent = "–";
      e.np.style.color = "";
      e.nl.textContent = "no price now";
      this._nlKey = null;
    }
    const cell = (v, glyph, title) => {
      const neg = v < 0 ? " neg" : "";
      return `<span class="v${neg}" title="${title}">${glyph} ${this._num(v)}</span>`;
    };
    const row = (label, short, s, waitText) => {
      const lbl = `<span class="lbl"><span class="long">${label}</span><span class="short">${short}</span></span>`;
      if (!s) return `${lbl}<span class="wait">${waitText}</span>`;
      return lbl + cell(s.lo, "▾", "lowest") + cell(s.avg, "⌀", "average") + cell(s.hi, "▴", "highest");
    };
    const waitTomorrow = this._waitText(now);
    const html = row("Today", "Today", statsT, "no prices") + row("Tomorrow", this._weekday(t1d), statsM, waitTomorrow);
    if (e.stats.innerHTML !== html) e.stats.innerHTML = html;
    e.head.title = "Lowest, average and highest price";

    const gs = c.gas && this._hass.states[c.gas];
    const gv = epcState(gs);
    e.gas.hidden = gv == null;
    e.gas2.hidden = gv == null || this._sel != null; // a tapped bar needs the whole line
    if (gv != null) {
      const gu = (gs.attributes && gs.attributes.unit_of_measurement) || "€/m³";
      e.gasV.textContent = this._money(gv, gu);
      e.gas2.textContent = `Gas ${this._money(gv, gu)}`;
      e.gas.title = `Gas ${this._money(gv, gu)} per ${String(gu).split("/")[1] || "m³"}`;
    }
  }

  _waitText(now) {
    return epcParts(now, this._tz()).h < EPC_PUBLISH_HOUR ? `around ${String(EPC_PUBLISH_HOUR).padStart(2, "0")}:00` : "not in yet";
  }

  _renderChart(d) {
    const e = this._el;
    const c = this._config;
    const { all, market, t0, t1d, t2d, now, cur, block, sel, thOf } = d;
    const H = 100;
    // Two panels, today and tomorrow, with a real gap between them (no line: a line means "now").
    // viewBox x = minutes since the chart start, plus the gap for tomorrow.
    const split = t1d > t0 && t1d < t2d;
    const G = split ? ((t2d - t0) / 60000) * 0.03 : 0;
    const W = (t2d - t0) / 60000 + G;
    const X = (ms) => (Math.min(Math.max(ms, t0), t2d) - t0) / 60000 + (split && ms >= t1d ? G : 0);
    const pctN = (ms) => (X(ms) / W) * 100;
    const pct = (ms) => `${pctN(ms)}%`;
    this._view = { ...this._view, unit: (u) => {
      const m = u * W;
      if (!split || m < X(t1d) - G) return t0 + m * 60000;
      if (m < X(t1d)) return null; // in the gap
      return t1d + (m - X(t1d)) * 60000;
    } };
    const panes = split ? [[t0, t1d], [t1d, t2d]] : [[t0, t2d]];
    // a span [a, b) drawn per panel, so nothing crosses the gap
    const spans = (a, b, fn) => {
      for (const [p0, p1] of panes) {
        const s0 = Math.max(a, p0), s1 = Math.min(b, p1);
        if (s1 > s0) fn(X(s0), X(s1 - 1) + 1 / 60000);
      }
    };
    let lo = 0, hi = 0;
    for (const x of all) { lo = Math.min(lo, x.p); hi = Math.max(hi, x.p); }
    for (const x of market) { lo = Math.min(lo, x.p); hi = Math.max(hi, x.p); }
    if (hi <= 0 && lo >= 0) hi = 0.1;
    const span = hi - lo;
    hi += span * 0.1; // room for the block label and the now marker's head
    if (lo < 0) lo -= span * 0.04;
    const Y = (v) => H * (1 - (v - lo) / (hi - lo));
    const y0 = Y(0);
    const minH = 0.8; // a price of about zero still shows as a sliver

    const parts = [];
    const top = Math.max(...all.map((x) => x.p), ...market.map((x) => x.p), 0);
    // the grid line at the highest price, per panel
    // (left out when the dashed price-now line would lie on top of it)
    if (top > 0 && !(cur && Math.abs(Y(top) - Y(cur.p)) < 3)) spans(t0, t2d, (a, b) => parts.push(`<line class="grid" x1="${a}" x2="${b}" y1="${Y(top)}" y2="${Y(top)}"/>`));
    // tomorrow not published yet: a hatched, greyed area
    if (d.tomorrowMissing && split) parts.push(`<rect class="wait-area" x="${X(t1d)}" y="0" width="${W - X(t1d)}" height="${H}"/>`);
    // the cheapest block still to come (split at midnight)
    if (c.show_cheapest && block) {
      spans(block.s, block.e, (a, b) => {
        parts.push(`<rect class="block" x="${a}" y="0" width="${b - a}" height="${H}"/>`);
        parts.push(`<line class="block-edge" x1="${a}" x2="${b}" y1="0.5" y2="0.5"/>`);
      });
    }
    // the selected bar
    if (sel) parts.push(`<rect class="sel" x="${X(sel.s)}" y="0" width="${X(sel.e - 1) + 1 / 60000 - X(sel.s)}" height="${H}"/>`);
    // the bars
    for (const x of all) {
      const xs = X(x.s);
      const w = X(x.e - 1) + 1 / 60000 - xs;
      const gap = Math.min(w * 0.2, 6);
      const lvl = this._level(x.p, thOf(x), x.s);
      let y = Math.min(Y(x.p), y0);
      let h = Math.abs(Y(x.p) - y0);
      if (h < minH) { h = minH; y = x.p < 0 ? y0 : y0 - minH; }
      const cls = x === cur ? "bar cur" : x.e <= now ? "bar past" : "bar";
      parts.push(`<rect class="${cls}" fill="var(--epc-${lvl})" x="${xs + gap / 2}" y="${y}" width="${Math.max(w - gap, 0.5)}" height="${h}"/>`);
    }
    // the price now as a dashed line over what is still to come: above it is dearer, below cheaper
    if (cur) spans(now, t2d, (a, b) => parts.push(`<line class="nowlevel" x1="${a}" x2="${b}" y1="${Y(cur.p)}" y2="${Y(cur.p)}"/>`));
    // the zero line per panel, dashed in the negative colour when prices go below it
    spans(t0, t2d, (a, b) => parts.push(`<line class="zero${lo < 0 ? " neg" : ""}" x1="${a}" x2="${b}" y1="${y0}" y2="${y0}"/>`));
    // the market price as a stepped line, broken at midnight
    if (market.length) {
      const path = { past: "", rest: "" };
      let prev = null;
      for (const x of market) {
        const grp = x.e <= now ? "past" : "rest";
        const yy = Y(x.p);
        const joined = prev && prev.e === x.s && prev.grp === grp && !(split && x.s === t1d);
        path[grp] += `${joined ? "L" : "M"}${X(x.s)} ${yy}L${X(x.e - 1) + 1 / 60000} ${yy}`;
        prev = { e: x.e, grp };
      }
      if (path.past) parts.push(`<path class="market past" d="${path.past}"/>`);
      if (path.rest) parts.push(`<path class="market" d="${path.rest}"/>`);
    }
    const svgKey = parts.join("");
    e.svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    if (this._svgKey !== svgKey) {
      e.g.innerHTML = svgKey;
      this._svgKey = svgKey;
    }

    // the panels: one tinted background per day; the past part of today a little darker
    const bg = [];
    for (const [p0, p1] of panes) {
      bg.push(`<div class="pane" style="left:${pct(p0)};width:${pctN(p1 - 1) + (1 / 60000 / W) * 100 - pctN(p0)}%"></div>`);
    }
    if (now > t0) bg.push(`<div class="pane past" style="left:0;width:${pctN(Math.min(now, split ? t1d - 1 : t2d))}%"></div>`);
    const bgKey = bg.join("");
    if (this._bgKey !== bgKey) {
      e.panes.innerHTML = bgKey;
      this._bgKey = bgKey;
    }

    // y labels: the top price and zero (and the lowest when it is negative)
    const lab = [];
    const topPct = (Y(top) / H) * 100;
    if (top > 0) lab.push(`<span class="ylab" style="top:${topPct}%">${this._num(top, 2)}</span>`);
    if (topPct < (y0 / H) * 100 - 12) lab.push(`<span class="ylab" style="top:${(y0 / H) * 100}%">0</span>`);
    if (lo < 0) {
      const minP = Math.min(...all.map((x) => x.p), ...market.map((x) => x.p));
      if (minP < 0) lab.push(`<span class="ylab neg" style="top:${(Y(minP) / H) * 100}%">${this._num(minP, 2)}</span>`);
    }
    // the now marker near the left edge (hours_back): the labels move to the right edge
    e.labels.classList.toggle("right", pctN(now) < 12);
    const labKey = lab.join("");
    if (this._labKey !== labKey) {
      e.labels.innerHTML = labKey;
      this._labKey = labKey;
    }

    // tomorrow's label while it is missing
    e.wait.hidden = !(d.tomorrowMissing && split);
    if (d.tomorrowMissing && split) {
      e.wait.style.left = `${(pctN(t1d) + 100) / 2}%`;
      e.wait.textContent = `Tomorrow's prices ${this._waitText(now)}`;
    }

    // the cheapest block's label
    const showBlock = c.show_cheapest && block;
    e.blockLbl.hidden = !showBlock;
    if (showBlock) {
      // right of the block's start, and never under the now tag
      const at = Math.min(Math.max(pctN(block.s), 0), 72);
      const nowAt = pctN(now);
      // close to the now tag: one line lower, so it stays on its band
      e.blockLbl.style.left = `calc(${at}% + 6px)`;
      e.blockLbl.classList.toggle("low", nowAt <= at + 25 && nowAt >= at - 25);
      e.blockLbl.textContent = `${this._hours(c.cheapest_hours)} \u2300 ${this._money(block.avg, d.unit)}`;
    }

    // the now marker
    e.now.hidden = !(now >= t0 && now < t2d);
    e.now.style.left = pct(now);
    if (cur) {
      const lvl = this._level(cur.p, thOf(cur), cur.s);
      e.now.style.setProperty("--epc-tag", `var(--epc-${lvl})`);
      e.nowtag.textContent = `now ${this._money(cur.p, d.unit)}`;
    } else {
      e.nowtag.textContent = "now";
      e.now.style.removeProperty("--epc-tag");
    }
    e.now.classList.toggle("flip", pctN(now) > 82);

    // the time axis: each panel starts with its day name, then 06, 12, 18
    const ax = [];
    const dayStart = epcMidnight(t0, this._tz());
    for (const [ds, de] of split ? [[dayStart, t1d], [t1d, t2d]] : [[dayStart, t2d]]) {
      const p0 = Math.max(ds, t0);
      const name = ds >= t1d ? this._weekday(ds) : "Today";
      ax.push(`<span class="day" style="left:${pct(p0)}">${name}</span>`);
      for (const hh of [6, 12, 18]) {
        let t = ds + hh * EPC_H;
        t -= (epcParts(t, this._tz()).h - hh) * EPC_H; // a DST day: the clock hour, not the elapsed hours
        if (t >= de || t < p0 + 2.5 * EPC_H) continue; // keep clear of the day name
        ax.push(`<span style="left:${pct(t)}">${String(hh).padStart(2, "0")}</span>`);
      }
    }
    const axKey = ax.join("");
    if (this._axKey !== axKey) {
      e.axis.innerHTML = axKey;
      this._axKey = axKey;
    }
  }

  _hours(h) {
    if (h < 1) return `${Math.round(h * 60)} min`;
    return `${this._num(h, Number.isInteger(h) ? 0 : 2).replace(/[.,]?0+$/, "")} h`;
  }

  _renderStatus(d) {
    const e = this._el;
    const { cur, next, block, sel, thOf, unit, now, t1d, market } = d;
    const span = (txt, cls) => `<span class="${cls}">${txt}</span>`;
    let html;
    let dot = "var(--secondary-text-color)";
    if (sel) {
      const lvl = this._level(sel.p, thOf(sel), sel.s);
      dot = `var(--epc-${lvl})`;
      const day = sel.s >= t1d ? this._weekday(sel.s) : "Today";
      const m = market.find((x) => sel.s >= x.s && sel.s < x.e);
      const words = { cheap: "cheap", normal: "normal", expensive: "expensive", negative: "negative" };
      html = `${day} ${this._time(sel.s)}–${this._time(sel.e)} <b>${this._money(sel.p, unit)}</b> ${span(words[lvl], "opt")}`
        + (m ? ` · ${span("market ", "long")}${span("mkt ", "short")}${this._money(m.p, unit)}` : "");
      e.status.title = "Tap to close";
    } else if (!cur) {
      html = d.priceState ? "No price for now" : `${this._config.price} not found`;
      e.status.title = "";
    } else {
      dot = "";
      html = "";
      if (block) {
        const when = block.s <= now ? `${span("now", "")} – ${this._time(block.e)}`
          : `${this._time(block.s)}${span(`–${this._time(block.e)}`, "long")}${block.s >= t1d ? ` ${this._weekday(block.s)}` : ""}`;
        html += `${span("Cheapest ", "")}${span(this._hours(this._config.cheapest_hours), "")} ${when}`
          + ` ${span(`⌀ ${this._money(block.avg, unit)}`, "opt")}`;
      }
      if (!html) html = "&nbsp;";
      e.status.title = `The cheapest ${this._hours(this._config.cheapest_hours)} still to come`;
    }
    if (this._stKey !== html) {
      e.txt.innerHTML = html;
      this._stKey = html;
    }
    e.dot.style.background = dot;
    e.dot.hidden = !dot;
  }
}

/* ---- visual editor ------------------------------------------------------------------------- */

const EPC_EDITOR_SCHEMA = [
  { name: "price", required: true, selector: { entity: { domain: "sensor" } } },
  {
    type: "grid", name: "", schema: [
      { name: "gas", selector: { entity: { domain: "sensor" } } },
      { name: "market", selector: { entity: { domain: "sensor" } } },
    ],
  },
  {
    type: "grid", name: "", schema: [
      { name: "cheapest_hours", selector: { number: { min: 0.25, max: 12, step: 0.25, mode: "box", unit_of_measurement: "h" } } },
      { name: "decimals", selector: { number: { min: 0, max: 4, step: 1, mode: "box" } } },
      { name: "show_cheapest", selector: { boolean: {} } },
      { name: "show_market", selector: { boolean: {} } },
    ],
  },
  {
    type: "expandable", name: "", title: "Cheap and expensive", schema: [
      { name: "level", selector: { entity: { domain: "sensor", multiple: true } } },
      {
        type: "grid", name: "", schema: [
          { name: "cheap_below", selector: { number: { step: 0.001, mode: "box" } } },
          { name: "expensive_above", selector: { number: { step: 0.001, mode: "box" } } },
        ],
      },
    ],
  },
  {
    type: "expandable", name: "colors", title: "Colours", schema: [
      { type: "grid", name: "", schema: Object.keys(EPC_COLORS).map((k) => ({ name: k, selector: { text: {} } })) },
    ],
  },
  {
    type: "expandable", name: "", title: "Actions (header and status line)", schema: [
      { name: "tap_action", selector: { ui_action: {} } },
      { name: "hold_action", selector: { ui_action: {} } },
    ],
  },
];

const EPC_EDITOR_LABELS = {
  price: "Electricity price (all-in, with a prices list)",
  gas: "Gas price",
  market: "Market price (for the line)",
  level: "Price analysis sensors, today and tomorrow (optional)",
  cheapest_hours: "Cheapest block",
  decimals: "Decimals",
  show_cheapest: "Highlight the cheapest block",
  show_market: "Show the market price line",
  cheap_below: "Cheap at or below (empty: automatic)",
  expensive_above: "Expensive above (empty: automatic)",
  tap_action: "Tap",
  hold_action: "Hold",
};

class EnergyPriceCardEditor extends HTMLElement {
  /* config -> form data: every field shows the value in use, defaults included. */
  static toData(config) {
    const c = config || {};
    const data = {};
    for (const k of EPC_ENTITY_KEYS) data[k] = k in c ? (c[k] || "") : EPC_DEFAULTS[k];
    if (!data.price) data.price = EPC_DEFAULTS.price;
    data.level = Array.isArray(c.level) ? c.level : c.level ? [c.level] : [];
    const n = (k) => {
      const v = epcNum(c[k]);
      return v == null ? EPC_DEFAULTS[k] : v;
    };
    data.cheapest_hours = n("cheapest_hours");
    data.decimals = n("decimals");
    if (epcNum(c.cheap_below) != null) data.cheap_below = epcNum(c.cheap_below);
    if (epcNum(c.expensive_above) != null) data.expensive_above = epcNum(c.expensive_above);
    data.show_cheapest = typeof c.show_cheapest === "boolean" ? c.show_cheapest : EPC_DEFAULTS.show_cheapest;
    data.show_market = typeof c.show_market === "boolean" ? c.show_market : EPC_DEFAULTS.show_market;
    data.colors = { ...EPC_COLORS, ...(c.colors && typeof c.colors === "object" ? c.colors : {}) };
    data.tap_action = c.tap_action || { action: "more-info" };
    data.hold_action = c.hold_action || { action: "none" };
    return data;
  }

  /* form data -> config: only what differs from the defaults; unknown keys are kept. */
  static toConfig(data, previous) {
    const d = data || {};
    const config = { type: "custom:energy-price-card" };
    const handled = ["type", ...EPC_ENTITY_KEYS, "level", "cheap_below", "expensive_above", "cheapest_hours", "show_cheapest",
      "show_market", "decimals", "colors", "tap_action", "hold_action"];
    for (const [k, v] of Object.entries(previous || {})) {
      if (!handled.includes(k)) config[k] = v;
    }
    for (const k of EPC_ENTITY_KEYS) {
      const v = d[k];
      if (epcId(v)) {
        if (v !== EPC_DEFAULTS[k]) config[k] = v;
      } else if (k !== "price") {
        config[k] = null; // cleared: switched off (the price falls back to its default)
      }
    }
    const h = epcNum(d.cheapest_hours);
    if (h != null && h >= 0.25 && h <= 12 && Math.abs(h * 4 - Math.round(h * 4)) < 1e-9 && h !== EPC_DEFAULTS.cheapest_hours) config.cheapest_hours = h;
    const dec = epcNum(d.decimals);
    if (dec != null && Number.isInteger(dec) && dec >= 0 && dec <= 4 && dec !== EPC_DEFAULTS.decimals) config.decimals = dec;
    const lv = (Array.isArray(d.level) ? d.level : d.level ? [d.level] : []).filter(epcId).slice(0, 2);
    if (lv.length) config.level = lv.length === 1 ? lv[0] : lv;
    const cb = epcNum(d.cheap_below);
    const ea = epcNum(d.expensive_above);
    if (cb != null) config.cheap_below = cb;
    if (ea != null && (cb == null || ea >= cb)) config.expensive_above = ea;
    if (d.show_cheapest === true) config.show_cheapest = true;
    if (d.show_market === true) config.show_market = true;
    const colors = {};
    for (const k of Object.keys(EPC_COLORS)) {
      const v = d.colors && typeof d.colors[k] === "string" ? d.colors[k].trim() : "";
      if (v && v !== EPC_COLORS[k]) colors[k] = v;
    }
    if (Object.keys(colors).length) config.colors = colors;
    const isDefault = (a, action) => !a || !Object.keys(a).length || (Object.keys(a).length === 1 && a.action === action);
    if (!isDefault(d.tap_action, "more-info")) config.tap_action = d.tap_action;
    if (!isDefault(d.hold_action, "none")) config.hold_action = d.hold_action;
    return config;
  }

  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  connectedCallback() {
    this._loadForm().then(() => this._render());
  }

  /* ha-form is lazy loaded by HA; load it through a built-in card's editor. */
  async _loadForm() {
    if (customElements.get("ha-form")) return;
    try {
      const helpers = await window.loadCardHelpers();
      const card = await helpers.createCardElement({ type: "entities", entities: [] });
      if (card.constructor.getConfigElement) await card.constructor.getConfigElement();
    } catch (_) {
      /* rendered as soon as HA has loaded it */
    }
    await customElements.whenDefined("ha-form");
  }

  _render() {
    if (!this._config || !customElements.get("ha-form")) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.schema = EPC_EDITOR_SCHEMA;
      this._form.computeLabel = (s) => EPC_EDITOR_LABELS[s.name] || s.name.replace(/_/g, " ");
      this._form.addEventListener("value-changed", (e) => {
        e.stopPropagation();
        const config = EnergyPriceCardEditor.toConfig(e.detail.value, this._config);
        this._config = config;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.data = EnergyPriceCardEditor.toData(this._config);
  }
}

if (!customElements.get("energy-price-card")) {
  customElements.define("energy-price-card", EnergyPriceCard);
}
if (!customElements.get("energy-price-card-editor")) {
  customElements.define("energy-price-card-editor", EnergyPriceCardEditor);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "energy-price-card")) {
  window.customCards.push({
    type: "energy-price-card",
    name: "Energy Price Card",
    description: "Dynamic electricity prices for today and tomorrow as one bar chart: cheap, normal and expensive, negative prices, the cheapest block. Hourly or quarter-hour.",
    preview: true,
    documentationURL: "https://github.com/BarBaar44/Energy-Price-card",
  });
}

console.info(`%c ENERGY-PRICE-CARD %c ${VERSION} `, "background:#43a047;color:#fff", "");
}
