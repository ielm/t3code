const PRODUCT_NAME = "Portal";
// Match "T3 Code" and German hyphenated compounds like "T3-Code-Server", while keeping
// external product names like "T3 Code for GitHub" intact.
const PRODUCT_NAME_PATTERN = /\bT3[ -]Code\b(?! for GitHub)/g;

export function rebrandProductCopy(text: string): string {
  return text.includes("T3 Code") || text.includes("T3-Code")
    ? text.replace(PRODUCT_NAME_PATTERN, PRODUCT_NAME)
    : text;
}

function rebrandCatalogValue(value: unknown): unknown {
  if (typeof value === "string") return rebrandProductCopy(value);
  if (Array.isArray(value)) return value.map(rebrandCatalogValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.t === "code" || "v" in record) return record;
    const next: Record<string, unknown> = {};
    if ("t" in record) {
      for (const [key, entry] of Object.entries(record)) {
        next[key] = key === "c" ? rebrandCatalogValue(entry) : entry;
      }
      return next;
    }
    for (const [key, entry] of Object.entries(record)) {
      next[key] = rebrandCatalogValue(entry);
    }
    return next;
  }
  return value;
}

export function rebrandCatalog(catalog: unknown): Record<string, unknown> {
  if (catalog === null || typeof catalog !== "object" || Array.isArray(catalog)) {
    return {};
  }
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(catalog as Record<string, unknown>)) {
    next[key] = rebrandCatalogValue(value);
  }
  return next;
}
