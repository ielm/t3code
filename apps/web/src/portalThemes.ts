import type {
  PortalThemeId,
  ThemeAppearance,
  ThemeDefinition,
  ThemeSummary,
} from "@t3tools/shared/themePalettes";

/** The syntax scopes each built-in Portal Shiki theme colors, in its order. */
export const PORTAL_SYNTAX_SCOPES = [
  "keyword",
  "string",
  "number",
  "comment",
  "function",
  "type",
  "variable",
  "constant",
  "operator",
  "punctuation",
  "property",
  "tag",
  "attribute",
  "regex",
  "escape",
  "heading",
  "emphasis",
  "link",
  "inserted",
  "deleted",
  "parameter",
] as const;

export type PortalSyntaxScope = (typeof PORTAL_SYNTAX_SCOPES)[number];
export type PortalThemeModes<T> = Readonly<Record<ThemeAppearance, T>>;

/** One mode's code colors: editor surfaces plus one color per syntax scope. */
export type PortalSyntaxTheme = Readonly<{
  background: string;
  foreground: string;
  lineNumber: string;
  lineHighlight: string;
  selection: string;
  insertedLine: string;
  removedLine: string;
  insertedWord: string;
  removedWord: string;
  scopes: Readonly<Record<PortalSyntaxScope, string>>;
}>;

/** The 16 ANSI colors as `#rrggbb`, the normal eight then the bright eight. */
export type PortalTerminalPalette = ReadonlyArray<string>;

/** A theme's index entry: what the picker draws and the boot splash paints before its colors load. */
export type PortalThemeSummary = ThemeSummary & Readonly<{ id: PortalThemeId }>;

/** A theme's own chunk: its full definition, syntax colors, and terminal palette for both modes. */
export type PortalThemeModule = Readonly<{
  theme: ThemeDefinition;
  syntax: PortalThemeModes<PortalSyntaxTheme>;
  terminal: PortalThemeModes<PortalTerminalPalette>;
}>;
export type PortalThemeModules = Readonly<Record<PortalThemeId, () => Promise<PortalThemeModule>>>;
