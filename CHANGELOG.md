# Changelog

## v0.2.0

- Today and tomorrow are two panels side by side, each on its own tinted background with a real gap between them, and the day name at the start of each panel's time axis. The gap takes room in the timeline, so no bar is hidden (quarter-hour prices included). The cheapest block and the market line are cut at midnight.
- The price now is big at the top left, in its level colour, with how long it holds and the next slot's price with ↑ or ↓.
- The chart ties in with it: a `now €0.400` tag on the now marker, the current bar outlined, and a dashed line at the current price across everything still to come (above it dearer, below it cheaper). The grid line is left out when it would lie on top of that line.
- The past is grey on a darker shade, so it reads as done, not as missing.
- The status line no longer repeats the price now: it shows the cheapest block. On narrow cards the gas price moves to its end.
- New colour `panel` for the day panels. The header's low, average and high values drop the currency sign; the big price carries it.

## v0.1.0

- First release: today and tomorrow as one bar chart drawn by the card itself (no charting library), coloured cheap, normal, expensive and negative; tomorrow hatched grey until it is published; now marker; header with lowest, average and highest per day plus the gas price; status line with the price now, the next slot with ↑ or ↓ and the cheapest block still to come.
- Hourly, quarter-hour and mixed days: every bar is placed by its own time.
- Optional: the market price as a line (`show_market`), the cheapest block highlighted (`show_cheapest`), `hours_back` for narrow screens.
- Levels from price analysis sensors, fixed `cheap_below` / `expensive_above`, or automatically ±10 % around the day's median.
- Reads `prices` (+ `tomorrow_prices`), `prices_today` / `prices_tomorrow` and `raw_today` / `raw_tomorrow`; finds the all-in price sensor when the default one is not there.
- Visual editor.
