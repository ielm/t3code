# code: highlighted code and diffs

Vendored, unmodified: highlight.js 11.12.0 common build (`highlight.min.js`, ES module), diff2html 3.4.56 (`diff2html-ui-base.min.js`, `diff2html.min.css`), jsdiff 9.0.0 (`diff.min.js`). Glue: `code.js`, `code.css`.

```js
import { highlight, diff, diffText, lineRows } from "./~lib/personal/code/parts/code.js";
```

- `highlight(code, language?)` returns HTML for a string. `highlight(el, language?)` highlights an element in place (language from the argument or a `language-x` class) and returns it. No language means auto-detect; an unknown one leaves the text plain.
- `diff(el, unifiedPatch, { sideBySide, onLineClick, ...Diff2HtmlUI options })` renders `git diff` output. Returns the Diff2HtmlUI instance.
- `diffText(el, before, after, { fileName, context, ...same options })` makes the patch with jsdiff, then renders it. The file extension picks the language.
- Also exported: `hljs`, `Diff`, `Diff2HtmlUI`. Standard highlight.js, jsdiff and diff2html APIs.
- `code.css` and the diff2html script load themselves on import. No theme snippet is needed; light, dark and custom themes follow the app variables.

## Addressable lines

Every code row has `data-line-id="<file>:R<n>"` (line n of the new file) or `"<file>:L<n>"` (a removed line, numbered in the old file), plus `data-file`, `data-side` (`new` or `old`) and `data-line`. Ids are the same in the inline and side-by-side layouts. `onLineClick({ id, file, side, line, text, row })` fires on click and on Enter or Space. `lineRows(el, id)` returns the `<tr>` rows of one line; setting `data-marked` on a row highlights it.

## Example

```html
<pre><code class="language-ts" id="src">const answer: number = 42;</code></pre>
<div id="d"></div>
<script type="module">
  import { highlight, diffText } from "./~lib/personal/code/parts/code.js";
  highlight(document.getElementById("src"));
  diffText(document.getElementById("d"), "a = 1\nb = 2\n", "a = 1\nb = 3\n", {
    fileName: "config.toml",
    onLineClick: ({ id, row }) => { row.dataset.marked = ""; canvas.setState({ comments: { [id]: "check this" } }); },
  });
</script>
```

## Traps

- `diff2html-ui-base.min.js` cannot be imported as a module (it assigns to `this`); `code.js` loads it as a classic script. Import `code.js` from `<script type="module">`; it uses top-level `await`.
- Calling `diff` again on the same element replaces the diff and its rows, so re-apply marks afterwards.
- A row inserted under a line (for a comment thread) needs `<td colspan="2">` in the inline layout. Side by side has two tables per file, so mark the row instead or add a row to both.
- The base stylesheet pads every `td`; `code.css` resets that inside diffs. Do not style `td` globally with `!important`.
- Languages outside the common build (for example Dockerfile, Elixir, Zig) are not included and stay plain.
- A diff inside a scrolling element needs `position: relative` on that element: diff2html positions its line numbers absolutely, and they otherwise stay put while the code scrolls.
