// Apache ECharts themed from the app's tokens. Options are plain ECharts options; nothing is wrapped.
//   import { chart, sparkline, crossLine, live, theme, echarts } from "./~lib/personal/charts/parts/charts.js";
import * as echarts from "./echarts.esm.min.js";

// This file is served at <canvas>/~lib/<scope>/charts/parts/ when imported as a library and at
// <canvas>/parts/ when the library itself is opened as a canvas, so kit sits at a different depth.
const kitPath = import.meta.url.includes("/~lib/") ? "../../../personal/kit/parts/theme.js" : "../~lib/personal/kit/parts/theme.js";
const { tokens, palette, fonts, isDark, token, onThemeChange } = await import(new URL(kitPath, import.meta.url).href);

export { echarts };

const THEME = "t3";
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (from, to, amount) => {
  const b = rgb(to);
  return `#${rgb(from).map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("")}`;
};
const fade = (hex, alpha) => `rgba(${rgb(hex).join(",")},${alpha})`;
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** The ECharts theme object built from the app's current tokens, for callers who init themselves. */
export function theme() {
  const t = tokens();
  const colors = palette();
  const font = fonts();
  const { background: bg, foreground: fg, border, card } = t;
  const dim = t["muted-foreground"];
  const first = colors[0];
  // The border token is tuned for 1px CSS borders and can vanish as a grid line on a canvas.
  const rule = contrast(border, bg) < 1.25 ? mix(border, dim, 0.3) : border;
  const axis = (splitLine) => ({
    axisLine: { lineStyle: { color: rule } },
    axisTick: { lineStyle: { color: rule } },
    axisLabel: { color: dim },
    nameTextStyle: { color: dim },
    splitLine: { show: splitLine, lineStyle: { color: rule } },
    minorSplitLine: { lineStyle: { color: mix(bg, rule, 0.5) } },
    splitArea: { areaStyle: { color: [fade(fg, 0.02), fade(fg, 0.05)] } },
  });
  const pointer = { lineStyle: { color: dim }, crossStyle: { color: dim }, shadowStyle: { color: fade(fg, 0.06) } };
  return {
    darkMode: isDark(),
    color: colors,
    gradientColor: [mix(card, first, 0.12), mix(card, first, 0.55), first],
    backgroundColor: "transparent",
    textStyle: { color: fg, fontFamily: font.sans, fontSize: 12 },
    title: { textStyle: { color: fg, fontSize: 14, fontWeight: 600 }, subtextStyle: { color: dim } },
    // ECharts' own margins (15% left, 80px bottom) suit a full page, not a panel. Axis labels still fit:
    // the grid shrinks to keep them inside the element. The top margin holds one legend row.
    grid: { left: 4, right: 12, top: 34, bottom: 4 },
    legend: {
      top: 0,
      bottom: null,
      itemWidth: 14,
      itemHeight: 10,
      textStyle: { color: dim },
      inactiveColor: mix(bg, dim, 0.4),
      pageTextStyle: { color: dim },
      pageIconColor: dim,
      pageIconInactiveColor: rule,
    },
    tooltip: {
      backgroundColor: t.popover,
      borderColor: border,
      borderWidth: 1,
      textStyle: { color: t["popover-foreground"], fontSize: 12 },
      extraCssText: `border-radius:${font.radius};box-shadow:0 6px 20px rgba(0,0,0,.18);`,
      axisPointer: pointer,
    },
    axisPointer: { ...pointer, label: { color: bg, backgroundColor: dim } },
    categoryAxis: axis(false),
    valueAxis: axis(true),
    logAxis: axis(true),
    timeAxis: axis(false),
    radar: {
      axisName: { color: dim },
      axisLine: { lineStyle: { color: rule } },
      splitLine: { lineStyle: { color: rule } },
      splitArea: { areaStyle: { color: ["transparent", fade(fg, 0.03)] } },
    },
    // Laid along the top margin like the legend; ECharts' default sits on top of the plot.
    visualMap: { orient: "horizontal", left: "center", top: 0, itemWidth: 10, itemHeight: 120, textStyle: { color: dim }, handleStyle: { color: card, borderColor: dim }, indicatorStyle: { borderColor: fg } },
    dataZoom: {
      borderColor: rule,
      textStyle: { color: dim },
      fillerColor: fade(first, 0.15),
      brushStyle: { color: fade(first, 0.25) },
      handleStyle: { color: card, borderColor: dim },
      moveHandleStyle: { color: dim, opacity: 0.3 },
      dataBackground: { lineStyle: { color: rule }, areaStyle: { color: rule } },
      selectedDataBackground: { lineStyle: { color: first }, areaStyle: { color: first } },
      emphasis: { handleStyle: { color: card, borderColor: fg }, moveHandleStyle: { color: dim, opacity: 0.6 } },
    },
    toolbox: { iconStyle: { borderColor: dim }, emphasis: { iconStyle: { borderColor: fg } } },
    timeline: {
      lineStyle: { color: rule },
      itemStyle: { color: rule },
      label: { color: dim },
      controlStyle: { color: dim, borderColor: dim },
      checkpointStyle: { color: first, borderColor: bg },
    },
    calendar: {
      itemStyle: { color: "transparent", borderColor: rule },
      splitLine: { lineStyle: { color: dim } },
      dayLabel: { color: dim },
      monthLabel: { color: dim },
      yearLabel: { color: dim },
    },
    markLine: { symbol: "none", lineStyle: { color: dim }, label: { color: dim } },
    markArea: { itemStyle: { color: fade(fg, 0.06) }, label: { color: dim } },
    line: { symbol: "circle", symbolSize: 5 },
    pie: { itemStyle: { borderColor: bg, borderWidth: 1 }, label: { color: fg }, labelLine: { lineStyle: { color: dim } } },
    funnel: { itemStyle: { borderColor: bg }, label: { color: fg } },
    heatmap: { itemStyle: { borderColor: bg, borderWidth: 1 } },
    treemap: {
      itemStyle: { borderColor: bg, gapWidth: 1 },
      // A null colour hands the choice back to ECharts, which picks light or dark per fill.
      label: { color: null },
      upperLabel: { color: null },
      breadcrumb: { itemStyle: { color: t.secondary, borderColor: border, textStyle: { color: fg } } },
    },
    sunburst: { itemStyle: { borderColor: bg, borderWidth: 1 }, label: { color: null } },
    sankey: { label: { color: fg }, itemStyle: { borderWidth: 0 }, lineStyle: { color: "gradient", opacity: 0.35 } },
    graph: { color: colors, label: { color: fg }, lineStyle: { color: dim } },
    tree: { label: { color: fg }, lineStyle: { color: rule } },
    gauge: {
      axisLine: { lineStyle: { color: [[1, mix(bg, dim, 0.25)]] } },
      axisTick: { lineStyle: { color: dim } },
      splitLine: { lineStyle: { color: dim } },
      axisLabel: { color: dim },
      title: { color: dim },
      detail: { color: fg },
    },
    candlestick: { itemStyle: { color: t.success, color0: t.destructive, borderColor: t.success, borderColor0: t.destructive } },
    boxplot: { itemStyle: { color: fade(first, 0.15), borderColor: first } },
  };
}

