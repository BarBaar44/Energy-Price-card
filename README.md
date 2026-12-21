# Energy Price Card

A Home Assistant dashboard card for dynamic electricity prices: today and tomorrow as one bar chart, coloured cheap, normal and expensive, with negative prices in their own colour below the zero line. Made for the Frank Energie integration, and it works with any sensor that carries a list of price slots.

![Energy Price Card](https://raw.githubusercontent.com/BarBaar44/Energy-Price-card/main/shot.png)

One JavaScript file, no build step, no dependencies. The card draws its own chart in plain SVG: no charting library.

**Ready for quarter-hour prices.** Every bar is placed by its own start and end time, never by its position in the list. Hourly prices (24 bars a day), quarter-hour prices (96 bars a day), and a day of each (the day your contract switches) all draw correctly, and so do the 23 and 25 hour days at the clock change.

## What it shows

| Part | Shows |
|---|---|
| Price now | Big, top left, in its level colour (cheap, normal, expensive, negative), with how long it holds and the next slot's price with ↑ or ↓: `now · until 15:00 · then €0.412 ↑` |
| Header | Lowest, average and highest price of today and of tomorrow (`▾ ⌀ ▴`; the average is weighted by time). A negative lowest price is blue. The gas price on the right (on narrow cards at the end of the status line) |
| Chart | Two panels side by side, today and tomorrow, each on its own tinted background with a real gap between them; the day name starts each panel's time axis. All-in price per slot from today 00:00 (or from `hours_back` before now) through tomorrow 24:00. The past is grey on a darker shade |
| Now | A white marker with a tag `now €0.400` in the level colour, the current bar outlined, and a dashed line at the current price across everything still to come: bars above it are dearer than now, bars below it cheaper |
| Tomorrow not published | Tomorrow's panel hatched grey, with "Tomorrow's prices around 13:00" (or "not in yet" after 13:00) |
| Negative prices | Blue bars hanging below a dashed blue zero line, and the lowest price labelled in blue |
| Status line | The cheapest block of `cheapest_hours` still to come, with its average. A tapped bar shows its details here |
| Market price (optional) | `show_market: true`: the market price as a stepped line over the bars; that is what solar feed-in is worth |
| Cheapest block (optional) | `show_cheapest: true`: a green band over the cheapest `cheapest_hours` still to come, with its average, for example for the dishwasher. A block across midnight shows in both panels |

The card is read only.

## Using it

| Do | Result |
|---|---|
| Tap a bar, or slide a finger along the chart | The status line shows that slot: day, time, price, level and (with `show_market`) the market price. It closes after 8 seconds, on a second tap on the same bar, or a tap on the status line |
| Tap the header or the status line | `tap_action` (default: more-info of the price sensor) |
| Hold the header or the status line | `hold_action` (default: none) |

Actions go through Home Assistant's own action handler.

## Cheap, normal, expensive

Each bar's colour is decided in this order:

1. Below zero: negative.
2. `level` set to one or two price analysis sensors (sensors with a `slots` list that has a `level` per slot, such as the "Electricity price analysis today / tomorrow" sensors of the archofthings Frank Energie integration): each slot's own level. `cheap_solar` counts as cheap.
3. `cheap_below` / `expensive_above` from the card config: fixed prices. These also win over step 2.
4. The thresholds of a `level` sensor (`cheap_threshold` / `expensive_threshold`, or `thresholds.cheap` / `thresholds.expensive`).
5. Automatic: 10 % below and above the day's median price, worked out for today and tomorrow separately.

The automatic split uses the median, not the average, on purpose: on a sunny day a few hours of very low or negative prices pull the average down so far that almost the whole rest of the day would show as expensive. The median stays at the level of a normal hour. Even so, fixed prices from `cheap_below` and `expensive_above` match your own sense of cheap best.

## Install

Home Assistant 2026.11 and newer: Settings → Marketplace → Add from link → `https://github.com/BarBaar44/Energy-Price-card` (type Dashboard), then Install and reload the browser.

Older Home Assistant: HACS → three dots → Custom repositories → the same link, category Dashboard.

Needs HA 2024.11 or newer.

## Configuration

```yaml
type: custom:energy-price-card
grid_options:
  columns: 12
  rows: 4
```

That is all with the Frank Energie integration's English entity names. When the default price sensor is not there, the card looks for a sensor whose id has `all_in` in it and that carries a `prices` list (Dutch entity names, other versions of the integration). Everything else is optional, in YAML or the visual editor. `null` switches a part off; a misspelled option gives an error card.

| Option | Default | |
|---|---|---|
| `price` | `sensor.frank_energie_prices_current_electricity_price_all_in` | required: the all-in price sensor with the price list |
| `market` | `sensor.frank_energie_prices_current_electricity_market_price` | market price sensor with a price list, for `show_market` |
| `gas` | `sensor.frank_energie_prices_current_gas_price_all_in` | its state is shown in the header |
| `level` | none | one or two entity ids: price analysis sensors (per-slot levels) or a price level sensor (thresholds) |
| `cheap_below` | automatic | a price; at or below it a slot is cheap |
| `expensive_above` | automatic | a price; above it a slot is expensive |
| `cheapest_hours` | `3` | length of the cheapest block, 0.25 to 12 hours in steps of 0.25 |
| `show_cheapest` | `false` | highlight the cheapest block in the chart (the status line always names it) |
| `show_market` | `false` | draw the market price as a line |
| `hours_back` | none | start the chart this many hours before now instead of at midnight, 0 to 24 |
| `decimals` | `3` | 0 to 4 |
| `tap_action`, `hold_action` | more-info, none | header and status line, on the price sensor |
| `colors` | see below | any CSS colour |

| Colour | Default |
|---|---|
| `cheap` | `var(--success-color)` green |
| `normal` | `var(--warning-color)` amber |
| `expensive` | `var(--error-color)` red |
| `negative` | `var(--info-color)` blue |
| `past` | `var(--disabled-color)` grey |
| `panel` | `rgba(127, 127, 127, .09)`, the background of each day panel |
| `market` | `var(--primary-text-color)` |
| `cheapest` | `var(--success-color)` |
| `now` | `var(--primary-text-color)`, the now marker, the outline of the current bar and the dashed price-now line |
| `tomorrow` | `var(--disabled-color)`, the hatching while tomorrow is missing |

A full example is in [`energy-price-card.yaml`](energy-price-card.yaml).

### Price data

The card reads the price list from the sensor's attributes:

* `prices` (Frank Energie; the HiDiHo01 version also has `tomorrow_prices`, which is added), each slot `{ from, till, price }`;
* or `prices_today` and `prices_tomorrow`;
* or `raw_today` and `raw_tomorrow` with `{ start, end, value }` (Nord Pool style).

A slot without an end ends where the next one starts. Times are ISO timestamps. The day boundaries follow Home Assistant's time zone (or the browser's, when your profile is set to local time).

