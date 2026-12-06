export const CANVAS_URL_MIN_LIFE_MS = 60 * 60_000;
export const CANVAS_URL_RENEWAL_CHECK_MS = 60_000;

export function canvasClientOrigin(httpBaseUrl: string | null | undefined): string | null {
  if (!httpBaseUrl || !URL.canParse(httpBaseUrl)) return null;
  const { protocol, origin } = new URL(httpBaseUrl);
  return protocol === "http:" || protocol === "https:" ? origin : null;
}

export function resolveCanvasUrl(origin: string, path: string): string | null {
  if (!URL.canParse(path, origin)) return null;
  const url = new URL(path, origin);
  return url.origin === origin ? url.href : null;
}

export interface MintedCanvasUrl {
  readonly origin: string;
  readonly url: string;
  readonly expiresAt: number;
}

export function canvasUrlNeedsMint(
  minted: MintedCanvasUrl | null,
  origin: string,
  now: number,
): boolean {
  if (minted === null || minted.origin !== origin) return true;
  return !(minted.expiresAt - now > CANVAS_URL_MIN_LIFE_MS);
}

export function canvasUrlRenewalDelay(minted: MintedCanvasUrl, now: number): number | null {
  if (Number.isNaN(minted.expiresAt)) return null;
  const untilDue = minted.expiresAt - CANVAS_URL_MIN_LIFE_MS - now;
  return untilDue > 0
    ? Math.min(untilDue, CANVAS_URL_RENEWAL_CHECK_MS)
    : CANVAS_URL_RENEWAL_CHECK_MS;
}
