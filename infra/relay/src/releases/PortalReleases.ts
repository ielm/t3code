import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { relayResourceNameForStage } from "../deploymentConfig.ts";

const VALID_RELEASE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;
const DOWNLOAD_LINK_TTL_SECONDS = 10 * 60;
export const LATEST_DOWNLOADS_MANIFEST_KEY = "latest-downloads.json";

export interface PortalReleaseObjectMeta {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly contentType?: string | undefined;
  readonly uploaded?: string | undefined;
}

export interface PortalReleaseObjectBody extends PortalReleaseObjectMeta {
  readonly readable: ReadableStream<Uint8Array>;
}

export interface PortalReleaseByteRange {
  readonly offset: number;
  readonly length: number;
}

export interface PortalReleaseUploadedPart {
  readonly partNumber: number;
  readonly etag: string;
}

export class PortalReleaseStoreError extends Schema.TaggedError<PortalReleaseStoreError>()(
  "PortalReleaseStoreError",
  {
    operation: Schema.String,
    key: Schema.optionalKey(Schema.String),
    cause: Schema.Defect(),
  },
) {}

export class PortalReleasesStore extends Context.Service<
  PortalReleasesStore,
  {
    readonly head: (
      key: string,
    ) => Effect.Effect<PortalReleaseObjectMeta | null, PortalReleaseStoreError>;
    readonly get: (
      key: string,
      range?: PortalReleaseByteRange,
    ) => Effect.Effect<PortalReleaseObjectBody | null, PortalReleaseStoreError>;
    readonly getText: (key: string) => Effect.Effect<string | null, PortalReleaseStoreError>;
    readonly put: (
      key: string,
      body: Uint8Array,
      contentType: string,
    ) => Effect.Effect<PortalReleaseObjectMeta, PortalReleaseStoreError>;
    readonly delete: (key: string) => Effect.Effect<void, PortalReleaseStoreError>;
    readonly list: () => Effect.Effect<
      ReadonlyArray<PortalReleaseObjectMeta>,
      PortalReleaseStoreError
    >;
    readonly createMultipartUpload: (
      key: string,
      contentType: string,
    ) => Effect.Effect<
      { readonly key: string; readonly uploadId: string },
      PortalReleaseStoreError
    >;
    readonly uploadMultipartPart: (
      key: string,
      uploadId: string,
      partNumber: number,
      body: Uint8Array,
    ) => Effect.Effect<PortalReleaseUploadedPart, PortalReleaseStoreError>;
    readonly completeMultipartUpload: (
      key: string,
      uploadId: string,
      parts: ReadonlyArray<PortalReleaseUploadedPart>,
    ) => Effect.Effect<PortalReleaseObjectMeta, PortalReleaseStoreError>;
    readonly abortMultipartUpload: (
      key: string,
      uploadId: string,
    ) => Effect.Effect<void, PortalReleaseStoreError>;
  }
>()("t3code-relay/releases/PortalReleases/PortalReleasesStore") {}

export class PortalReleasesRuntimeConfig extends Context.Service<
  PortalReleasesRuntimeConfig,
  {
    readonly publicOrigin: string;
    readonly signingSecret: Redacted.Redacted<string>;
    readonly feedToken?: Redacted.Redacted<string> | undefined;
    readonly adminSecret?: Redacted.Redacted<string> | undefined;
    readonly verifyClerkToken: (token: string) => Effect.Effect<boolean>;
  }
>()("t3code-relay/releases/PortalReleases/PortalReleasesRuntimeConfig") {}

const LatestDownloadEntrySchema = Schema.Struct({
  arch: Schema.String,
  label: Schema.String,
  filename: Schema.String,
  size: Schema.Number,
});

export const LatestDownloadsManifestSchema = Schema.Struct({
  version: Schema.String,
  releaseDate: Schema.String,
  releaseNotes: Schema.optionalKey(Schema.String),
  downloads: Schema.Array(LatestDownloadEntrySchema),
});

