# kit: the core canvas library
Import from any canvas page at `./~lib/personal/kit/parts/<file>`. `index.html` here is a full working sample.

| File | Use | Names |
|---|---|---|
| `preact.js` | Preact 11.2.0 + htm 3.1.1 + @preact/signals 2.11.4, one ES module. Standard Preact, htm and signals API. No `preact/compat` (`memo`, `forwardRef`, `Suspense`). | `html`, `render`, `h`, `Fragment`, `createPortal`, `createContext`, every `use*` hook, `signal`, `computed`, `effect`, `batch`, `useSignal`, `useComputed` |
| `hooks.js` | Canvas hooks for Preact. | `useCanvasState()` → `[state, setState]`; `useCall(name, args, { every })` → `{ data, error, loading, refresh }`; `useThemeTokens()` → hex colours by name |
| `tailwind.js` + `tailwind-theme.js` | Tailwind 4.3.5 browser build and the app theme (`theme.css`). Standard Tailwind v4 classes. | classic scripts, no exports |
| `controls.css` | Native `dialog`, `[popover]`, `details`, `select`, checkbox, radio, range, `progress`, `meter` styled to the app. No JS. | plain elements, plus `role="tablist"`/`"tab"`/`"tabpanel"`, `role="menu"`/`"menuitem"`, `<input type="checkbox" role="switch">` |
| `theme.js` | Theme colours resolved to hex, for libraries that draw on a canvas. | `token`, `tokens`, `palette`, `fonts`, `isDark`, `toHex`, `onThemeChange` |
| `kit.js` | Current: `poll`, `ago`, `toast`, `pill`, `card`. Legacy, use Preact instead: `html`, `raw`, `render`, `table`, `esc`. | `kit.js`'s `html` builds an escaped string; Preact's `html` builds elements. They do not mix. Importing `kit.js` restyles `h1`/`h2` and body padding. |

```html
<script src="./~lib/personal/kit/parts/tailwind-theme.js"></script>
<script src="./~lib/personal/kit/parts/tailwind.js"></script>
<link rel="stylesheet" href="./~lib/personal/kit/parts/controls.css">
<div id="app"></div>
<script type="module">
  import { html, render } from "./~lib/personal/kit/parts/preact.js";
  import { useCanvasState, useCall } from "./~lib/personal/kit/parts/hooks.js";
  function App() {
    const [state, setState] = useCanvasState();
    const { data, error, loading, refresh } = useCall("status", undefined, { every: 5000 });
    return html`<div class="grid gap-3 rounded-lg border border-border bg-card p-4">
      <button onClick=${() => setState({ count: (state.count ?? 0) + 1 })}>Count ${state.count ?? 0}</button>
      <pre class="text-xs text-muted-foreground">${error ? error.message : JSON.stringify(data)}</pre>
    </div>`;
  }
  render(html`<${App} />`, document.getElementById("app"));
</script>
```
Theme classes: `bg-`/`text-`/`border-` + `background foreground card popover primary secondary muted accent destructive warning success info border input ring chart-1`…`chart-6` (most with `-foreground`; `accent`, `destructive`, `warning` with `-surface`), `rounded-sm|md|lg|xl`, `font-sans`, `font-mono`, `dark:`.

**Traps (measured):**
- Tailwind needs the two script tags above, `tailwind-theme.js` first. Never write `@import` in an inline `<style type="text/tailwindcss">`: the browser fetches it and logs an error. Your own `@theme`/`@utility` in such a style tag is fine.
- No Tailwind preflight: the app's base stylesheet already styles `button`, `input`, `h1`, `table`. A utility overrides it (`m-0`, `bg-primary`); what you do not set keeps the app look. `1rem` is 14px here, so sizes are 12.5% smaller than usual (`text-sm` is 12.25px).
- `accent` is the app's strong brand colour, not a subtle hover: use `bg-accent-surface` or `bg-muted` for hover. `*-foreground` of `destructive`, `warning`, `success`, `info` is coloured text for a `*-surface` or page background, not text for on top of the solid colour.
- Do not put `flex`, `grid` or `block` on a `<dialog>` or `[popover]` element: it shows while closed. Wrap the content. A popover opened by `<button popovertarget="id">` drops below that button. Opened from JS, pass `showPopover({ source: button })`.
- `useCall` is for `read` functions. Call a `change` function from a click handler with `canvas.call`. `loading` is true for the first call and `refresh()`, not for timer ticks.
- Form `submit` fires (Enter in a field works). `await canvas.send(...)` resolves to `{ok: true, delivery}` or `{ok: false, reason, message}` and never rejects; show the failure. `canvas.copy(text)` copies from a click or key press. A link with `download` and a `blob:` or `data:` URL saves a file.
- A function's own script: `"command": ["node", "$T3_CANVAS_DIR/functions/x.cjs"]`.
- In htm, close a component with `<//>` and write `class`, not `className`.
