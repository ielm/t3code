# board: SortableJS 1.15.7 and a small kanban

```js
import { board, Sortable } from "./~lib/personal/board/parts/board.js";
```

- `board(el, { columns, cards, onMove, renderCard? })`
  - `columns`: `[{ id, title }]`. `cards`: `[{ id, column, title, text?, tag? }]`; array order is card order.
  - Cards move by drag, by the arrow keys while a card is focused, or by the menu button on each card.
  - `onMove({ id, from, to, index, cards })` runs after every move; `cards` is the complete new array, ready to store.
  - `renderCard(card)` may return a string (shown as text) or a DOM node to replace the default card body.
  - Returns `{ update({ columns?, cards? }), cards(), destroy(), sortables }`.
- `Sortable` is the library itself for anything that is not this board (standard SortableJS API). It is also the global `Sortable`.

Vendored in `parts/`: `Sortable.min.js` (45 KB), sortablejs 1.15.7, unmodified. Glue: `board.js`, `board.css`.

## Traps (measured in the sandbox)
- `board.js` loads `board.css` itself and waits for it (top-level await): import it from a `<script type="module">`.
- The board drags with `forceFallback: true` (pointer events, not native drag and drop). The dragged card is a clone moved to `<body>`,
  so style cards with `.board-card`, never `.board .board-card` or `#my-board .board-card`.
- `update()` ignores data equal to what is shown, so calling it from `canvas.onState` after your own `setState` neither re-renders nor drops focus.
- `canvas.setState({ cards })` replaces the whole array (arrays are not merged), which is what a reorder needs.
- Card and column ids are compared as strings; `onMove` hands back the column ids you passed in.
- Form `submit` fires in a canvas (call `event.preventDefault()` on submit, or wire `click` / `keydown` Enter).
- Give the board element a height (or a flex slot) if columns should scroll on their own; otherwise the page scrolls.

## Example
```html
<div id="board"></div>
<script type="module">
  import { board } from "./~lib/personal/board/parts/board.js";
  const columns = [{ id: "todo", title: "To do" }, { id: "doing", title: "In progress" }, { id: "done", title: "Done" }];
  const start = [{ id: "a", column: "todo", title: "Write the migration", tag: "db" }, { id: "b", column: "doing", title: "Review the retry logic" }];
  await canvas.ready;
  const view = board("#board", { columns, cards: canvas.state.cards ?? start, onMove: ({ cards }) => canvas.setState({ cards }) });
  canvas.onState((state) => view.update({ cards: state.cards ?? start }));
</script>
```
