import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { RELAY_HTTP_ROUTER_CONFIG } from "../http/Api.ts";
import * as RelayHttpApi from "../http/Api.ts";
import * as PortalReleases from "./PortalReleases.ts";

interface StoredObject {
  readonly data: Uint8Array;
  readonly contentType: string;
  readonly etag: string;
}

function makeMemoryStore() {
  const objects = new Map<string, StoredObject>();
  const multiparts = new Map<
    string,
    { key: string; contentType: string; parts: Map<number, Uint8Array> }
  >();
  let uploadCounter = 0;

  const store = PortalReleases.PortalReleasesStore.of({
    head: (key) =>
      Effect.sync(() => {
        const entry = objects.get(key);
        if (!entry) return null;
        return {
          key,
          size: entry.data.byteLength,
          etag: entry.etag,
          contentType: entry.contentType,
          uploaded: "2026-12-07T00:00:00.000Z",
        };
      }),
    get: (key, range) =>
      Effect.sync(() => {
        const entry = objects.get(key);
        if (!entry) return null;
        const slice = range
          ? entry.data.subarray(range.offset, range.offset + range.length)
          : entry.data;
        return {
          key,
          size: entry.data.byteLength,
          etag: entry.etag,
          contentType: entry.contentType,
          uploaded: "2026-12-07T00:00:00.000Z",
          readable: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(slice);
              controller.close();
            },
          }),
        };
      }),
    getText: (key) =>
      Effect.sync(() => {
        const entry = objects.get(key);
        if (!entry) return null;
        return new TextDecoder().decode(entry.data);
      }),
    put: (key, body, contentType) =>
      Effect.sync(() => {
        const copy = new Uint8Array(body);
        const etag = `"etag-${key}-${copy.byteLength}"`;
        objects.set(key, { data: copy, contentType, etag });
        return {
          key,
          size: copy.byteLength,
          etag,
          contentType,
          uploaded: "2026-12-07T00:00:00.000Z",
        };
      }),
    delete: (key) =>
      Effect.sync(() => {
        objects.delete(key);
      }),
    list: () =>
      Effect.sync(() =>
        Array.from(objects.entries(), ([key, entry]) => ({
          key,
          size: entry.data.byteLength,
          etag: entry.etag,
          contentType: entry.contentType,
          uploaded: "2026-12-07T00:00:00.000Z",
        })),
      ),
    createMultipartUpload: (key, contentType) =>
      Effect.sync(() => {
        uploadCounter += 1;
        const uploadId = `upload-${uploadCounter}`;
        multiparts.set(`${key}:${uploadId}`, { key, contentType, parts: new Map() });
        return { key, uploadId };
      }),
    uploadMultipartPart: (key, uploadId, partNumber, body) =>
      Effect.suspend(() => {
        const upload = multiparts.get(`${key}:${uploadId}`);
        if (!upload) {
          return Effect.fail(
            new PortalReleases.PortalReleaseStoreError({
              operation: "uploadMultipartPart",
              key,
              cause: new Error("missing upload"),
            }),
          );
        }
        const copy = new Uint8Array(body);
        upload.parts.set(partNumber, copy);
        return Effect.succeed({ partNumber, etag: `"part-${partNumber}-${copy.byteLength}"` });
      }),
    completeMultipartUpload: (key, uploadId, parts) =>
      Effect.suspend(() => {
        const upload = multiparts.get(`${key}:${uploadId}`);
        if (!upload) {
          return Effect.fail(
            new PortalReleases.PortalReleaseStoreError({
              operation: "completeMultipartUpload",
              key,
              cause: new Error("missing upload"),
            }),
          );
        }
        const ordered = [...parts].toSorted((a, b) => a.partNumber - b.partNumber);
        const chunks = ordered.map((part) => upload.parts.get(part.partNumber) ?? new Uint8Array());
        const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const etag = `"multipart-${key}-${total}"`;
        objects.set(key, { data: combined, contentType: upload.contentType, etag });
        multiparts.delete(`${key}:${uploadId}`);
        return Effect.succeed({
          key,
          size: total,
          etag,
          contentType: upload.contentType,
          uploaded: "2026-12-07T00:00:00.000Z",
        });
      }),
    abortMultipartUpload: (key, uploadId) =>
      Effect.sync(() => {
        multiparts.delete(`${key}:${uploadId}`);
      }),
  });

  return { store, objects };
}