export type LatestDownloadsManifest = typeof LatestDownloadsManifestSchema.Type;

const decodeLatestDownloadsManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LatestDownloadsManifestSchema),
);

const CreateMultipartBodySchema = Schema.Struct({
  key: Schema.String,
  contentType: Schema.optionalKey(Schema.String),
});

const CompleteMultipartBodySchema = Schema.Struct({
  key: Schema.String,
  uploadId: Schema.String,
  parts: Schema.Array(
    Schema.Struct({
      partNumber: Schema.Int,
      etag: Schema.String,
    }),
  ),
});

const AbortMultipartBodySchema = Schema.Struct({
  key: Schema.String,
  uploadId: Schema.String,
});

const isPortalReleasesEnabled = Effect.gen(function* () {
  const explicit = yield* Config.option(Config.Boolean("PORTAL_RELEASES_ENABLED"));
  if (Option.isSome(explicit)) {
    return explicit.value;
  }
  const token = yield* Config.option(Config.String("PORTAL_RELEASES_FEED_TOKEN"));
  return Option.isSome(token) && token.value.trim().length > 0;
}).pipe(Effect.orDie);

export const portalReleasesBucketName = (stage: string) =>
  relayResourceNameForStage("portal-releases", stage);

export const PortalReleasesBucket = Effect.gen(function* () {
  if (!(yield* isPortalReleasesEnabled)) {
    return null;
  }
  const { stage } = yield* Alchemy.Stack;
  return yield* Cloudflare.R2.Bucket("PortalReleasesBucket", {
    name: portalReleasesBucketName(stage),
    forceDestroy: stage !== "prod",
  });
});

export function isValidReleaseFilename(value: string): boolean {
  return VALID_RELEASE_FILENAME.test(value) && !value.includes("..");
}

export function isRelayReleasePath(url: string): boolean {
  const path = url.replace(/^https?:\/\/[^/]+/u, "").split(/[?#;]/u, 1)[0] ?? "";
  return /^\/v1\/releases(?:\/|$)/iu.test(path);
}

export function redactRelayReleaseUrl(url: string): string {
  const queryIndex = url.indexOf("?");
  if (queryIndex === -1) return url;
  const path = url.slice(0, queryIndex);
  try {
    const parsed = new URL(url, "http://relay.local");
    if (parsed.searchParams.has("sig")) {
      parsed.searchParams.set("sig", "redacted");
    }
    if (parsed.searchParams.has("uploadId")) {
      parsed.searchParams.set("uploadId", "redacted");
    }
    const query = parsed.searchParams.toString();
    return query ? `${path}?${query}` : path;
  } catch {
    return path;
  }
}

export function inferReleaseContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "text/yaml; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (lower.endsWith(".blockmap")) return "application/octet-stream";
  if (lower.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  return "application/octet-stream";
}

function cacheControlForReleaseFile(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".yml") || lower.endsWith(".yaml") || lower.endsWith(".json")) {
    return "private, no-cache";
  }
  return "private, max-age=31536000, immutable";
}

