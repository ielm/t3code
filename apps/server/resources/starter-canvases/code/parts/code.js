// Syntax highlighting and diffs for canvases: highlight.js, diff2html and jsdiff, in the app's theme.
//   import { highlight, diff, diffText } from "./~lib/personal/code/parts/code.js";
import hljs from "./highlight.min.js";
import "./diff.min.js";

const here = (file) => new URL(file, import.meta.url).href;
const load = (el) =>
  new Promise((resolve, reject) => {
    el.onload = resolve;
    el.onerror = () => reject(new Error(`code: could not load ${el.src || el.href}`));
    document.head.append(el);
  });
const pending = [];
if (!document.querySelector('link[href$="code/parts/code.css"]')) {
  pending.push(load(Object.assign(document.createElement("link"), { rel: "stylesheet", href: here("./code.css") })));
}
// diff2html's bundle assigns to `this`, so it only loads as a classic script, never as a module.
if (!window.Diff2HtmlUI) pending.push(load(Object.assign(document.createElement("script"), { src: here("./diff2html-ui-base.min.js") })));
await Promise.all(pending);

/** The vendored libraries themselves: standard highlight.js, jsdiff and Diff2HtmlUI APIs. */
export { hljs };
export const Diff = globalThis.Diff;
export const Diff2HtmlUI = window.Diff2HtmlUI;

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const toHtml = (code, language) => {
  if (!language) return hljs.highlightAuto(code).value;
  return hljs.getLanguage(language) ? hljs.highlight(code, { language, ignoreIllegals: true }).value : escapeHtml(code);
};

/**
 * Highlights code. Given a string it returns HTML; given an element (usually `<pre><code>`) it
 * highlights the element's text in place and returns the element. Without a language, or a
 * `language-…` class on the element, the language is guessed.
 */
export function highlight(target, language) {
  if (typeof target === "string") return toHtml(target, language);
  const named = language || /\blang(?:uage)?-([\w+#.-]+)/.exec(target.className)?.[1];
  target.innerHTML = toHtml(target.textContent, named);
  target.classList.add("hljs");
  return target;
}

const FILE_NAME = /^(?:.* (?:→|->) )?(.*)$/;
// Gives every code row data-file, data-side ("old" | "new"), data-line and data-line-id
// ("path:R12" for a line of the new file, "path:L12" for a removed line), the same ids in both layouts.
function addressLines(el) {
  for (const file of el.querySelectorAll(".d2h-file-wrapper")) {
    const name = FILE_NAME.exec(file.querySelector(".d2h-file-name")?.textContent.trim() ?? "")[1];
    const tag = (row, side, line) => {
      if (!line) return;
      Object.assign(row.dataset, { file: name, side, line, lineId: `${name}:${side === "old" ? "L" : "R"}${line}` });
    };
    const sides = file.querySelectorAll(".d2h-file-side-diff");
    if (sides.length === 2) {
      const [oldRows, newRows] = [...sides].map((side) => [...side.querySelectorAll("tbody tr")]);
      const number = (row) => row?.querySelector(".d2h-code-side-linenumber:not(.d2h-info)")?.textContent.trim();
      newRows.forEach((row, i) => {
        const line = number(row);
        tag(row, "new", line);
        // An unchanged line shows on both sides and is one line: both rows share the new-file id.
        const left = oldRows[i];
        if (!left) return;
        if (left.querySelector(".d2h-cntx")) tag(left, "new", line);
        else tag(left, "old", number(left));
      });
    } else {
      for (const row of file.querySelectorAll("tbody tr")) {
        const added = row.querySelector(".line-num2")?.textContent.trim();
        if (added) tag(row, "new", added);
        else tag(row, "old", row.querySelector(".line-num1")?.textContent.trim());
      }
    }
  }
}

/**
 * Renders a unified patch (git diff output) into `el`. Options: `sideBySide`, `onLineClick(line)`
 * with `{ id, file, side, line, text, row }`, and any Diff2HtmlUI option. Returns the Diff2HtmlUI.
 */
export function diff(el, unifiedPatch, { sideBySide = false, onLineClick, ...options } = {}) {
  const ui = new Diff2HtmlUI(
    el,
    unifiedPatch,
    {
      outputFormat: sideBySide ? "side-by-side" : "line-by-line",
      drawFileList: false,
      matching: "lines",
      highlight: true,
      fileContentToggle: false,
      stickyFileHeaders: false,
      ...options,
      // The light scheme reads the variables code.css maps to the theme; the others do not.
      colorScheme: "light",
    },
    hljs,
  );
  ui.draw();
  addressLines(el);
  el.onclick = el.onkeydown = null;
  el.classList.toggle("d2h-clickable", !!onLineClick);
  if (onLineClick) {
    for (const row of el.querySelectorAll("tr[data-line-id]")) row.tabIndex = 0;
    const pick = (event) => {
      const row = event.target.closest?.("tr[data-line-id]");
      if (!row || !el.contains(row)) return;
      if (event.type === "keydown") {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
      }
      const { lineId: id, file, side, line } = row.dataset;
      const text = row.querySelector(".d2h-code-line-ctn")?.textContent ?? "";
      onLineClick({ id, file, side, line: Number(line), text, row });
    };
    el.onclick = el.onkeydown = pick;
  }
  return ui;
}

/** Diffs two texts with jsdiff and renders the result. Options: `fileName`, `context`, plus those of `diff`. */
export function diffText(el, before, after, { fileName = "file", context = 3, ...options } = {}) {
  return diff(el, Diff.createTwoFilesPatch(fileName, fileName, before, after, "", "", { context }), options);
}

/** The rows of one line id inside `el` (two in a side-by-side diff when the line is unchanged). */
export const lineRows = (el, id) => [...el.querySelectorAll("tr[data-line-id]")].filter((row) => row.dataset.lineId === id);
