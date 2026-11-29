# grid: Tabulator 6.7.1, themed for canvases

```js
import { grid, Tabulator, pill, relativeTime, sparkline } from "./~lib/personal/grid/parts/grid.js";
```

- `grid(el, options)` returns the raw Tabulator instance; `options` are standard Tabulator options (standard Tabulator API). Defaults it adds: `layout: "fitColumns"`, `placeholder: "No rows"`, `maxHeight: "70vh"` when `el` has no height, `persistence: false`.
- `Tabulator` is the full build (`TabulatorFull`), for `new Tabulator(...)` or `Tabulator.extendModule(...)`.
- Formatters registered by name, on top of Tabulator's own:
  - `"pill"`: `formatterParams: { tones: { value: tone }, labels?: { value: text } }`, tone one of `success`, `warning`, `destructive`, `info`, `accent`, `neutral`.
  - `"relativeTime"`: a Date, ISO string or epoch ms shown as `5m ago`, `in 2h`. `relativeTime(value)` is the same as a function.
  - `"sparkline"`: an array of numbers, drawn by the `charts` library (needs `charts` and `kit`; ECharts loads on first use). `formatterParams` are its sparkline options, e.g. `{ type: "bar", color: "success" }`.

Vendored in `parts/`: `tabulator_esm.min.js` (457 KB), `tabulator.min.css` (28 KB), tabulator-tables 6.7.1, unmodified. Glue: `grid.js`, `grid.css` (the theme bridge; adjust it through the `--grid-*` variables on `.tabulator`).

## Traps (measured in the sandbox)
- `grid.js` loads both stylesheets itself and waits for them (top-level await): import it from a `<script type="module">` and add no `<link>`.
- Rows are virtualised only when the table has a height. Give `el` a CSS height (or a flex slot) or pass `height`; otherwise it is capped at `70vh`.
- Give every row a unique `id` (or set `index: "field"`): selection, `updateData` and `getRow` look rows up by it. `grid()` warns when it is missing.
- Storage is blocked, so `persistence` is forced off. Keep sort, filters or selection in `canvas.state` if they must survive a reload.
- With editable cells, use `selectableRows: "highlight"` plus a `formatter: "rowSelection"` column, so only the checkbox selects and a click edits.
- `relativeTime` text is computed when a cell renders: call `table.redraw(true)` on a timer if it must tick.
- Pass colours to Tabulator formatters as `var(--token)` strings (`formatterParams: { color: "var(--chart-2)" }`); they are used as CSS.

## Example
```html
<div id="table" style="height: 420px"></div><button id="send">Report selection</button>
<script type="module">
  import { grid } from "./~lib/personal/grid/parts/grid.js"; const table = grid("#table", {
    data: [{ id: 1, name: "api", status: "failed", updated: Date.now() - 90000 }], selectableRows: "highlight",
    columns: [
      { formatter: "rowSelection", titleFormatter: "rowSelection", headerSort: false, width: 44 },
      { title: "Name", field: "name", editor: "input", headerFilter: "input" },
      { title: "Status", field: "status", formatter: "pill", formatterParams: { tones: { ok: "success", failed: "destructive" } } },
      { title: "Updated", field: "updated", formatter: "relativeTime" },
    ],
  });
  document.getElementById("send").onclick = () => canvas.setState({ selected: table.getSelectedData().map((row) => row.id) });
</script>
```