export function parseByteRangeHeader(
  header: string | undefined,
  totalSize: number,
):
  | { readonly kind: "none" }
  | { readonly kind: "invalid" }
  | { readonly kind: "range"; readonly start: number; readonly end: number } {
  if (!header) return { kind: "none" };
  const match = header.trim().match(/^bytes=(\d*)-(\d*)$/u);
  if (!match) return { kind: "invalid" };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: "invalid" };
  if (totalSize <= 0) return { kind: "invalid" };

  if (!rawStart && rawEnd) {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { kind: "invalid" };
    const start = Math.max(0, totalSize - suffix);
    return { kind: "range", start, end: totalSize - 1 };
  }

  const start = Number.parseInt(rawStart!, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return { kind: "invalid" };
  }
  const parsedEnd = rawEnd ? Number.parseInt(rawEnd, 10) : totalSize - 1;
  if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
    return { kind: "invalid" };
  }
  return { kind: "range", start, end: Math.min(parsedEnd, totalSize - 1) };
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(sig), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function constantTimeEqual(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const a = new Uint8Array(leftDigest);
  const b = new Uint8Array(rightDigest);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function signDownloadUrl(
  publicOrigin: string,
  secret: string,
  filename: string,
  expiresAtEpochSec: number,
): Effect.Effect<string> {
  return Effect.promise(async () => {
    const sig = await hmacSha256Hex(secret, `${filename}:${expiresAtEpochSec}`);
    const origin = publicOrigin.replace(/\/+$/u, "");
    return `${origin}/v1/releases/download/${encodeURIComponent(filename)}?exp=${expiresAtEpochSec}&sig=${sig}`;
  });
}

function verifyDownloadSignature(
  secret: string,
  filename: string,
  expParam: string | null,
  sigParam: string | null,
  nowEpochSec: number,
): Effect.Effect<boolean> {
  if (!expParam || !sigParam || !/^\d+$/u.test(expParam) || !/^[0-9a-f]{64}$/u.test(sigParam)) {
    return Effect.succeed(false);
  }
  const expiresAt = Number.parseInt(expParam, 10);
  if (!Number.isFinite(expiresAt) || expiresAt < nowEpochSec) {
    return Effect.succeed(false);
  }
  return Effect.promise(async () => {
    const expected = await hmacSha256Hex(secret, `${filename}:${expiresAt}`);
    return constantTimeEqual(expected, sigParam);
  });
}

function readBearerToken(request: HttpServerRequest.HttpServerRequest): string | null {
  const auth = request.headers.authorization;
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(\S+)$/iu);
  return match?.[1]?.trim() || null;
}

function readFilenameParam(request: HttpServerRequest.HttpServerRequest): string | null {
  const url = new URL(request.url, "http://relay.local");
  const lastSegment = url.pathname.split("/").at(-1);
  if (!lastSegment) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(lastSegment);
  } catch {
    return null;
  }
  return isValidReleaseFilename(decoded) ? decoded : null;
}

function jsonError(status: number, error: string) {
  return HttpServerResponse.jsonUnsafe({ error }, { status });
}

const authorizeAdmin = Effect.fn("relay.releases.authorizeAdmin")(function* (
  request: HttpServerRequest.HttpServerRequest,
) {
  const config = yield* PortalReleasesRuntimeConfig;
  if (!config.adminSecret) return false;
  const token = readBearerToken(request);
  if (!token) return false;
  return yield* Effect.promise(() => constantTimeEqual(token, Redacted.value(config.adminSecret!)));
});

const authorizeFeedRequest = Effect.fn("relay.releases.authorizeFeedRequest")(function* (
  request: HttpServerRequest.HttpServerRequest,
) {
  const config = yield* PortalReleasesRuntimeConfig;
  const token = readBearerToken(request);
  if (!token) return false;
  if (config.feedToken) {
    const matchesFeedToken = yield* Effect.promise(() =>
      constantTimeEqual(token, Redacted.value(config.feedToken!)),
    );
    if (matchesFeedToken) return true;
  }
  return yield* config.verifyClerkToken(token);
});