function makeHarness() {
  const { store, objects } = makeMemoryStore();
  const routes = Layer.mergeAll(
    PortalReleases.layerPortalReleasesRoutes.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(PortalReleases.PortalReleasesStore, store),
          Layer.succeed(PortalReleases.PortalReleasesRuntimeConfig, {
            publicOrigin: "https://relay.ielm.io",
            signingSecret: Redacted.make("test-signing-secret-32-bytes-long"),
            feedToken: Redacted.make("test-feed-token"),
            adminSecret: Redacted.make("test-admin-secret"),
            verifyClerkToken: (token) => Effect.succeed(token === "valid-clerk-jwt"),
          }),
        ),
      ),
    ),
    RelayHttpApi.layerNotFoundRoute,
  );
  const httpEffect = HttpRouter.toHttpEffect(routes).pipe(
    Effect.provideService(HttpRouter.RouterConfig, RELAY_HTTP_ROUTER_CONFIG),
  );
  const send = (request: Request) =>
    Effect.gen(function* () {
      const handler = yield* httpEffect;
      const deferred = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
      yield* HttpEffect.toHandled(handler, (_request, value) =>
        Deferred.succeed(deferred, value),
      ).pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(request),
        ),
      );
      const response = yield* Deferred.await(deferred);
      return HttpServerResponse.toWeb(response, { withoutBody: request.method === "HEAD" });
    });

  return { send, objects };
}

