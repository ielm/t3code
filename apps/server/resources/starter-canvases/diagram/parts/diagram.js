// Diagrams for canvases: Mermaid (tiny build) and Cytoscape with dagre, in the app's theme.
//   import { mermaid, graph } from "./~lib/personal/diagram/parts/diagram.js";
import cytoscape from "./cytoscape.esm.min.mjs";
import cytoscapeDagre from "./cytoscape-dagre.min.mjs";
import "./svg-pan-zoom.min.js";

// kit is a sibling library when this file is imported through ~lib, and under ./~lib when the
// diagram canvas itself is open, so the path depends on where this module was loaded from.
const fromLibrary = import.meta.url.includes("/~lib/");
const { tokens, toHex, fonts, isDark, onThemeChange } = await import(new URL(fromLibrary ? "../../kit/parts/theme.js" : "../~lib/personal/kit/parts/theme.js", import.meta.url).href);

cytoscape.use(cytoscapeDagre);
/** The vendored libraries themselves: standard Cytoscape.js and svg-pan-zoom APIs. */
export { cytoscape };
export const svgPanZoom = window.svgPanZoom;

const style = document.createElement("style");
style.textContent = `
  .dg-mermaid { position: relative; overflow: hidden; touch-action: none; }
  .dg-mermaid > svg { display: block; width: 100%; height: 100%; max-width: none !important; cursor: grab; }
  .dg-mermaid > svg:active { cursor: grabbing; }
  .dg-mermaid [data-node-id] { cursor: pointer; outline: none; }
  .dg-mermaid [data-node-id]:focus-visible { outline: 2px solid var(--ring); outline-offset: 3px; border-radius: 4px; }
  .dg-mermaid [data-node-id]:hover :is(rect, polygon, circle, ellipse, path):not(.label *, marker *) { filter: brightness(1.08); }
  .dg-mermaid [data-node-id][data-selected] :is(rect, polygon, circle, ellipse, path, line):not(.label *, marker *) { stroke: var(--accent) !important; stroke-width: 2.5px !important; }
  .dg-mermaid [data-node-id][data-marked] :is(rect, polygon, circle, ellipse, path):not(.label *, marker *) { fill: color-mix(in srgb, var(--warning) 22%, var(--card)) !important; }
  .dg-controls { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 4px; opacity: 0.55; }
  .dg-mermaid:hover .dg-controls, .dg-controls:focus-within { opacity: 1; }
  .dg-controls button { width: 26px; min-height: 26px; padding: 0; border-radius: 6px; background: var(--popover); color: var(--popover-foreground); font-size: 14px; line-height: 1; }
  .dg-error { margin: 0; white-space: pre-wrap; color: var(--destructive); font-family: var(--font-mono); font-size: 12px; }
`;
document.head.append(style);