const serveReleaseObject = Effect.fn("relay.releases.serveObject")(function* (options: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly filename: string;
  readonly headOnly: boolean;
  readonly asAttachment: boolean;
}) {
  const store = yield* PortalReleasesStore;
  const meta = yield* store.head(options.filename);
  if (meta === null) {
    return jsonError(404, "release_asset_not_found");
  }

  const parsedRange = parseByteRangeHeader(options.request.headers.range, meta.size);
  if (parsedRange.kind === "invalid") {
    return HttpServerResponse.empty({
      status: 416,
      headers: { "content-range": `bytes */${meta.size}` },
    });
  }

  const contentType = meta.contentType || inferReleaseContentType(options.filename);
  const headers = new Headers({
    "content-type": contentType,
    "accept-ranges": "bytes",
    "cache-control": cacheControlForReleaseFile(options.filename),
    etag: meta.etag,
  });
  if (options.asAttachment) {
    headers.set("content-disposition", `attachment; filename="${options.filename}"`);
  }

  if (options.headOnly) {
    if (parsedRange.kind === "range") {
      const length = parsedRange.end - parsedRange.start + 1;
      headers.set("content-length", String(length));
      headers.set("content-range", `bytes ${parsedRange.start}-${parsedRange.end}/${meta.size}`);
      return HttpServerResponse.raw(new Response(null, { status: 206, headers }), { status: 206 });
    }
    headers.set("content-length", String(meta.size));
    return HttpServerResponse.raw(new Response(null, { status: 200, headers }), { status: 200 });
  }

  if (parsedRange.kind === "range") {
    const length = parsedRange.end - parsedRange.start + 1;
    const object = yield* store.get(options.filename, { offset: parsedRange.start, length });
    if (object === null) {
      return jsonError(404, "release_asset_not_found");
    }
    headers.set("content-length", String(length));
    headers.set("content-range", `bytes ${parsedRange.start}-${parsedRange.end}/${meta.size}`);
    return HttpServerResponse.raw(new Response(object.readable, { status: 206, headers }), {
      status: 206,
    });
  }

  const object = yield* store.get(options.filename);
  if (object === null) {
    return jsonError(404, "release_asset_not_found");
  }
  headers.set("content-length", String(meta.size));
  return HttpServerResponse.raw(new Response(object.readable, { status: 200, headers }), {
    status: 200,
  });
});

const handleFeed = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return HttpServerResponse.jsonUnsafe(
      { error: "method_not_allowed" },
      { status: 405, headers: { allow: "GET, HEAD" } },
    );
  }
  if (!(yield* authorizeFeedRequest(request))) {
    return jsonError(401, "unauthorized");
  }
  const filename = readFilenameParam(request);
  if (!filename) {
    return jsonError(400, "invalid_release_filename");
  }
  return yield* serveReleaseObject({
    request,
    filename,
    headOnly: request.method === "HEAD",
    asAttachment: false,
  });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_storage_error")));

const handleSignedDownload = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return HttpServerResponse.jsonUnsafe(
      { error: "method_not_allowed" },
      { status: 405, headers: { allow: "GET, HEAD" } },
    );
  }
  const config = yield* PortalReleasesRuntimeConfig;
  const filename = readFilenameParam(request);
  if (!filename) {
    return jsonError(400, "invalid_release_filename");
  }
  const url = new URL(request.url, "http://relay.local");
  const nowEpochSec = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
  const valid = yield* verifyDownloadSignature(
    Redacted.value(config.signingSecret),
    filename,
    url.searchParams.get("exp"),
    url.searchParams.get("sig"),
    nowEpochSec,
  );
  if (!valid) {
    return jsonError(403, "invalid_or_expired_download_link");
  }
  return yield* serveReleaseObject({
    request,
    filename,
    headOnly: request.method === "HEAD",
    asAttachment: true,
  });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_storage_error")));