// One theme listener serves every chart: each kit listener re-reads all tokens on every <head> change.
const charts = new Map();
let listening = false;
function track(instance, onTheme) {
  charts.set(instance, onTheme);
  if (listening) return;
  listening = true;
  onThemeChange(() => {
    echarts.registerTheme(THEME, theme());
    for (const [each, after] of charts) {
      if (each.isDisposed()) charts.delete(each);
      else {
        each.setTheme(THEME);
        after?.(each);
      }
    }
  });
}

/**
 * A themed chart in `el`. Returns the raw ECharts instance: `instance.setOption(...)` updates in place.
 * opts: renderer "canvas" (default) or "svg"; height (CSS, used only when `el` has none); onTheme(instance),
 * called after a theme change, for re-applying colours the option set explicitly; the rest goes to echarts.init.
 * Calling it again on the same element replaces the option of the chart already there.
 */
export function chart(el, option, opts = {}) {
  const existing = echarts.getInstanceByDom(el);
  if (existing) {
    if (option) existing.setOption(option, true);
    return existing;
  }
  const { height = "280px", onTheme, ...init } = opts;
  // ECharts draws nothing in an element without a height, and a block element has none by default.
  if (!el.clientHeight) el.style.height = typeof height === "number" ? `${height}px` : height;
  echarts.registerTheme(THEME, theme());
  const instance = echarts.init(el, THEME, init);
  if (option) instance.setOption(option);

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!instance.isDisposed() && el.clientWidth && el.clientHeight) instance.resize();
    });
  });
  observer.observe(el);
  track(instance, onTheme);
  const dispose = instance.dispose.bind(instance);
  instance.dispose = () => {
    observer.disconnect();
    charts.delete(instance);
    dispose();
  };
  return instance;
}

