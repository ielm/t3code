import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import { ServerConfig } from "../config.ts";

const PERSONAL_LIBRARY_DIRECTORY = "canvases";
const STARTER_CANVASES_DIRECTORY = "starter-canvases";
const STAGING_PREFIX = ".canvases-seed-";

const personalLibraryDirOverride = Config.String("T3CODE_CANVAS_LIBRARY_DIR").pipe(
  Config.option,
  Effect.orDie,
);

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const resolveStarterCanvasesDir = Effect.fn("StarterCanvases.resolveSourceDir")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const moduleDir = yield* path.fromFileUrl(new URL(".", import.meta.url));
  const candidates = [
    // Packaged server (`apps/server/dist/bin.mjs` or Electron `app.asar` / `server.asar`).
    path.join(moduleDir, STARTER_CANVASES_DIRECTORY),
    // Source checkout (`apps/server/src/canvas/StarterCanvases.ts`).
    path.resolve(moduleDir, "../../resources", STARTER_CANVASES_DIRECTORY),
  ];
  for (const candidate of candidates) {
    const info = yield* fs.stat(candidate).pipe(
      Effect.asSome,
      Effect.catchIf(isNotFound, () => Effect.succeedNone),
      Effect.orElseSucceed(() => Option.none()),
    );
    if (Option.isSome(info) && info.value.type === "Directory") {
      return Option.some(candidate);
    }
  }
  return Option.none<string>();
});

// Uses readFile + writeFile instead of copyFile so copying out of Electron `.asar` archives
// succeeds reliably on macOS, Windows, and Linux.
const copyTreeFromBundle: (
  from: string,
  to: string,
) => Effect.Effect<void, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =
  Effect.fnUntraced(function* (from, to) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(to, { recursive: true });
    for (const entry of yield* fs.readDirectory(from)) {
      if (entry.startsWith(".")) continue;
      const source = path.join(from, entry);
      const info = yield* fs.lstat(source);
      if (info.type === "Directory") {
        yield* copyTreeFromBundle(source, path.join(to, entry));
      } else if (info.type === "File") {
        const bytes = yield* fs.readFile(source);
        yield* fs.writeFile(path.join(to, entry), bytes);
      }
    }
  });

/**
 * Copies bundled starter canvases into `<baseDir>/canvases` on first run only.
 * Leaves any existing personal library untouched, and skips when `T3CODE_CANVAS_LIBRARY_DIR`
 * overrides the personal library location.
 */
export const seedStarterCanvases = Effect.fn("StarterCanvases.seed")(function* (options?: {
  readonly sourceDir?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig;

  const override = Option.filter(
    yield* personalLibraryDirOverride,
    (directory) => directory.trim() !== "",
  );
  if (Option.isSome(override)) {
    return false;
  }

  const targetDir = path.join(baseDir, PERSONAL_LIBRARY_DIRECTORY);
  const existing = yield* fs.lstat(targetDir).pipe(
    Effect.as(true),
    Effect.catchIf(isNotFound, () => Effect.succeed(false)),
  );
  if (existing) {
    return false;
  }

  const sourceDir =
    options?.sourceDir !== undefined
      ? Option.some(options.sourceDir)
      : yield* resolveStarterCanvasesDir();
  if (Option.isNone(sourceDir)) {
    return false;
  }

  yield* fs.makeDirectory(baseDir, { recursive: true });
  const staged = yield* fs.makeTempDirectory({ directory: baseDir, prefix: STAGING_PREFIX });
  const promoted = yield* copyTreeFromBundle(sourceDir.value, staged).pipe(
    Effect.andThen(
      fs.rename(staged, targetDir).pipe(
        Effect.as(true),
        // Another concurrent server startup may have seeded first; never clobber it.
        Effect.orElseSucceed(() => false),
      ),
    ),
    Effect.ensuring(Effect.ignore(fs.remove(staged, { recursive: true, force: true }))),
  );
  if (promoted) {
    yield* Effect.log(`[canvas] Seeded starter canvases into ${targetDir}`);
  }
  return promoted;
});

/** Server boot layer: seeds starter canvases once if absent, logging instead of failing boot. */
export const layer = Layer.effectDiscard(
  seedStarterCanvases().pipe(
    Effect.catch((error) =>
      Effect.logWarning("[canvas] Failed to seed starter canvases", { cause: error }),
    ),
  ),
);
