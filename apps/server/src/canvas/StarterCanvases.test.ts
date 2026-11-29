import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig } from "../config.ts";
import * as CanvasLibrary from "./CanvasLibrary.ts";
import * as CanvasStore from "./CanvasStore.ts";
import * as CanvasThreadPort from "./CanvasThreadPort.ts";
import * as StarterCanvases from "./StarterCanvases.ts";

const threadId = ThreadId.make("thread:starter-canvases");

const makeTestLayer = (env: Record<string, string> = {}) => {
  const threadPortLayer = Layer.effect(
    CanvasThreadPort.CanvasThreadPort,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const workspace = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "t3code-starter-canvases-ws-" }),
      );
      return CanvasThreadPort.CanvasThreadPort.of({
        deliver: () => Effect.die("unused"),
        workspaceRoot: () => Effect.succeed(workspace),
      });
    }),
  );

  return CanvasLibrary.layer.pipe(
    Layer.provideMerge(CanvasStore.layer),
    Layer.provideMerge(threadPortLayer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3code-starter-canvases-" }),
    ),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
    Layer.provideMerge(NodeServices.layer),
  );
};

it.effect(
  "seeds bundled starter canvases on first run and leaves existing libraries untouched",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const library = yield* CanvasLibrary.CanvasLibrary;
      const { baseDir } = yield* ServerConfig;
      const personalDir = path.join(baseDir, "canvases");

      expect(yield* fs.exists(personalDir)).toBe(false);

      const seededFirst = yield* StarterCanvases.seedStarterCanvases();
      expect(seededFirst).toBe(true);

      const entries = yield* library.list({ threadId });
      const names = entries.map((entry) => entry.name);
      expect(names).toEqual([
        "board",
        "charts",
        "code",
        "diagram",
        "dunn",
        "grid",
        "how-canvas-works",
        "kit",
        "text",
      ]);

      // Existing personal library must never be overwritten on subsequent launches.
      const markerFile = path.join(personalDir, "kit", "custom-marker.txt");
      yield* fs.writeFileString(markerFile, "keep me");
      const seededSecond = yield* StarterCanvases.seedStarterCanvases();
      expect(seededSecond).toBe(false);
      expect(yield* fs.readFileString(markerFile)).toBe("keep me");
    }).pipe(Effect.provide(makeTestLayer())),
);

it.effect("skips seeding when T3CODE_CANVAS_LIBRARY_DIR overrides the personal library", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig;

    const seeded = yield* StarterCanvases.seedStarterCanvases();
    expect(seeded).toBe(false);
    expect(yield* fs.exists(path.join(baseDir, "canvases"))).toBe(false);
  }).pipe(
    Effect.provide(makeTestLayer({ T3CODE_CANVAS_LIBRARY_DIR: "/tmp/custom-canvas-library" })),
  ),
);
