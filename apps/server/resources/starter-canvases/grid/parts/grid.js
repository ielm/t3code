// Canvas glue for Tabulator 6.7.1. Standard Tabulator API: grid() returns the raw instance.
//   import { grid } from "./~lib/personal/grid/parts/grid.js";
import { TabulatorFull as Tabulator } from "./tabulator_esm.min.js";

// The stylesheets load here, before any importer runs, so the first layout measures themed rows.
// They go ahead of the page's own styles so page rules still win. Each is inserted right after
// the base sheet, so the list is in reverse: grid.css must end up after tabulator.min.css.
await Promise.all(["grid.css", "tabulator.min.css"].map((file) => {
  const href = new URL(file, import.meta.url).href;
  if ([...document.styleSheets].some((sheet) => sheet.href === href)) return undefined;
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
  const anchor = document.getElementById("t3-canvas-kit");
  if (anchor) anchor.after(link); else document.head.prepend(link);
  return new Promise((resolve) => { link.onload = link.onerror = resolve; });
}));

const TONES = ["success", "warning", "destructive", "info", "accent", "neutral"];

/** Status pill. formatterParams: { tones: { value: tone }, labels?: { value: text } }, tone one of TONES. */
export function pill(cell, params = {}) {
  const value = cell.getValue();
  if (value === null || value === undefined || value === "") return "";
  const el = document.createElement("span");
  el.className = "grid-pill";
  const tone = params.tones?.[value];
  el.dataset.tone = TONES.includes(tone) ? tone : "neutral";
  el.textContent = params.labels?.[value] ?? value;
  return el;
}

const UNITS = [[31536000, "y"], [2592000, "mo"], [86400, "d"], [3600, "h"], [60, "m"]];
/** "5m ago", "in 2h", "just now". Accepts a Date, an ISO string, or epoch milliseconds. */
export function relativeTime(input, now = Date.now()) {
  const seconds = (now - new Date(input).getTime()) / 1000;
  if (Number.isNaN(seconds)) return "";
  const [size, unit] = UNITS.find(([s]) => Math.abs(seconds) >= s) ?? [];
  if (!size) return "just now";
  const count = Math.floor(Math.abs(seconds) / size);
  return seconds < 0 ? `in ${count}${unit}` : `${count}${unit} ago`;
}

// Sparkline cells are drawn by the charts library, loaded on first use because ECharts is 1.1 MB.
// Tabulator detaches rows that scroll out of view and re-attaches the same elements later without
// calling the formatter again, so one observer owns the lifecycle: a cell that gains a size gets
// its chart, a cell that loses it (detached) has the chart disposed.
const sparks = new WeakMap();
const pending = new Set();
let charts;
// Drawing changes sizes, so it happens in the next frame, not inside the observer's delivery
// (that raises "ResizeObserver loop" errors, which a canvas reports to the agent).
const sparkObserver = new ResizeObserver((entries) => {
  if (!pending.size) requestAnimationFrame(drawSparks);
  for (const { target } of entries) pending.add(target);
});
async function drawSparks() {
  const lib = await (charts ??= import(new URL("./~lib/personal/charts/parts/charts.js", document.baseURI).href));
  const targets = [...pending];
  pending.clear();
  for (const target of targets) {
    const drawn = lib.echarts.getInstanceByDom(target);
    const visible = target.isConnected && target.clientWidth > 0;
    if (visible && !drawn) lib.sparkline(target, sparks.get(target).values, { width: "100%", height: "20px", ...sparks.get(target).params });
    else if (!visible && drawn) drawn.dispose();
  }
}

/** Sparkline of an array of numbers. formatterParams are the charts library's sparkline options. */
export function sparkline(cell, params = {}) {
  const el = document.createElement("span");
  el.className = "grid-spark";
  sparks.set(el, { values: cell.getValue() ?? [], params });
  sparkObserver.observe(el);
  return el;
}

Tabulator.extendModule("format", "formatters", {
  pill,
  sparkline,
  // Text is computed when the cell renders; call table.redraw(true) on a timer to keep it fresh.
  relativeTime(cell) {
    const value = cell.getValue();
    const text = value === null || value === undefined || value === "" ? "" : relativeTime(value);
    if (!text) return "";
    const el = document.createElement("span");
    el.className = "grid-time";
    el.title = new Date(value).toLocaleString();
    el.textContent = text;
    return el;
  },
});

/**
 * A Tabulator table with canvas defaults: fills its element's width, renders only visible rows,
 * and never persists (storage is blocked in a canvas). Everything in `options` is passed through.
 */
export function grid(el, options = {}) {
  const target = typeof el === "string" ? document.querySelector(el) : el;
  // Rows are only virtualised when the table has a height. An element sized by CSS already has
  // one; otherwise cap it, or 20,000 rows become 20,000 DOM rows.
  const sized = target.clientHeight > 0 || options.height || options.maxHeight;
  if (options.persistence) console.warn("grid: persistence is ignored, a canvas has no storage. Keep layout in canvas.state.");
  const table = new Tabulator(target, {
    layout: "fitColumns",
    placeholder: "No rows",
    ...(sized ? {} : { maxHeight: "70vh" }),
    ...options,
    persistence: false,
  });
  // Selection, updateData and getRow all look rows up by this field.
  const index = options.index ?? "id";
  table.on("dataLoaded", (rows) => {
    if (rows.length && rows[0][index] === undefined) {
      console.warn(`grid: rows have no "${index}" field. Give each row a stable unique id, or set options.index.`);
    }
  });
  return table;
}

export { Tabulator, TONES };
