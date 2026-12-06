# Changelog

## v0.1.0

- First release: today and tomorrow as one bar chart drawn by the card itself (no charting library), coloured cheap, normal, expensive and negative; tomorrow hatched grey until it is published; now marker; header with lowest, average and highest per day plus the gas price; status line with the price now, the next slot with ↑ or ↓ and the cheapest block still to come.
- Hourly, quarter-hour and mixed days: every bar is placed by its own time.
- Optional: the market price as a line (`show_market`), the cheapest block highlighted (`show_cheapest`), `hours_back` for narrow screens.
- Levels from price analysis sensors, fixed `cheap_below` / `expensive_above`, or automatically ±10 % around the day's median.
- Reads `prices` (+ `tomorrow_prices`), `prices_today` / `prices_tomorrow` and `raw_today` / `raw_tomorrow`; finds the all-in price sensor when the default one is not there.
- Visual editor.
