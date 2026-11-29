# charts: Apache ECharts 6.1.0, themed for canvases

```js
import { chart, sparkline, crossLine, live, theme, echarts } from "./~lib/personal/charts/parts/charts.js";
```

- `chart(el, option, opts?)` returns the raw ECharts instance (standard ECharts option; update with `instance.setOption`). It themes, resizes with `el`, and re-themes when the app theme changes, keeping the option.
  `opts`: `renderer: "svg"`, `height` (CSS, default `280px`, used only if `el` has none), `onTheme(instance)`; the rest goes to `echarts.init`.
- `sparkline(el, values, { type: "line" | "bar", color: "<token>", area, width, height })`: axis-free, 96 by 24 px by default.
- `crossLine(value, label, tone = "warning", axis = "y")`: an item for `series[].markLine.data`. Tone is a token name.
- `live(instance, { max })` returns `push(point, seriesIndex = 0)`: appends to a rolling window, in place.
- `theme()`: the theme object, if you call `echarts.init` yourself. `echarts`: the full namespace (standard ECharts API).

Needs the `kit` library (`kit/parts/theme.js`). Vendored: `parts/echarts.esm.min.js`, echarts 6.1.0, 1.1 MB, all charts and both renderers.

## What the theme changes from ECharts defaults
- Tight margins: `grid` is `{ left: 4, right: 12, top: 34, bottom: 4 }`; axis labels still fit. Legend and visualMap sit in the top margin (horizontal, centred). With both, or a title, raise `grid.top` or move one.
- Palette from `--chart-1..6`, visualMap gradient from card to `--chart-1`, transparent background, no markLine arrows.

## Traps (measured in the sandbox)
- Never give ECharts `var(--token)`, `oklch()` or `color-mix()`: it computes hover and gradient colours and needs hex. For a colour of your own use `token("warning")` from `./~lib/personal/kit/parts/theme.js`.
- Colours you put in an option, including `crossLine`, are fixed when set. Re-apply them in `opts.onTheme`.
- Leave treemap, sunburst and heatmap `label.color` unset: ECharts then picks light or dark per fill.
- `chart()` on an element that already has a chart replaces its option instead of creating a second one.
- A hidden element (`display: none`) has no size: the chart draws once it is shown. `instance.dispose()` before removing a chart's element.
- `charts.js` uses top-level await, so import it from a `<script type="module">`.

## Example
```html
<div id="cpu"></div>
<script type="module">
  import { chart, crossLine, live } from "./~lib/personal/charts/parts/charts.js";
  const cpu = chart(document.getElementById("cpu"), {
    tooltip: { trigger: "axis" }, xAxis: { type: "time" }, yAxis: { type: "value", max: 100 },
    series: [{ type: "line", showSymbol: false, data: [], markLine: { data: [crossLine(85, "alert", "destructive")] } }],
  });
  const push = live(cpu, { max: 120 });
  setInterval(() => push([Date.now(), 40 + Math.random() * 50]), 1000);
</script>
```
