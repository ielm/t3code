import { registerCustomTheme, type DiffsTheme } from "@pierre/diffs";
import { PORTAL_THEME_IDS, type ThemeAppearance } from "@t3tools/shared/themePalettes";

import type { PortalSyntaxScope, PortalSyntaxTheme } from "../portalThemes";
import { loadPortalTheme } from "./portalThemeLoader";

type ZedTheme = NonNullable<DiffsTheme["zed"]>;
type ZedSyntax = NonNullable<ZedTheme["style"]["syntax"]>;

export type PortalSyntaxThemeName = `portal:${string}:${ThemeAppearance}`;

export function portalSyntaxThemeName(
  themeId: string,
  appearance: ThemeAppearance,
): PortalSyntaxThemeName {
  return `portal:${themeId}:${appearance}`;
}

/**
 * The Highlights token names each scope colors, chosen so a token reads as its TextMate scope
 * would under the Shiki theme. Names left out inherit their parent's color or the foreground.
 */
const ZED_NAMES: Readonly<Record<PortalSyntaxScope, ReadonlyArray<string>>> = {
  keyword: ["keyword", "preproc"],
  string: ["string"],
  number: ["number"],
  comment: ["comment"],
  function: ["function"],
  type: ["type", "constructor", "enum"],
  variable: ["variable"],
  constant: ["constant", "boolean"],
  operator: ["operator", "keyword.operator"],
  punctuation: ["punctuation"],
  property: ["property"],
  tag: ["tag", "selector", "punctuation.bracket.html", "punctuation.bracket.jsx"],
  attribute: ["attribute", "selector.class", "selector.id", "selector.pseudo"],
  regex: ["string.regex"],
  escape: ["string.escape"],
  heading: ["title"],
  emphasis: ["emphasis", "emphasis.strong"],
  link: ["link_uri", "link_text"],
  inserted: ["diff.plus"],
  deleted: ["diff.minus"],
  parameter: ["variable.parameter"],
};

const ZED_FONTS: Readonly<Record<string, { font_style?: "italic"; font_weight?: 700 }>> = {
  comment: { font_style: "italic" },
  title: { font_weight: 700 },
  emphasis: { font_style: "italic" },
  "emphasis.strong": { font_weight: 700 },
};

/** The Zed theme Highlights reads for one built-in theme and mode. */
export function zedThemeOf(
  name: string,
  appearance: ThemeAppearance,
  syntax: PortalSyntaxTheme,
): ZedTheme {
  const zedSyntax: Record<string, ZedSyntax[string]> = {};
  for (const [scope, names] of Object.entries(ZED_NAMES) as Array<
    [PortalSyntaxScope, ReadonlyArray<string>]
  >) {
    for (const zedName of names) {
      zedSyntax[zedName] = { color: syntax.scopes[scope], ...ZED_FONTS[zedName] };
    }
  }
  return {
    name,
    appearance,
    style: {
      background: syntax.background,
      text: syntax.foreground,
      "editor.background": syntax.background,
      "editor.foreground": syntax.foreground,
      "editor.active_line.background": syntax.lineHighlight,
      players: [{ selection: syntax.selection }],
      created: syntax.scopes.inserted,
      deleted: syntax.scopes.deleted,
      syntax: zedSyntax,
    },
  };
}

// Themes resolve on the main thread and reach the diff workers already resolved. A theme's chunk
// is fetched the first time code asks for its colors, normally after the theme was painted from it.
for (const themeId of PORTAL_THEME_IDS) {
  for (const appearance of ["light", "dark"] as const) {
    const name = portalSyntaxThemeName(themeId, appearance);
    registerCustomTheme(
      name,
      async () => zedThemeOf(name, appearance, (await loadPortalTheme(themeId)).syntax[appearance]),
      "zed",
    );
  }
}
