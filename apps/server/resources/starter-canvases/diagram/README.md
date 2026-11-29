# diagram: Mermaid and Cytoscape

Vendored, unmodified: `@mermaid-js/tiny` 12.3.0 (`mermaid.tiny.js`, 2.9 MB, loaded on first use), Cytoscape.js 3.35.0 (`cytoscape.esm.min.mjs`), cytoscape-dagre 4.1.0 (`cytoscape-dagre.min.mjs`, includes dagre), `@dagrejs/dagre` 3.1.3 (`dagre.esm.js`, for layout without Cytoscape), svg-pan-zoom 3.6.2. Glue: `diagram.js`. Needs the `kit` library for theme colours.

```js
import { mermaid, graph } from "./~lib/personal/diagram/parts/diagram.js";
import dagre from "./~lib/personal/diagram/parts/dagre.esm.js"; // only for your own layouts
```

- `await mermaid(el, source, { onNodeClick, onRender, height, panZoom })` renders standard Mermaid syntax. It resolves to `{ el, svg, panZoom, nodes(), node(id), render(newSource?), destroy() }`.
  - `onNodeClick({ id, text, element })` fires on click and on Enter or Space. `id` is the id written in the source (`web` in `web[Web app]`, the participant name in a sequence diagram, the subgraph id for a cluster).
  - `onRender(handle)` runs after every render, including the one a theme change triggers. Set `data-selected` (accent outline) or `data-marked` (tinted fill) on `handle.node(id)` there, or they are lost on re-render.
- `graph(el, { nodes, edges, layout, onSelect, ...cytoscape options })` returns the raw Cytoscape instance. Nodes are `{ id, label?, parent?, color? }` where `color` is a token name such as `chart-2` or any CSS colour; edges are `{ source, target, label? }`. `layout` is `"LR"`, `"TB"` or a Cytoscape layout object. `onSelect(selectedNodeData[], cy)`. Classes `dim` and `lit` are styled for emphasis.
- Also exported: `cytoscape`, `svgPanZoom`, `loadMermaid()` (the Mermaid API object), `mermaidTheme()`. Standard Mermaid, Cytoscape.js, dagre and svg-pan-zoom APIs. No theme snippet is needed: both follow the app theme and update when it changes.

## Example

```html
<div id="m"></div><div id="g" style="height:300px"></div>
<script type="module">
  import { mermaid, graph } from "./~lib/personal/diagram/parts/diagram.js";
  await mermaid(document.getElementById("m"), "flowchart LR\n  api[API] --> db[(Database)]", {
    onNodeClick: ({ id }) => canvas.setState({ picked: id }),
  });
  graph(document.getElementById("g"), {
    nodes: [{ id: "a", label: "app" }, { id: "b", label: "lib", color: "chart-2" }],
    edges: [{ source: "a", target: "b" }],
    onSelect: (picked) => console.log(picked.map((n) => n.id)),
  });
</script>
```

## Traps

- The tiny build has no `mindmap` and no `architecture-beta` diagrams and no KaTeX (math stays as text). ZenUML is never included. The full Mermaid build is over the 5 MiB file cap.
- `mermaid.tiny.js` cannot be imported as a module; `diagram.js` loads it as a classic script. Import `diagram.js` from `<script type="module">`. Use `onNodeClick`, not Mermaid's `click ... call` syntax.
- Mermaid's SVG uses the class names `label`, `node`, `cluster`, `note`, `actor` and `edgeLabel`. A page rule for `.label` or `.node` restyles the diagram. Use other names.
- A plain wheel scrolls the page. Pinch, or wheel with Ctrl or Cmd, zooms; drag pans; the buttons reset. The same holds for `graph` (pass `userZoomingEnabled: true` for Cytoscape's default).
- The Cytoscape container needs a height; `graph` sets 380px when it has none. Mermaid errors reject the promise and show the message in `el`.
- Custom Mermaid colours (`style`, `classDef`, `themeVariables`) should be hex: Mermaid computes with colours and does not resolve `var()`.
