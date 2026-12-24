# Block fixtures

One page per file, each holding built-in blocks and their edge cases. Every platform that draws blocks natively
must show these the way the web does (the web is the reference). Add a fixture before adding a field or kind.

- `1-text.md`: callout (every kind, a title without a kind, no title), details, check, input (text, long, date, choice), a checklist
- `2-cards.md`: jobs, kv, stats, approval
- `3-cards.md`: table (search, sort, tone, totals), progress (bars, steps), list
- `4-charts.md`: line (ranges, two series, projected, target), bar (highlightLast), hbar (target, max), donut
- `5-cards.md`: files, controls, an empty card, a card with buttons and a link, and an unknown kind (must fall
  back to the web view)
- `6-lessons.md`: steps (code with highlights, a table, text), cases, sim (slider, choice, toggle; number, bar,
  table and line outputs; presets)
- `7-images.md`: a single picture, an images card as a row and as a grid, a picture that fails to load. The
  pictures in `img/` are copied into the test chat's folder.

Check them with `scripts/blocks-check.sh`, which loads each as a page on a test server and screenshots it on the
web and in the iPhone simulator.