// Mermaid and Cytoscape compute with colours and only take hex without alpha, so a translucent
// token (borders often are) is flattened onto the background first.
function solid(color, over) {
  if (color.length < 9) return color;
  const part = (c, i) => parseInt(c.slice(i, i + 2), 16);
  const alpha = part(color, 7) / 255;
  return `#${[1, 3, 5].map((i) => Math.round(part(color, i) * alpha + part(over, i) * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
}
function theme() {
  const raw = tokens();
  const background = solid(raw.background, "#ffffff");
  const t = Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, solid(value, background)]));
  return { ...t, background };
}
const mix = (a, b, amount) => solid(`${a}${Math.round(amount * 255).toString(16).padStart(2, "0")}`, b);

// ---------------------------------------------------------------- Mermaid

let mermaidLoad;
/** Loads the vendored Mermaid (2.9 MB, on first use) and returns its standard API object. */
export function loadMermaid() {
  // The tiny build assigns to a top-level `var`, so it only works as a classic script.
  mermaidLoad ??= new Promise((resolve, reject) => {
    if (globalThis.mermaid?.render) return resolve(globalThis.mermaid);
    const script = document.createElement("script");
    script.src = new URL("./mermaid.tiny.js", import.meta.url).href;
    script.onload = () => resolve(globalThis.mermaid);
    script.onerror = () => reject(new Error("diagram: could not load mermaid.tiny.js"));
    document.head.append(script);
  });
  return mermaidLoad;
}

/** Mermaid `themeVariables` for `theme: "base"`, resolved from the app's theme as plain hex. */
export function mermaidTheme() {
  const t = theme();
  const soft = mix(t["muted-foreground"], t.background, 0.55);
  return {
    darkMode: isDark(),
    fontFamily: fonts().sans,
    fontSize: "14px",
    background: t.background,
    primaryColor: t.card,
    primaryTextColor: t.foreground,
    primaryBorderColor: soft,
    secondaryColor: t.muted,
    secondaryTextColor: t.foreground,
    secondaryBorderColor: t.border,
    tertiaryColor: mix(t.accent, t.background, 0.1),
    tertiaryTextColor: t.foreground,
    tertiaryBorderColor: t.border,
    lineColor: t["muted-foreground"],
    textColor: t.foreground,
    mainBkg: t.card,
    nodeBorder: soft,
    clusterBkg: mix(t.muted, t.background, 0.6),
    clusterBorder: t.border,
    titleColor: t.foreground,
    edgeLabelBackground: t.background,
    noteBkgColor: mix(t.warning, t.background, 0.18),
    noteTextColor: t.foreground,
    noteBorderColor: mix(t.warning, t.background, 0.5),
    actorBkg: t.card,
    actorBorder: soft,
    actorTextColor: t.foreground,
    actorLineColor: soft,
    signalColor: t["muted-foreground"],
    signalTextColor: t.foreground,
    labelBoxBkgColor: t.muted,
    labelBoxBorderColor: t.border,
    labelTextColor: t.foreground,
    loopTextColor: t.foreground,
    activationBkgColor: mix(t.accent, t.background, 0.25),
    activationBorderColor: t.accent,
    sequenceNumberColor: t.background,
    errorBkgColor: mix(t.destructive, t.background, 0.2),
    errorTextColor: t.destructive,
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((n) => [[`pie${n}`, t[`chart-${n}`]], [`cScale${n - 1}`, mix(t[`chart-${n}`], t.background, 0.35)], [`git${n - 1}`, t[`chart-${n}`]]])),
    pieStrokeColor: t.background,
    pieOuterStrokeColor: t.border,
    pieTitleTextColor: t.foreground,
    pieSectionTextColor: "#ffffff",
    pieLegendTextColor: t.foreground,
  };
}

const live = new Set();
let configured = false;
let serial = 0;
async function configure() {
  const api = await loadMermaid();
  // The default "neo" look adds a drop shadow that reads as a stray light edge on dark themes.
  api.initialize({ startOnLoad: false, securityLevel: "strict", look: "classic", theme: "base", themeVariables: mermaidTheme() });
  configured = true;
  return api;
}
onThemeChange(async () => {
  if (!configured) return;
  await configure();
  for (const diagram of [...live]) {
    if (diagram.el.isConnected) diagram.render();
    else diagram.destroy();
  }
});

// The id written in the diagram source. Mermaid keeps it in data-id or name, and otherwise only
// inside the DOM id, behind the render id ("dg-1-flowchart-web-0", "dg-1-server").
function nodeId(node, renderId) {
  const local = node.id.startsWith(`${renderId}-`) ? node.id.slice(renderId.length + 1) : node.id;
  return node.getAttribute("data-id") || node.querySelector(":scope > rect.actor")?.getAttribute("name") || /^(?:flowchart|state|classId|entity)-(.+)-\d+$/.exec(local)?.[1] || local;
}
const NODES = "g.node, g.cluster, g[id^='entity-'], g[data-et='participant'], g:has(> rect.actor)";

/**
 * Renders Mermaid source into `el`, themed, with pan and zoom, and re-renders on theme change.
 * Options: `onNodeClick({ id, text, element })`, `onRender(handle)` after every (re)render, which
 * is where selection or marks are applied, `height` in px, `panZoom: false`.
 * Resolves to `{ el, svg, panZoom, nodes(), node(id), render(source?), destroy() }`.
 */
export async function mermaid(el, source, { onNodeClick, onRender, height, panZoom = true } = {}) {
  let text = String(source);
  let pz = null;
  let moved = false;
  let down = null;
  const handle = {
    el,
    get svg() {
      return el.querySelector(":scope > svg");
    },
    get panZoom() {
      return pz;
    },
    nodes: () => new Map([...el.querySelectorAll("[data-node-id]")].map((node) => [node.dataset.nodeId, node])),
    node: (id) => [...el.querySelectorAll("[data-node-id]")].find((node) => node.dataset.nodeId === String(id)) ?? null,
    async render(next) {
      if (next !== undefined) text = String(next);
      const api = configured ? await loadMermaid() : await configure();
      pz?.destroy();
      pz = null;
      let svg;
      try {
        ({ svg } = await api.render(`dg-${++serial}`, text));
      } catch (error) {
        // Mermaid leaves its measuring element behind when the source does not parse.
        document.getElementById(`ddg-${serial}`)?.remove();
        el.innerHTML = `<pre class="dg-error"></pre>`;
        el.firstChild.textContent = String(error?.message ?? error);
        throw error;
      }
      el.classList.add("dg-mermaid");
      el.innerHTML = svg;
      const view = handle.svg;
      const [, , width, natural] = (view.getAttribute("viewBox") ?? "0 0 600 300").split(/[\s,]+/).map(Number);
      for (const node of view.querySelectorAll(NODES)) {
        const id = nodeId(node, view.id);
        if (!id || node.closest("[data-node-id]")) continue;
        node.dataset.nodeId = id;
        node.setAttribute("tabindex", "0");
        node.setAttribute("role", "button");
        node.setAttribute("aria-label", node.textContent.trim().replace(/\s+/g, " ") || id);
      }
      if (panZoom) {
        // The diagram is shown at its natural size when it fits, otherwise scaled down to the width.
        const scale = Math.min(1, (el.clientWidth || width) / width);
        el.style.height = `${height ?? Math.round(Math.min(Math.max((natural * scale) / 0.94, 140), 560))}px`;
        view.removeAttribute("style");
        pz = svgPanZoom(view, { fit: true, center: true, minZoom: 0.4, maxZoom: 8, zoomScaleSensitivity: 0.35, dblClickZoomEnabled: false, mouseWheelZoomEnabled: false, controlIconsEnabled: false });
        settle();
        pz.setOnPan(() => (moved = true));
        pz.setOnZoom(() => (moved = true));
        el.insertAdjacentHTML("beforeend", `<div class="dg-controls"><button data-zoom="out" aria-label="Zoom out">−</button><button data-zoom="reset" aria-label="Reset view">⤢</button><button data-zoom="in" aria-label="Zoom in">+</button></div>`);
      }
      onRender?.(handle);
      return handle;
    },
    destroy() {
      live.delete(handle);
      observer.disconnect();
      pz?.destroy();
      pz = null;
      el.onclick = el.onkeydown = el.onpointerdown = el.onwheel = null;
    },
  };
  // Fits the diagram with a margin, never above its natural size.
  const settle = () => {
    pz.fit();
    pz.zoom(Math.min(0.94, 1 / pz.getSizes().realZoom));
    pz.center();
    moved = false;
  };
  const fit = () => {
    if (!pz) return;
    pz.resize();
    settle();
  };
  const pick = (event) => {
    const zoom = event.target.closest?.("[data-zoom]")?.dataset.zoom;
    if (zoom && event.type === "click") return zoom === "reset" ? fit() : zoom === "in" ? pz?.zoomIn() : pz?.zoomOut();
    const node = event.target.closest?.("[data-node-id]");
    if (!node || !onNodeClick) return;
    if (event.type === "keydown") {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
    } else if (down && Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 4) return; // a drag pans
    onNodeClick({ id: node.dataset.nodeId, text: node.getAttribute("aria-label"), element: node });
  };
  el.onpointerdown = (event) => (down = [event.clientX, event.clientY]);
  el.onclick = el.onkeydown = pick;
  // A plain wheel scrolls the page; pinch, or wheel with Ctrl or Cmd, zooms the diagram.
  el.onwheel = (event) => {
    if (!pz || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const box = el.getBoundingClientRect();
    pz.zoomAtPointBy(Math.exp(-event.deltaY * 0.01), { x: event.clientX - box.left, y: event.clientY - box.top });
  };
  let lastWidth = el.clientWidth;
  const observer = new ResizeObserver(() => {
    if (el.clientWidth === lastWidth) return;
    lastWidth = el.clientWidth;
    if (moved) pz?.resize();
    else fit();
  });
  observer.observe(el);
  live.add(handle);
  return handle.render();
}

// ---------------------------------------------------------------- Cytoscape

const ruler = new OffscreenCanvas(1, 1).getContext("2d");
function graphStyle() {
  const t = theme();
  const font = fonts().sans;
  // A node's `color` is a theme token name ("chart-2", "success") or any CSS colour.
  const colour = (ele) => {
    const value = ele.data("color");
    return value ? solid(/^[a-z]+(-[a-z0-9]+)*$/.test(value) && t[value] ? t[value] : toHex(value), t.background) : null;
  };
  const width = (ele) => {
    ruler.font = `500 12px ${font}`;
    return Math.max(56, Math.ceil(ruler.measureText(ele.data("label") ?? ele.id()).width) + 28);
  };
  const line = mix(t["muted-foreground"], t.background, 0.6);
  return [
    { selector: "node", style: {
      shape: "round-rectangle", width, height: 34, label: (ele) => ele.data("label") ?? ele.id(),
      "background-color": (ele) => (colour(ele) ? mix(colour(ele), t.background, 0.16) : t.card),
      "border-width": 1.5, "border-color": (ele) => colour(ele) ?? line,
      color: t.foreground, "font-family": font, "font-size": 12, "font-weight": 500, "text-valign": "center", "text-halign": "center",
      "overlay-opacity": 0, "transition-property": "border-color, background-color, opacity", "transition-duration": 120,
    } },
    { selector: "node:parent", style: {
      "background-color": mix(t.muted, t.background, 0.5), "border-color": t.border, "border-width": 1, "text-valign": "top", "text-margin-y": -6,
      color: t["muted-foreground"], "font-size": 11, padding: 16,
    } },
    { selector: "edge", style: {
      width: 1.5, "line-color": line, "target-arrow-color": line, "target-arrow-shape": "triangle", "arrow-scale": 0.9, "curve-style": "bezier",
      label: "data(label)", color: t["muted-foreground"], "font-family": font, "font-size": 10.5,
      "text-background-color": t.background, "text-background-opacity": 1, "text-background-padding": 3, "overlay-opacity": 0,
    } },
    { selector: "edge[!label]", style: { label: "" } },
    { selector: "node:selected", style: { "border-color": t.accent, "border-width": 2.5, "background-color": mix(t.accent, t.background, 0.18) } },
    { selector: "edge:selected", style: { "line-color": t.accent, "target-arrow-color": t.accent, width: 2.5 } },
    { selector: ".dim", style: { opacity: 0.25 } },
    { selector: "edge.lit", style: { "line-color": t.accent, "target-arrow-color": t.accent } },
  ];
}

/**
 * Creates a themed Cytoscape graph in `el` and returns the raw instance.
 * `nodes` are `{ id, label?, parent?, color? }` and `edges` `{ source, target, label? }` (or
 * Cytoscape element objects). `layout` is "LR" (default), "TB", or any Cytoscape layout object.
 * `onSelect(nodes, cy)` gets the data of the selected nodes. Other keys go to `cytoscape()`.
 */
export function graph(el, { nodes = [], edges = [], layout = "LR", onSelect, ...options } = {}) {
  if (!el.clientHeight) el.style.height = "380px";
  const wrap = (item, group) => (item.data ? { group, ...item } : { group, data: group === "edges" ? { id: `${item.source}->${item.target}`, ...item } : item });
  const cy = cytoscape({
    container: el,
    elements: [...nodes.map((n) => wrap(n, "nodes")), ...edges.map((e) => wrap(e, "edges"))],
    style: graphStyle(),
    layout: typeof layout === "string" ? { name: "dagre", rankDir: layout, nodeSep: 28, rankSep: 64, edgeSep: 12, padding: 16 } : layout,
    maxZoom: 3,
    minZoom: 0.2,
    // A plain wheel scrolls the page; pinch, or wheel with Ctrl or Cmd, zooms (handled below).
    userZoomingEnabled: false,
    ...options,
  });
  const wheel = (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const box = el.getBoundingClientRect();
    const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * Math.exp(-event.deltaY * 0.01)));
    cy.zoom({ level, renderedPosition: { x: event.clientX - box.left, y: event.clientY - box.top } });
  };
  el.addEventListener("wheel", wheel, { passive: false });
  if (onSelect) {
    let queued = false;
    cy.on("select unselect", "node", () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        onSelect(cy.nodes(":selected").map((node) => node.data()), cy);
      });
    });
  }
  const stopTheme = onThemeChange(() => cy.style().fromJson(graphStyle()).update());
  const observer = new ResizeObserver(() => cy.resize());
  observer.observe(el);
  cy.on("destroy", () => {
    stopTheme();
    observer.disconnect();
    el.removeEventListener("wheel", wheel);
  });
  return cy;
}
