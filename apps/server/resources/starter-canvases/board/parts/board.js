// A small kanban on SortableJS 1.15.7. For anything else, use Sortable directly (it is exported).
//   import { board } from "./~lib/personal/board/parts/board.js";
import "./Sortable.min.js"; // UMD: defines the global

const Sortable = globalThis.Sortable;

// Loaded before any importer runs, ahead of the page's own styles so page rules still win.
const href = new URL("board.css", import.meta.url).href;
if (![...document.styleSheets].some((sheet) => sheet.href === href)) {
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
  const anchor = document.getElementById("t3-canvas-kit");
  if (anchor) anchor.after(link); else document.head.prepend(link);
  await new Promise((resolve) => { link.onload = link.onerror = resolve; });
}

const make = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};
const DOTS = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="3" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>';
let boards = 0;

/**
 * Renders columns [{ id, title }] and cards [{ id, column, title, text?, tag? }] (array order is
 * card order). Cards move by drag, by the arrow keys while a card is focused, or by the menu on
 * each card. Every move calls onMove({ id, from, to, index, cards }), `cards` being the new array.
 * Returns { update({ columns?, cards? }), cards(), destroy(), sortables }.
 */
export function board(el, { columns = [], cards = [], onMove, renderCard } = {}) {
  const root = typeof el === "string" ? document.querySelector(el) : el;
  const group = `board-${++boards}`;
  let model = cards.map((card) => ({ ...card }));
  let sortables = [];
  let menuFor = null;

  root.classList.add("board");
  const live = make("div", "board-live");
  live.setAttribute("aria-live", "polite");
  const menu = make("div", "board-menu");
  menu.popover = "auto";
  menu.setAttribute("role", "menu");

  const lists = () => [...root.querySelectorAll(".board-list")];
  const cardEl = (id) => lists().flatMap((list) => [...list.children]).find((node) => node.dataset.id === String(id));
  const titleOf = (id) => columns.find((column) => String(column.id) === String(id))?.title ?? id;

  function renderCardEl(card) {
    const node = make("article", "board-card");
    node.dataset.id = card.id;
    node.tabIndex = 0;
    node.setAttribute("role", "listitem");
    node.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown");
    const body = make("div", "board-card-body");
    const custom = renderCard?.(card);
    if (custom instanceof Node) body.append(custom);
    else if (typeof custom === "string") body.textContent = custom;
    else {
      body.append(make("div", "board-card-title", card.title ?? card.id));
      if (card.text) body.append(make("div", "board-card-text", card.text));
      if (card.tag) body.append(make("span", "board-card-tag", card.tag));
    }
    const move = make("button", "board-move");
    move.type = "button";
    move.innerHTML = DOTS;
    move.setAttribute("aria-label", `Move ${card.title ?? card.id}`);
    move.setAttribute("aria-haspopup", "menu");
    move.title = "Move (or focus the card and use the arrow keys)";
    node.append(body, move);
    return node;
  }

  function render() {
    const focused = document.activeElement?.closest?.(".board-card")?.dataset.id;
    sortables.forEach((sortable) => sortable.destroy());
    root.replaceChildren(live, menu);
    sortables = columns.map((column) => {
      const section = make("section", "board-column");
      const header = make("header");
      header.append(make("h3", "", column.title ?? column.id), make("span", "board-count"));
      const list = make("div", "board-list");
      list.dataset.column = column.id;
      list.setAttribute("role", "list");
      list.setAttribute("aria-label", column.title ?? column.id);
      list.append(...model.filter((card) => String(card.column) === String(column.id)).map(renderCardEl));
      section.append(header, list);
      root.append(section);
      return Sortable.create(list, {
        group,
        animation: 150,
        draggable: ".board-card",
        filter: ".board-move",
        preventOnFilter: false,
        ghostClass: "board-ghost",
        dragClass: "board-drag",
        // Pointer-driven drag instead of native drag and drop: it looks the same everywhere,
        // works with touch, and the dragged card is not clipped by a scrolling column.
        forceFallback: true,
        fallbackOnBody: true,
        fallbackTolerance: 4,
        onEnd: (event) => {
          if (event.from !== event.to || event.oldIndex !== event.newIndex) commit(event.item.dataset.id, event.from.dataset.column);
        },
      });
    });
    count();
    if (focused !== undefined) cardEl(focused)?.focus();
  }

  const count = () => lists().forEach((list) => { list.previousElementSibling.lastElementChild.textContent = list.children.length; });

  // The DOM is the order of record after a move, whether Sortable or the keyboard made it.
  function commit(id, from) {
    const byId = new Map(model.map((card) => [String(card.id), card]));
    model = lists().flatMap((list) => [...list.children].map((node) => ({ ...byId.get(node.dataset.id), column: columnId(list.dataset.column) })));
    count();
    const node = cardEl(id);
    const to = node.parentElement.dataset.column;
    const index = [...node.parentElement.children].indexOf(node);
    live.textContent = `Moved to ${titleOf(to)}, position ${index + 1} of ${node.parentElement.children.length}`;
    onMove?.({ id: byId.get(String(id)).id, from: columnId(from), to: columnId(to), index, cards: model.map((card) => ({ ...card })) });
  }
  // Data attributes are strings; hand back the caller's own column id.
  const columnId = (value) => columns.find((column) => String(column.id) === value)?.id ?? value;

  /** Moves a card by `dx` columns or `dy` places, or to the column `to`. False when it cannot move. */
  function step(id, { dx = 0, dy = 0, to } = {}) {
    const node = cardEl(id);
    const all = lists();
    const from = node.parentElement;
    if (dy) {
      const sibling = dy < 0 ? node.previousElementSibling : node.nextElementSibling;
      if (!sibling) return false;
      if (dy < 0) sibling.before(node); else sibling.after(node);
    } else {
      const target = to !== undefined ? all.find((list) => list.dataset.column === String(to)) : all[all.indexOf(from) + dx];
      if (!target || target === from) return false;
      target.append(node);
    }
    node.focus();
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
    commit(id, from.dataset.column);
    return true;
  }

  const KEYS = { ArrowLeft: { dx: -1 }, ArrowRight: { dx: 1 }, ArrowUp: { dy: -1 }, ArrowDown: { dy: 1 } };
  root.addEventListener("keydown", (event) => {
    const delta = KEYS[event.key];
    if (menu.contains(event.target)) {
      // Arrow keys walk the menu; the popover itself handles Escape.
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const items = [...menu.querySelectorAll("button:not(:disabled)")];
      items[(items.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      event.preventDefault();
    } else if (delta && event.target.classList.contains("board-card") && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      step(event.target.dataset.id, delta);
    }
  });

  root.addEventListener("click", (event) => {
    const trigger = event.target.closest(".board-move");
    const item = event.target.closest(".board-menu button");
    if (item) {
      const id = menuFor;
      menu.hidePopover();
      step(id, JSON.parse(item.dataset.move));
    } else if (trigger) {
      openMenu(trigger);
    }
  });

  function openMenu(trigger) {
    const node = trigger.closest(".board-card");
    const here = node.parentElement.dataset.column;
    const option = (label, move, disabled = false) => {
      const item = make("button", "", label);
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.dataset.move = JSON.stringify(move);
      item.disabled = disabled;
      return item;
    };
    menu.replaceChildren(
      ...columns.filter((column) => String(column.id) !== here).map((column) => option(`Move to ${column.title ?? column.id}`, { to: String(column.id) })),
      make("hr"),
      option("Move up", { dy: -1 }, !node.previousElementSibling),
      option("Move down", { dy: 1 }, !node.nextElementSibling),
    );
    menuFor = node.dataset.id;
    menu.showPopover();
    trigger.setAttribute("aria-expanded", "true");
    const at = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(at.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${at.bottom + 4 + menu.offsetHeight > innerHeight ? Math.max(8, at.top - menu.offsetHeight - 4) : at.bottom + 4}px`;
    menu.querySelector("button:not(:disabled)")?.focus();
  }
  menu.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    const trigger = root.querySelector('.board-move[aria-expanded="true"]');
    trigger?.removeAttribute("aria-expanded");
    if (menu.contains(document.activeElement)) trigger?.focus();
  });

  render();
  return {
    /** Re-renders from new data. Data equal to what is shown is ignored, so it is safe in canvas.onState. */
    update(next = {}) {
      const nextCards = (next.cards ?? model).map((card) => ({ ...card }));
      const nextColumns = next.columns ?? columns;
      if (JSON.stringify([nextColumns, nextCards]) === JSON.stringify([columns, model])) return;
      columns = nextColumns;
      model = nextCards;
      render();
    },
    cards: () => model.map((card) => ({ ...card })),
    destroy() {
      sortables.forEach((sortable) => sortable.destroy());
      root.replaceChildren();
      root.classList.remove("board");
    },
    get sortables() { return sortables; },
  };
}

export { Sortable };
