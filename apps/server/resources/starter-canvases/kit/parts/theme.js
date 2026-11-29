// The app's theme, readable by libraries that need concrete colours.
//   import { token, tokens, palette, onThemeChange } from "./~lib/personal/kit/parts/theme.js";
// Theme variables can be any CSS colour (hex, oklch, color-mix). Canvas-drawn libraries compute
// from colours and break on anything but hex, so every value here is resolved to #rrggbb(aa).

const NAMES = ["background", "foreground", "muted", "muted-foreground", "card", "card-foreground", "popover",
  "popover-foreground", "secondary", "secondary-foreground", "border", "ring", "primary", "primary-foreground",
  "accent", "accent-foreground", "destructive", "warning", "success", "info",
  "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6"];

const probe = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
const hex = (n) => n.toString(16).padStart(2, "0");

/** Any CSS colour string as #rrggbb, or #rrggbbaa when it is translucent. */
export function toHex(color) {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  if (a === 0) return "#00000000";
  // Canvas stores premultiplied alpha; undo it for translucent colours.
  const un = (v) => (a === 255 ? v : Math.min(255, Math.round((v * 255) / a)));
  return `#${hex(un(r))}${hex(un(g))}${hex(un(b))}${a === 255 ? "" : hex(a)}`;
}

const raw = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** One theme colour as hex, for example token("chart-1") or token("muted-foreground"). */
export const token = (name) => toHex(raw(name) || "#888");
/** Every theme colour as hex, keyed by name. */
export const tokens = () => Object.fromEntries(NAMES.map((name) => [name, token(name)]));
/** The six chart colours in order. */
export const palette = () => [1, 2, 3, 4, 5, 6].map((i) => token(`chart-${i}`));
/** Fonts and radius, which are not colours. */
export const fonts = () => ({ sans: raw("font-sans") || "sans-serif", mono: raw("font-mono") || "monospace", radius: raw("radius") || "8px" });
/** True when the current background is dark. */
export const isDark = () => { const c = token("background"); return parseInt(c.slice(1, 3), 16) * 0.299 + parseInt(c.slice(3, 5), 16) * 0.587 + parseInt(c.slice(5, 7), 16) * 0.114 < 128; };

/** Calls back after the app changes theme or appearance. Returns a function that stops listening. */
export function onThemeChange(callback) {
  let last = JSON.stringify(tokens());
  const check = () => { const next = JSON.stringify(tokens()); if (next !== last) { last = next; callback(tokens()); } };
  const observer = new MutationObserver(check);
  // The app rewrites this one style element on a theme change. Watching all of <head> would also
  // fire on every stylesheet a library injects.
  const themeStyle = document.getElementById("t3-theme");
  if (themeStyle) observer.observe(themeStyle, { childList: true, characterData: true, subtree: true });
  else observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
  return () => observer.disconnect();
}