describe("PortalReleases", () => {
  it.effect("gates feed access behind feed token or Clerk JWT and supports HEAD and Range", () =>
    Effect.gen(function* () {
      const { send, objects } = makeHarness();
      const payload = new TextEncoder().encode("0123456789abcdefghij");
      objects.set("Portal-0.1.14001-arm64.zip", {
        data: payload,
        contentType: "application/zip",
        etag: '"etag-zip"',
      });

      const unauth = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.zip"),
      );
      expect(unauth.status).toBe(401);

      const withFeedToken = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.zip", {
          headers: { authorization: "Bearer test-feed-token" },
        }),
      );
      expect(withFeedToken.status).toBe(200);
      expect(yield* Effect.promise(() => withFeedToken.text())).toBe("0123456789abcdefghij");

      const withClerkJwt = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.zip", {
          headers: { authorization: "Bearer valid-clerk-jwt", range: "bytes=2-6" },
        }),
      );
      expect(withClerkJwt.status).toBe(206);
      expect(withClerkJwt.headers.get("content-range")).toBe("bytes 2-6/20");
      expect(withClerkJwt.headers.get("content-length")).toBe("5");
      expect(yield* Effect.promise(() => withClerkJwt.text())).toBe("23456");

      const headResponse = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.zip", {
          method: "HEAD",
          headers: { authorization: "Bearer test-feed-token" },
        }),
      );
      expect(headResponse.status).toBe(200);
      expect(headResponse.headers.get("content-length")).toBe("20");
      expect(yield* Effect.promise(() => headResponse.text())).toBe("");

      const invalidRange = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.zip", {
          headers: { authorization: "Bearer test-feed-token", range: "bytes=50-60" },
        }),
      );
      expect(invalidRange.status).toBe(416);
      expect(invalidRange.headers.get("content-range")).toBe("bytes */20");
    }),
  );

  it.effect("issues Clerk-gated signed DMG download URLs and rejects tampered/unauth access", () =>
    Effect.gen(function* () {
      const { send, objects } = makeHarness();
      const dmgBytes = new TextEncoder().encode("DMG-BINARY-DATA");
      objects.set("Portal-0.1.14001-arm64.dmg", {
        data: dmgBytes,
        contentType: "application/x-apple-diskimage",
        etag: '"etag-dmg"',
      });
      objects.set(PortalReleases.LATEST_DOWNLOADS_MANIFEST_KEY, {
        data: new TextEncoder().encode(
          JSON.stringify({
            version: "0.1.14001",
            releaseDate: "2026-12-07T20:00:00.000Z",
            releaseNotes: "- Fast macOS updater",
            downloads: [
              {
                arch: "arm64",
                label: "Apple Silicon",
                filename: "Portal-0.1.14001-arm64.dmg",
                size: dmgBytes.byteLength,
              },
            ],
          }),
        ),
        contentType: "application/json",
        etag: '"etag-manifest"',
      });

      const unauthLinks = yield* send(
        new Request("https://relay.ielm.io/v1/releases/download-links", { method: "POST" }),
      );
      expect(unauthLinks.status).toBe(401);

      const feedTokenRejected = yield* send(
        new Request("https://relay.ielm.io/v1/releases/download-links", {
          method: "POST",
          headers: { authorization: "Bearer test-feed-token" },
        }),
      );
      expect(feedTokenRejected.status).toBe(401);

      const linksResponse = yield* send(
        new Request("https://relay.ielm.io/v1/releases/download-links", {
          method: "POST",
          headers: { authorization: "Bearer valid-clerk-jwt" },
        }),
      );
      expect(linksResponse.status).toBe(200);
      const body = (yield* Effect.promise(() => linksResponse.json())) as {
        version: string;
        releaseNotes?: string;
        downloads: Array<{ arch: string; filename: string; url: string }>;
      };
      expect(body.version).toBe("0.1.14001");
      expect(body.releaseNotes).toBe("- Fast macOS updater");
      expect(body.downloads).toHaveLength(1);

      const signedUrl = body.downloads[0]!.url;
      const downloadResponse = yield* send(new Request(signedUrl));
      expect(downloadResponse.status).toBe(200);
      expect(downloadResponse.headers.get("content-disposition")).toBe(
        'attachment; filename="Portal-0.1.14001-arm64.dmg"',
      );
      expect(yield* Effect.promise(() => downloadResponse.text())).toBe("DMG-BINARY-DATA");

      const tampered = yield* send(new Request(`${signedUrl.slice(0, -1)}0`));
      expect(tampered.status).toBe(403);
    }),
  );

  it.effect("supports admin direct PUT, multipart upload, listing, and deletion", () =>
    Effect.gen(function* () {
      const { send } = makeHarness();

      const unauthPut = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/objects/latest-mac.yml", {
          method: "PUT",
          body: "version: 0.1.14001\n",
        }),
      );
      expect(unauthPut.status).toBe(401);

      const putRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/objects/latest-mac.yml", {
          method: "PUT",
          headers: { authorization: "Bearer test-admin-secret" },
          body: "version: 0.1.14001\n",
        }),
      );
      expect(putRes.status).toBe(200);

      const createRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/multipart/create", {
          method: "POST",
          headers: {
            authorization: "Bearer test-admin-secret",
            "content-type": "application/json",
          },
          body: JSON.stringify({ key: "Portal-0.1.14001-arm64.dmg" }),
        }),
      );
      expect(createRes.status).toBe(200);
      const { uploadId } = (yield* Effect.promise(() => createRes.json())) as { uploadId: string };

      const part1Res = yield* send(
        new Request(
          `https://relay.ielm.io/v1/releases/admin/multipart/part?key=Portal-0.1.14001-arm64.dmg&uploadId=${encodeURIComponent(uploadId)}&partNumber=1`,
          {
            method: "PUT",
            headers: { authorization: "Bearer test-admin-secret" },
            body: "HELLO-",
          },
        ),
      );
      const part1 = (yield* Effect.promise(() => part1Res.json())) as {
        partNumber: number;
        etag: string;
      };
      const part2Res = yield* send(
        new Request(
          `https://relay.ielm.io/v1/releases/admin/multipart/part?key=Portal-0.1.14001-arm64.dmg&uploadId=${encodeURIComponent(uploadId)}&partNumber=2`,
          {
            method: "PUT",
            headers: { authorization: "Bearer test-admin-secret" },
            body: "WORLD",
          },
        ),
      );
      const part2 = (yield* Effect.promise(() => part2Res.json())) as {
        partNumber: number;
        etag: string;
      };

      const completeRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/multipart/complete", {
          method: "POST",
          headers: {
            authorization: "Bearer test-admin-secret",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            key: "Portal-0.1.14001-arm64.dmg",
            uploadId,
            parts: [part1, part2],
          }),
        }),
      );
      expect(completeRes.status).toBe(200);

      const fetched = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/Portal-0.1.14001-arm64.dmg", {
          headers: { authorization: "Bearer test-feed-token" },
        }),
      );
      expect(fetched.status).toBe(200);
      expect(yield* Effect.promise(() => fetched.text())).toBe("HELLO-WORLD");

      const listRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/objects", {
          headers: { authorization: "Bearer test-admin-secret" },
        }),
      );
      const listed = (yield* Effect.promise(() => listRes.json())) as {
        objects: Array<{ key: string }>;
      };
      expect(listed.objects.map((entry) => entry.key).toSorted()).toEqual([
        "Portal-0.1.14001-arm64.dmg",
        "latest-mac.yml",
      ]);

      const delRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/admin/objects/latest-mac.yml", {
          method: "DELETE",
          headers: { authorization: "Bearer test-admin-secret" },
        }),
      );
      expect(delRes.status).toBe(200);

      const traversalRes = yield* send(
        new Request("https://relay.ielm.io/v1/releases/feed/..%2Fsecret.txt", {
          headers: { authorization: "Bearer test-feed-token" },
        }),
      );
      expect(traversalRes.status).toBe(400);
    }),
  );

  it("redacts signed query parameters in tracing URLs", () => {
    expect(PortalReleases.isRelayReleasePath("/v1/releases/download/Portal.dmg?sig=abc")).toBe(
      true,
    );
    expect(
      PortalReleases.redactRelayReleaseUrl(
        "/v1/releases/download/Portal.dmg?exp=123&sig=deadbeef&uploadId=secret",
      ),
    ).toBe("/v1/releases/download/Portal.dmg?exp=123&sig=redacted&uploadId=redacted");
  });
});