/**
 * An axis-free line or bar chart for a table cell or card. `values` is an array of numbers.
 * opts: type "line" (default) or "bar"; color, a token name such as "success" or "chart-3" (default: first
 * chart colour); area false to drop the fill under a line; width and height in CSS (default 96px by 24px).
 * Returns the ECharts instance; `instance.setOption({ series: [{ data }] })` updates it.
 */
export function sparkline(el, values, opts = {}) {
  const { type = "line", color, area = true, width = "96px", height = "24px" } = opts;
  Object.assign(el.style, { display: "inline-block", verticalAlign: "middle", width, height });
  const paint = () => (color ? { color: [token(color)] } : {});
  const series = type === "bar"
    ? { type: "bar", barCategoryGap: "25%", itemStyle: { borderRadius: 1 } }
    : { type: "line", showSymbol: false, lineStyle: { width: 1.5 }, areaStyle: area ? { opacity: 0.16 } : undefined };
  return chart(el, {
    ...paint(),
    animation: false,
    grid: { left: 1, right: 1, top: 2, bottom: 1, outerBoundsMode: "none" },
    xAxis: { type: "category", show: false, boundaryGap: type === "bar" },
    yAxis: { type: "value", show: false, scale: type !== "bar" },
    series: [{ ...series, data: values, silent: true }],
  }, { renderer: "svg", onTheme: color ? (instance) => instance.setOption(paint()) : undefined });
}

/**
 * A threshold line for `series[].markLine.data`, coloured from a token: "warning" (default), "destructive",
 * "success", or any other token name. `axis` "y" (default) draws it across at a y value, "x" up at an x value.
 * The colour is fixed when called: build it again in chart()'s `onTheme` if it must follow a theme change.
 */
export function crossLine(value, label = "", tone = "warning", axis = "y") {
  const color = token(tone);
  return {
    [axis === "x" ? "xAxis" : "yAxis"]: value,
    name: label,
    lineStyle: { color, type: "dashed", width: 1.5 },
    label: { show: Boolean(label), formatter: label, color, position: "insideEndTop", fontWeight: 500 },
  };
}

/**
 * A rolling window for streaming series. `push(point, seriesIndex = 0)` appends a data item, drops the
 * oldest past `max`, and updates the chart in place. Pushes in the same frame are drawn together.
 */
export function live(instance, { max = 300 } = {}) {
  const windows = [];
  return function push(point, seriesIndex = 0) {
    windows[seriesIndex] ??= [...(instance.getOption().series?.[seriesIndex]?.data ?? [])];
    const data = windows[seriesIndex];
    data.push(point);
    if (data.length > max) data.splice(0, data.length - max);
    // Series merge by position, so the ones not being pushed to get an empty patch.
    instance.setOption({ series: Array.from({ length: seriesIndex + 1 }, (_, i) => (i === seriesIndex ? { data } : {})) }, { lazyUpdate: true });
  };
}
