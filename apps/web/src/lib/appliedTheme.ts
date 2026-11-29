let appliedThemeId: string | null = null;

/** The theme last painted on the document; null for the stock theme or a preview draft. */
export function getAppliedThemeId(): string | null {
  return appliedThemeId;
}

export function setAppliedThemeId(themeId: string | null): void {
  appliedThemeId = themeId;
}