## Sizes and phones

The default size is 12 × 4 (248 px). 12 × 3 (184 px) works too; the chart gets lower.

At phone width (about 370 px) a full two days of quarter-hour prices are 192 bars of about 1.8 px. The shape of both days, the cheap stretches and the negative dips read fine; to read one quarter-hour, slide a finger along the chart. `hours_back: 2` drops the past and makes the bars about 2.5 px wide. Below 400 px the texts get shorter; below 300 px the gas price and some details are left out.

## Design decisions

| Decision | Why |
|---|---|
| Today and tomorrow in one card, as two panels | one glance for both days and the now marker, and still clearly two days. A line at midnight was tried and rejected: in this card a vertical line means "now" |
| The gap takes room in the timeline | a divider drawn over the chart hid about three quarter-hours on a phone; the gap hides nothing |
| The price now big, tied to the chart | the first thing anyone wants to know; the tag on the marker, the outlined bar and the dashed line show where that price sits among what is coming |
| Its own SVG chart, no charting library | no dependency, no licence to track, and full control over 96 slots a day |
| Bars placed by time, not by index | quarter-hour prices from 2027, mixed days, clock changes |
| Median ±10 % as the automatic split | the average is pulled down by sunny dips (see above) |
| Past slots grey on a darker shade | coloured past bars dimmed turned into muddy colours; grey on a shade reads as "done", not as "missing" |
| Read only | it shows prices; acting on them belongs in automations |

## Development

`npm install`, then `npm test` (jsdom). Check layout changes in a real browser at 360 and 520 px section width.

MIT licence.
