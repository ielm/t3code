const PRODUCT_NAME = "Portal";
const CONNECT_NAME = "Portal Connect";
// Match "T3 Code", "T3 Connect", "T3 Account", "T3 account", and "T3 server"
// (including German hyphenated compounds like "T3-Code-Server"), while keeping
// external product names like "T3 Code for GitHub" and lowercase CLI commands intact.
const PRODUCT_NAME_PATTERN = /\bT3[ -]Code\b(?! for GitHub)/g;
const CONNECT_NAME_PATTERN = /\bT3[ -]Connect\b/g;
const ACCOUNT_NAME_PATTERN = /\bT3[ -]Account\b/g;
const ACCOUNT_LOWER_PATTERN = /\bT3 account\b/g;
const SERVER_NAME_PATTERN = /\bT3 server\b/g;

export function rebrandProductCopy(text: string): string {
  if (!text.includes("T3 ") && !text.includes("T3-")) {
    return text;
  }
  return text
    .replace(PRODUCT_NAME_PATTERN, PRODUCT_NAME)
    .replace(CONNECT_NAME_PATTERN, CONNECT_NAME)
    .replace(ACCOUNT_NAME_PATTERN, "Portal Account")
    .replace(ACCOUNT_LOWER_PATTERN, "Portal account")
    .replace(SERVER_NAME_PATTERN, "Portal server");
}

function containsRebrandableText(value: unknown): boolean {
  if (typeof value === "string") return rebrandProductCopy(value) !== value;
  if (Array.isArray(value)) return value.some(containsRebrandableText);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.t === "code" || "v" in record) return false;
    if ("t" in record) return containsRebrandableText(record.c);
    return Object.values(record).some(containsRebrandableText);
  }
  return false;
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

export function rebrandEnglishOverrides(catalog: unknown): Record<string, unknown> {
  if (catalog === null || typeof catalog !== "object" || Array.isArray(catalog)) {
    return {};
  }
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(catalog as Record<string, unknown>)) {
    if (containsRebrandableText(value)) {
      next[key] = rebrandCatalogValue(value);
    }
  }
  return next;
}
