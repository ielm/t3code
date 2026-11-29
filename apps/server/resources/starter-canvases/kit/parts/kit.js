// Shared pieces for canvases. Import from another canvas with:
//   import { html, raw, pill, ago, poll, table, toast } from "./~lib/personal/kit/parts/kit.js";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
export const raw = (markup) => ({ __raw: String(markup) });
const part = (v) => (Array.isArray(v) ? v.map(part).join("") : v && v.__raw !== undefined ? v.__raw : esc(v));
/** Tagged template that escapes every value unless it is wrapped in raw(). Returns a raw() value. */
export const html = (strings, ...values) =>
  raw(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ""), ""));
export const render = (el, markup) => { el.innerHTML = part(markup); };

const style = document.createElement("style");
style.textContent = `
  body { padding: 16px 20px; }
  h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 14px; margin: 18px 0 8px; }
  .k-sub { color: var(--muted-foreground); font-size: 13px; margin: 0 0 14px; }
  .k-pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid var(--border); white-space: nowrap; }
  .k-pill.ok { border-color: var(--success); color: var(--success); }
  .k-pill.warn { border-color: var(--warning); color: var(--warning); }
  .k-pill.bad { border-color: var(--destructive); color: var(--destructive); }
  .k-pill.info { border-color: var(--info); color: var(--info); }
  .k-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin-bottom: 14px; }
  .k-card { border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); padding: 10px 12px; }
  .k-card b { display: block; font-size: 20px; font-weight: 600; } .k-card span { font-size: 12px; color: var(--muted-foreground); }
  .k-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .k-table th { text-align: left; font-weight: 500; color: var(--muted-foreground); padding: 6px 8px; border-bottom: 1px solid var(--border); cursor: pointer; user-select: none; white-space: nowrap; }
  .k-table td { padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
  .k-table tr:hover td { background: var(--secondary); }
  .k-mono { font-family: var(--font-mono); font-size: 11.5px; }
  .k-muted { color: var(--muted-foreground); }
  .k-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 10px 0; }
  .k-toast { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; font-size: 12.5px; max-width: 90%; }
`;
document.head.appendChild(style);

export const pill = (text, tone = "") => html`<span class="k-pill ${tone}">${text}</span>`;
export const card = (value, label) => html`<div class="k-card"><b>${value}</b><span>${label}</span></div>`;

export function ago(input) {
  const seconds = Math.max(0, (Date.now() - new Date(input).getTime()) / 1000);
  for (const [size, unit] of [[86400, "d"], [3600, "h"], [60, "m"]]) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
  }
  return "just now";
}

let toastTimer;
export function toast(text) {
  let el = document.querySelector(".k-toast");
  if (!el) { el = document.createElement("div"); el.className = "k-toast"; document.body.appendChild(el); }
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

/** Calls a read function now and every `ms`, skipping ticks while the tab is hidden. Returns { stop, now }. */
export function poll(name, ms, onResult, onError = (e) => toast(e.message), args) {
  let busy = false;
  const tick = async (force = false) => {
    if (busy || (document.hidden && force !== true)) return;
    busy = true;
    try { onResult(await canvas.call(name, args)); } catch (e) { onError(e); } finally { busy = false; }
  };
  const timer = setInterval(tick, ms);
  canvas.ready.then(() => tick(true));
  return { stop: () => clearInterval(timer), now: () => tick(true) };
}

/**
 * Sortable table with optional row selection.
 * columns: [{ key, label, cell?: (row) => html|string, sort?: (row) => any }]
 * Returns { update(rows), selected(): keys[] }.
 */
export function table(el, { columns, rowKey, selectable = false, onSelect = () => {} }) {
  let rows = [];
  let sort = { key: null, dir: 1 };
  const selected = new Set();
  const draw = () => {
    const col = columns.find((c) => c.key === sort.key);
    const value = (row) => (col?.sort ? col.sort(row) : row[sort.key]);
    const sorted = sort.key ? [...rows].sort((a, b) => (value(a) > value(b) ? 1 : value(a) < value(b) ? -1 : 0) * sort.dir) : rows;
    render(el, html`<table class="k-table"><thead><tr>
      ${selectable ? raw(`<th style="width:1%"><input type="checkbox" data-all ${rows.length && selected.size === rows.length ? "checked" : ""}></th>`) : ""}
      ${columns.map((c) => html`<th data-key="${c.key}">${c.label}${sort.key === c.key ? (sort.dir > 0 ? " ↑" : " ↓") : ""}</th>`)}
    </tr></thead><tbody>
      ${sorted.map((row) => html`<tr>
        ${selectable ? raw(`<td><input type="checkbox" data-row="${esc(row[rowKey])}" ${selected.has(row[rowKey]) ? "checked" : ""}></td>`) : ""}
        ${columns.map((c) => html`<td>${c.cell ? c.cell(row) : row[c.key]}</td>`)}
      </tr>`)}
    </tbody></table>`);
  };
  el.addEventListener("click", (event) => {
    const th = event.target.closest("th[data-key]");
    if (th) { sort = { key: th.dataset.key, dir: sort.key === th.dataset.key ? -sort.dir : 1 }; draw(); }
  });
  el.addEventListener("change", (event) => {
    const box = event.target;
    if (box.dataset.all !== undefined) { selected.clear(); if (box.checked) rows.forEach((r) => selected.add(r[rowKey])); }
    else if (box.dataset.row !== undefined) { box.checked ? selected.add(box.dataset.row) : selected.delete(box.dataset.row); }
    else return;
    draw(); onSelect([...selected]);
  });
  return {
    update(next) { rows = next; for (const key of [...selected]) if (!rows.some((r) => r[rowKey] === key)) selected.delete(key); draw(); },
    select(keys) { selected.clear(); keys.forEach((k) => selected.add(k)); draw(); onSelect([...selected]); },
    selected: () => [...selected],
  };
}
