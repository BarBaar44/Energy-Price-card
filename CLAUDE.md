# Energy Price Card: notes for working on this repo

Marketplace (formerly HACS) dashboard card (Lovelace) for dynamic electricity prices. Owner: BarBaar44 (Bb). Sister repos with the same conventions: [appliance-card](https://github.com/BarBaar44/appliance-card) (the reference), [climate-card](https://github.com/BarBaar44/climate-card) (the other chart card), [gardenview-house](https://github.com/BarBaar44/gardenview-house).

## Files

| File | Purpose |
|---|---|
| `energy-price-card.js` | The whole card: plain custom element, no build step, no dependencies. `EPC_DEFAULTS` holds the defaults (the integration's generic entity ids), `EPC_COLORS` the colours. |
| `tests/energy-price-card.test.js` | jsdom tests on a fixed clock in Europe/Amsterdam: hourly, quarter-hour and mixed days, DST, data formats, levels, cheapest block, status texts, editor round trips, config errors. `npm test`. |
| `hacs.json` | Marketplace manifest. |
| `README.md` | User docs and the Marketplace info page. Keep the option, colour and level tables in sync with the code. |
| `CHANGELOG.md` | One `## vX.Y.Z` section per release; the Release workflow uses it as the notes. |
| `shot.png` | README image, linked by absolute raw URL. |
| `energy-price-card.yaml` | Minimal and full example configs. |

## Rules to keep

* **Public repo: nothing personal.** No real entity ids from the owner's install, no household data, in code, tests, docs or screenshots. Defaults are the integration's generic English entity ids. His own config stays in his private HA config.
* **No charting library, ever.** The chart is plain SVG built by the card. (A licence problem with a charting card is why this card exists.)
* **Never assume hourly prices.** Bars are placed by `from`/`till` time (`X(ms)`), the cheapest block is weighted by duration (`epcCheapest`), stats are time-weighted (`epcStats`). From 2027-01-01 contracts can switch to quarter-hour prices: 96 slots a day, and a mixed day at the switch. Test any change with hourly, quarter-hour and mixed data.
* Day boundaries come from `epcMidnight` in HA's time zone (`hass.config.time_zone`, or the browser's when the profile says local), which handles 23 and 25 hour days. Never use `new Date().setHours(0)`.
* Level order: negative; per-slot levels from `level` analysis sensors (unless `cheap_below`/`expensive_above` are set); config thresholds; `level` sensor thresholds; automatic ±10 % around the day's **median**, per day. The median, not the mean, is deliberate: a sunny dip pulls the mean down and paints the rest of the day red (shown in the v0.1.0 mockups). Keep the README warning in sync.
* Owner's install: HiDiHo01/home-assistant-frank_energie (not archofthings). It has no price level or analysis sensors, so the owner uses `cheap_below`/`expensive_above`. It may carry `tomorrow_prices` (from/price, no till) next to `prices`; both are merged.
* The default price entity, when missing, is replaced by a sensor with `all_in` in its id and a `prices` list (`_findPrice`). A configured price entity is never replaced.
* Layout since v0.2.0: today and tomorrow are two panels with a real gap in the timeline (`X(ms)` adds the gap `G` from midnight on; `_view.unit` maps a tap back to a time, `null` in the gap). Never draw a vertical line at midnight: in this card a vertical line means "now" (tried and rejected). Spans that cross midnight (cheapest block, market line, grid, zero line, price-now line) are drawn per panel.
* The price now is the big number top left, tied to the chart by the `now €…` tag, the outlined current bar and the dashed `nowlevel` line. The status line does not repeat it.
* Read only. Tap a bar: details in the status line (8 s). Header and status line: `tap_action`/`hold_action` through `hass-action`. Never `hass.callService`.
* Re-render only when one of the card's own entities changes, plus a 30 s tick for the now marker and passing slots. SVG and labels are rewritten only when their markup changes.
* Layout: default 12 × 4 (248 px), works at 12 × 3 (184 px). Measure in a real browser (Playwright, Chromium at `/opt/pw-browsers`) at 360 and 520 px after layout changes. A stub `ha-card` must not set `display` inline.
* Visual editor (`EnergyPriceCardEditor`, on `ha-form`): fields show the defaults; only non-defaults are written; a cleared optional entity is written as `null`; a cleared price falls back to the default; unknown keys are kept.
* The whole file sits in one block scope; `const VERSION` stays on its own line for the Release workflow.

## Releasing

1. Changes go through a pull request; Bb merges.
2. Bump `VERSION` and add the CHANGELOG section in the PR meant to become a release.
3. The owner pushes the `vX.Y.Z` tag. **Never tag or release without the owner's explicit go.** Sessions cannot push tags or create releases anyway.