const handleDownloadLinks = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* PortalReleasesRuntimeConfig;
  const store = yield* PortalReleasesStore;
  const token = readBearerToken(request);
  if (!token) {
    return jsonError(401, "unauthorized");
  }
  const verified = yield* config.verifyClerkToken(token);
  if (!verified) {
    return jsonError(401, "unauthorized");
  }

  const rawManifest = yield* store.getText(LATEST_DOWNLOADS_MANIFEST_KEY);
  if (rawManifest === null) {
    return jsonError(404, "no_releases_published");
  }
  const manifest = yield* decodeLatestDownloadsManifest(rawManifest);
  const expiresAtEpochSec =
    Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000) + DOWNLOAD_LINK_TTL_SECONDS;
  const secret = Redacted.value(config.signingSecret);
  const downloads = yield* Effect.forEach(manifest.downloads, (entry) =>
    signDownloadUrl(config.publicOrigin, secret, entry.filename, expiresAtEpochSec).pipe(
      Effect.map((url) => ({
        arch: entry.arch,
        label: entry.label,
        filename: entry.filename,
        size: entry.size,
        url,
      })),
    ),
  );
  return HttpServerResponse.jsonUnsafe({
    version: manifest.version,
    releaseDate: manifest.releaseDate,
    ...(manifest.releaseNotes !== undefined ? { releaseNotes: manifest.releaseNotes } : {}),
    expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAtEpochSec * 1000)),
    downloads,
  });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_manifest_unavailable")));

const handleAdminListObjects = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const store = yield* PortalReleasesStore;
  const objects = yield* store.list();
  return HttpServerResponse.jsonUnsafe({ objects });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_storage_error")));

const handleAdminPutObject = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const filename = readFilenameParam(request);
  if (!filename) {
    return jsonError(400, "invalid_release_filename");
  }
  const body = new Uint8Array(yield* request.arrayBuffer);
  const contentType = request.headers["content-type"] || inferReleaseContentType(filename);
  const store = yield* PortalReleasesStore;
  const saved = yield* store.put(filename, body, contentType);
  return HttpServerResponse.jsonUnsafe({
    ok: true,
    key: saved.key,
    size: saved.size,
    etag: saved.etag,
  });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_storage_error")));

const handleAdminDeleteObject = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const filename = readFilenameParam(request);
  if (!filename) {
    return jsonError(400, "invalid_release_filename");
  }
  const store = yield* PortalReleasesStore;
  yield* store.delete(filename);
  return HttpServerResponse.jsonUnsafe({ ok: true, key: filename });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "release_storage_error")));

const handleAdminCreateMultipart = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const parsed = yield* HttpServerRequest.schemaBodyJson(CreateMultipartBodySchema);
  if (!isValidReleaseFilename(parsed.key)) {
    return jsonError(400, "invalid_release_filename");
  }
  const store = yield* PortalReleasesStore;
  const upload = yield* store.createMultipartUpload(
    parsed.key,
    parsed.contentType || inferReleaseContentType(parsed.key),
  );
  return HttpServerResponse.jsonUnsafe(upload);
}).pipe(Effect.orElseSucceed(() => jsonError(400, "invalid_multipart_request")));

const handleAdminUploadMultipartPart = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const url = new URL(request.url, "http://relay.local");
  const key = url.searchParams.get("key") ?? "";
  const uploadId = url.searchParams.get("uploadId") ?? "";
  const partNumber = Number.parseInt(url.searchParams.get("partNumber") ?? "", 10);
  if (
    !isValidReleaseFilename(key) ||
    !uploadId ||
    !Number.isInteger(partNumber) ||
    partNumber < 1
  ) {
    return jsonError(400, "invalid_multipart_part_params");
  }
  const body = new Uint8Array(yield* request.arrayBuffer);
  const store = yield* PortalReleasesStore;
  const uploaded = yield* store.uploadMultipartPart(key, uploadId, partNumber, body);
  return HttpServerResponse.jsonUnsafe(uploaded);
}).pipe(Effect.orElseSucceed(() => jsonError(500, "multipart_part_upload_failed")));

const handleAdminCompleteMultipart = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const parsed = yield* HttpServerRequest.schemaBodyJson(CompleteMultipartBodySchema);
  if (!isValidReleaseFilename(parsed.key) || !parsed.uploadId || parsed.parts.length === 0) {
    return jsonError(400, "invalid_multipart_complete_request");
  }
  const store = yield* PortalReleasesStore;
  const completed = yield* store.completeMultipartUpload(parsed.key, parsed.uploadId, parsed.parts);
  return HttpServerResponse.jsonUnsafe({
    ok: true,
    key: completed.key,
    size: completed.size,
    etag: completed.etag,
  });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "multipart_complete_failed")));

