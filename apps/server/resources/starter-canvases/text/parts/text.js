// Markdown for canvases: marked parses, DOMPurify sanitises, prose.css styles.
//   import { markdown, renderMarkdown } from "./~lib/personal/text/parts/text.js";
import { Marked } from "./marked.esm.js";
import "./purify.min.js";

export { Marked, marked } from "./marked.esm.js";
/** The page-wide DOMPurify, for sanitising HTML that is not markdown. */
export const DOMPurify = globalThis.DOMPurify;

// A private instance, so these hooks never change what the page's own DOMPurify calls do.
const purify = DOMPurify(window);
const PLACEHOLDER = "https://canvas.invalid/";
const parse = (value) => {
  try {
    return new URL(String(value).trim(), PLACEHOLDER);
  } catch {
    return null;
  }
};
// A canvas has no network: only inline data, blobs and files of the canvas folder can load.
const isLocal = (value) => {
  const url = parse(value);
  if (!url) return false;
  if (url.protocol === "blob:") return true;
  if (url.protocol === "data:") return /^data:(image|audio|video|font)\//i.test(url.href);
  return url.href.startsWith(PLACEHOLDER);
};
// The host opens http(s) links for the user and drops everything else, so other links are dead.
const isOpenable = (value) => {
  if (String(value).trim().startsWith("#")) return true;
  const url = parse(value);
  return !!url && /^https?:$/.test(url.protocol) && !url.href.startsWith(PLACEHOLDER);
};

purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.nodeType !== 1) return;
  if (node.hasAttribute("href")) {
    if (node.localName === "a" && isOpenable(node.getAttribute("href"))) node.setAttribute("rel", "noopener noreferrer nofollow");
    else node.removeAttribute("href");
  }
  if (node.hasAttribute("src") && !isLocal(node.getAttribute("src"))) {
    if (node.localName === "img") {
      const note = document.createElement("span");
      note.className = "prose-blocked";
      note.textContent = node.getAttribute("alt") || "image";
      note.title = "Blocked: a canvas can only show data:, blob: and local images";
      node.replaceWith(note);
    } else node.removeAttribute("src");
  }
  // Task list boxes are the only inputs markdown makes; they stay read-only.
  if (node.localName === "input") {
    if (node.getAttribute("type") === "checkbox") node.setAttribute("disabled", "");
    else node.remove();
  }
});

const CONFIG = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "form", "button", "textarea", "select", "dialog", "audio", "video", "source", "track", "picture", "map", "area", "base", "link", "meta"],
  FORBID_ATTR: ["style", "srcset", "poster", "background", "ping", "action", "formaction", "autofocus"],
  // Prefixes id and name with "user-content-", so markdown cannot shadow the page's own elements.
  SANITIZE_NAMED_PROPS: true,
};

const plain = new Marked({ gfm: true });
const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Markdown to sanitised HTML, always through DOMPurify.
 * Options: `inline` (no wrapping <p>), `breaks` (newline is <br>), `highlight(code, language)`
 * returning HTML for a fenced block, for example the `highlight` export of the code library.
 */
export function markdown(source, { inline = false, breaks = false, highlight } = {}) {
  const md = highlight
    ? new Marked({
        gfm: true,
        renderer: {
          code({ text, lang }) {
            const language = (lang || "").trim().split(/\s+/)[0].replace(/[^\w+#.-]/g, "");
            let body;
            // A fence without a language stays plain: guessing colours shell output at random.
            try {
              if (language) body = highlight(text, language);
            } catch {}
            if (typeof body !== "string") body = escapeHtml(text);
            return `<pre><code class="hljs${language ? ` language-${language}` : ""}">${body}</code></pre>\n`;
          },
        },
      })
    : plain;
  const text = String(source ?? "");
  const html = inline ? md.parseInline(text, { breaks }) : md.parse(text, { breaks });
  return purify.sanitize(html, CONFIG);
}

/** Renders markdown into `el` and gives it the `prose` class. Returns `el`. */
export function renderMarkdown(el, source, options) {
  el.classList.add("prose");
  el.innerHTML = markdown(source, options);
  return el;
}

/** Sanitises HTML that did not come from markdown with the same rules. */
export const sanitize = (html) => purify.sanitize(String(html ?? ""), CONFIG);

// prose.css loads itself, unless the page already links it.
if (!document.querySelector('link[href$="text/parts/prose.css"]')) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./prose.css", import.meta.url).href;
  const loaded = new Promise((resolve) => {
    link.onload = link.onerror = resolve;
  });
  document.head.append(link);
  await loaded;
}
