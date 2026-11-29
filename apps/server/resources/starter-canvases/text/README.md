# text: markdown, sanitised and styled

Vendored, unmodified: marked 18.2.1 (`marked.esm.js`), DOMPurify 3.4.18 (`purify.min.js`). Glue: `text.js`, `prose.css`.

```js
import { markdown, renderMarkdown } from "./~lib/personal/text/parts/text.js";
```

- `markdown(source, { inline, breaks, highlight })` returns sanitised HTML. It always goes through DOMPurify.
- `renderMarkdown(el, source, options)` sets `el.innerHTML` and adds the `prose` class. Returns `el`.
- `sanitize(html)` applies the same rules to HTML that is not markdown.
- Also exported: `marked`, `Marked`, `DOMPurify`. Standard marked and DOMPurify APIs.
- `prose.css` loads itself on import. It styles anything inside `class="prose"`. No theme snippet is needed: it uses the app variables directly.

## Example

```html
<div id="out"></div>
<script type="module">
  import { renderMarkdown } from "./~lib/personal/text/parts/text.js";
  import { highlight } from "./~lib/personal/code/parts/code.js"; // optional
  renderMarkdown(document.getElementById("out"), "# Plan\n\n- [x] done\n- [ ] next\n\n```js\nlet a = 1;\n```", { highlight });
</script>
```

## What the sanitiser does, and the traps

- Links: only `http(s)` and `#fragment` keep their `href` (the app opens http(s) links for the user; nothing else can navigate in a canvas). They get `rel="noopener noreferrer nofollow"`. Do not add `target`.
- Images: only `data:`, `blob:` and relative URLs load, because a canvas has no network. A remote image becomes a small "image: alt" chip. Embed pictures as `data:` URLs or put the file in the canvas folder.
- Removed: scripts, event handlers, `style` attributes and `<style>`, iframes, SVG, forms and buttons, media elements. Task list checkboxes are kept and are always disabled.
- `id` and `name` in markdown HTML are prefixed with `user-content-`, so content cannot shadow the page's own ids. Marked 18 does not add ids to headings.
- Never put model or user text into `innerHTML` without `markdown()` or `sanitize()`.
- The module uses top-level `await` (for the stylesheet), so import it from `<script type="module">`.
- Code blocks are plain unless you pass `highlight(code, language)`; the code library's `highlight` fits. It is called only for fences that name a language.
- A markdown source kept in `<script type="text/plain">` must not contain `</script`.