const handleAdminAbortMultipart = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* authorizeAdmin(request))) {
    return jsonError(401, "unauthorized");
  }
  const parsed = yield* HttpServerRequest.schemaBodyJson(AbortMultipartBodySchema);
  if (!isValidReleaseFilename(parsed.key) || !parsed.uploadId) {
    return jsonError(400, "invalid_multipart_abort_request");
  }
  const store = yield* PortalReleasesStore;
  yield* store.abortMultipartUpload(parsed.key, parsed.uploadId);
  return HttpServerResponse.jsonUnsafe({ ok: true });
}).pipe(Effect.orElseSucceed(() => jsonError(500, "multipart_abort_failed")));

// Effect's HttpRouter dispatches HEAD requests to matching GET routes; handlers inspect `request.method`.
// Capture store + runtime config when building the route layer so request fibers always receive them.
export const layerPortalReleasesRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const store = yield* PortalReleasesStore;
    const config = yield* PortalReleasesRuntimeConfig;
    const provide = <A, E, R>(
      effect: Effect.Effect<A, E, R | PortalReleasesStore | PortalReleasesRuntimeConfig>,
    ) =>
      effect.pipe(
        Effect.provideService(PortalReleasesStore, store),
        Effect.provideService(PortalReleasesRuntimeConfig, config),
      );
    return Layer.mergeAll(
      HttpRouter.add("*", "/v1/releases/feed/:filename", provide(handleFeed)),
      HttpRouter.add("POST", "/v1/releases/download-links", provide(handleDownloadLinks)),
      HttpRouter.add("*", "/v1/releases/download/:filename", provide(handleSignedDownload)),
      HttpRouter.add("GET", "/v1/releases/admin/objects", provide(handleAdminListObjects)),
      HttpRouter.add("PUT", "/v1/releases/admin/objects/:filename", provide(handleAdminPutObject)),
      HttpRouter.add(
        "DELETE",
        "/v1/releases/admin/objects/:filename",
        provide(handleAdminDeleteObject),
      ),
      HttpRouter.add(
        "POST",
        "/v1/releases/admin/multipart/create",
        provide(handleAdminCreateMultipart),
      ),
      HttpRouter.add(
        "PUT",
        "/v1/releases/admin/multipart/part",
        provide(handleAdminUploadMultipartPart),
      ),
      HttpRouter.add(
        "POST",
        "/v1/releases/admin/multipart/complete",
        provide(handleAdminCompleteMultipart),
      ),
      HttpRouter.add(
        "POST",
        "/v1/releases/admin/multipart/abort",
        provide(handleAdminAbortMultipart),
      ),
    );
  }),
);

export function makeCloudflareR2ReleasesStore(
  bucket: Cloudflare.R2.ReadWriteBucketClient,
  runtimeContext: Alchemy.RuntimeContext["Service"],
): PortalReleasesStore["Service"] {
  const provide = <A>(
    effect: Effect.Effect<A, Cloudflare.R2.R2Error, Alchemy.RuntimeContext>,
    operation: string,
    key?: string,
  ) =>
    effect.pipe(
      Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
      Effect.mapError(
        (cause) =>
          new PortalReleaseStoreError({
            operation,
            ...(key !== undefined ? { key } : {}),
            cause,
          }),
      ),
    );

  const toMeta = (object: Cloudflare.R2.R2Object): PortalReleaseObjectMeta => ({
    key: object.key,
    size: object.size,
    etag: object.httpEtag,
    ...(object.httpMetadata?.contentType ? { contentType: object.httpMetadata.contentType } : {}),
    uploaded: object.uploaded.toISOString(),
  });

  return PortalReleasesStore.of({
    head: Effect.fn("PortalReleasesStore.head")((key) =>
      provide(bucket.head(key), "head", key).pipe(
        Effect.map((object) => (object === null ? null : toMeta(object))),
      ),
    ),
    get: Effect.fn("PortalReleasesStore.get")((key, range) =>
      provide(bucket.get(key, range ? { range } : undefined), "get", key).pipe(
        Effect.flatMap((object) => {
          if (object === null) return Effect.succeed(null);
          if (!object.readable) {
            return Effect.fail(
              new PortalReleaseStoreError({
                operation: "get",
                key,
                cause: new Error("R2 object body missing readable stream."),
              }),
            );
          }
          return Effect.succeed({
            ...toMeta(object),
            readable: object.readable,
          });
        }),
      ),
    ),
    getText: Effect.fn("PortalReleasesStore.getText")((key) =>
      provide(bucket.get(key), "getText", key).pipe(
        Effect.flatMap((object) =>
          object === null
            ? Effect.succeed(null)
            : object.text().pipe(
                Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
                Effect.mapError(
                  (cause) => new PortalReleaseStoreError({ operation: "getText", key, cause }),
                ),
              ),
        ),
      ),
    ),
    put: Effect.fn("PortalReleasesStore.put")((key, body, contentType) =>
      provide(bucket.put(key, body, { httpMetadata: { contentType } }), "put", key).pipe(
        Effect.map(toMeta),
      ),
    ),
    delete: Effect.fn("PortalReleasesStore.delete")((key) =>
      provide(bucket.delete(key), "delete", key),
    ),
    list: Effect.fn("PortalReleasesStore.list")(function* () {
      const all: PortalReleaseObjectMeta[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page += 1) {
        const batch = yield* provide(
          bucket.list(cursor ? { cursor, limit: 1000 } : { limit: 1000 }),
          "list",
        );
        for (const obj of batch.objects) {
          all.push(toMeta(obj));
        }
        if (!batch.truncated) break;
        cursor = batch.cursor;
      }
      return all;
    }),
    createMultipartUpload: Effect.fn("PortalReleasesStore.createMultipartUpload")(
      (key, contentType) =>
        provide(
          bucket.createMultipartUpload(key, { httpMetadata: { contentType } }),
          "createMultipartUpload",
          key,
        ).pipe(Effect.map((upload) => ({ key: upload.key, uploadId: upload.uploadId }))),
    ),
    uploadMultipartPart: Effect.fn("PortalReleasesStore.uploadMultipartPart")(
      (key, uploadId, partNumber, body) =>
        provide(bucket.resumeMultipartUpload(key, uploadId), "resumeMultipartUpload", key).pipe(
          Effect.flatMap((upload) =>
            upload.uploadPart(partNumber, body).pipe(
              Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
              Effect.mapError(
                (cause) =>
                  new PortalReleaseStoreError({ operation: "uploadMultipartPart", key, cause }),
              ),
            ),
          ),
        ),
    ),
    completeMultipartUpload: Effect.fn("PortalReleasesStore.completeMultipartUpload")(
      (key, uploadId, parts) =>
        provide(bucket.resumeMultipartUpload(key, uploadId), "resumeMultipartUpload", key).pipe(
          Effect.flatMap((upload) =>
            upload.complete([...parts]).pipe(
              Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
              Effect.map(toMeta),
              Effect.mapError(
                (cause) =>
                  new PortalReleaseStoreError({ operation: "completeMultipartUpload", key, cause }),
              ),
            ),
          ),
        ),
    ),
    abortMultipartUpload: Effect.fn("PortalReleasesStore.abortMultipartUpload")((key, uploadId) =>
      provide(bucket.resumeMultipartUpload(key, uploadId), "resumeMultipartUpload", key).pipe(
        Effect.flatMap((upload) =>
          upload.abort().pipe(
            Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
            Effect.mapError(
              (cause) =>
                new PortalReleaseStoreError({ operation: "abortMultipartUpload", key, cause }),
            ),
          ),
        ),
      ),
    ),
  });
}
