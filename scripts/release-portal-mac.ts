#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - Release tooling hashes stapled DMGs and parses env files via Node built-ins.

import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

import { statFile } from "@electron/asar";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { buildDesktopBundles } from "./build-desktop-artifact.ts";
import {
  mergePlatformUpdateManifests,
  parsePlatformUpdateManifest,
  serializePlatformUpdateManifest,
} from "./merge-update-manifests.ts";
import type { UpdateManifest } from "./lib/update-manifest.ts";

const DEFAULT_UPDATE_REPOSITORY = "ielm/t3code";
const DEFAULT_ENV_FILE = "~/.config/portal/release.env";
const EXPECTED_BUNDLE_ID = "com.ielm.portal";
const EXPECTED_PRODUCT_NAME = "Portal";
const MAC_ARCHES = ["arm64", "x64"] as const;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
export const PORTAL_T3_CONNECT_PUBLIC_DEFAULTS = {
  T3CODE_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsuaWVsbS5pbyQ",
  T3CODE_CLERK_JWT_TEMPLATE: "t3-relay",
  T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "RYCH6QYRhcq6tPP9",
  T3CODE_RELAY_URL: "https://relay.ielm.io",
  T3CODE_HOSTED_APP_URL: "https://portal.ielm.io",
} as const;
const STARTER_CANVAS_SENTINEL_PARTS = [
  "apps",
  "server",
  "dist",
  "starter-canvases",
  "dunn",
  "parts",
  "dunn.bundle.min.js",
] as const;

type MacArch = (typeof MAC_ARCHES)[number];

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("..", import.meta.url))),
);

export class PortalReleaseConfigError extends Schema.TaggedError<PortalReleaseConfigError>()(
  "PortalReleaseConfigError",
  {
    message: Schema.String,
  },
) {}

export class PortalReleaseCommandError extends Schema.TaggedError<PortalReleaseCommandError>()(
  "PortalReleaseCommandError",
  {
    label: Schema.String,
    exitCode: Schema.Int,
    output: Schema.String,
  },
) {
  override get message(): string {
    const tail = this.output.trim();
    return tail
      ? `${this.label} failed with exit code ${this.exitCode}:\n${tail}`
      : `${this.label} failed with exit code ${this.exitCode}.`;
  }
}

export interface PortalMacSigningEnv {
  readonly cscName: string;
  readonly appleTeamId: string;
  readonly appleApiKeyPath: string;
  readonly appleApiKeyId: string;
  readonly appleApiIssuer: string;
  readonly updateRepository: string;
}

export function resolvePortalT3ConnectEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<keyof typeof PORTAL_T3_CONNECT_PUBLIC_DEFAULTS, string> {
  return {
    T3CODE_CLERK_PUBLISHABLE_KEY:
      env.T3CODE_CLERK_PUBLISHABLE_KEY?.trim() ||
      PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_CLERK_PUBLISHABLE_KEY,
    T3CODE_CLERK_JWT_TEMPLATE:
      env.T3CODE_CLERK_JWT_TEMPLATE?.trim() ||
      PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_CLERK_JWT_TEMPLATE,
    T3CODE_CLERK_CLI_OAUTH_CLIENT_ID:
      env.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID?.trim() ||
      PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID,
    T3CODE_RELAY_URL:
      env.T3CODE_RELAY_URL?.trim() || PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_RELAY_URL,
    T3CODE_HOSTED_APP_URL:
      env.T3CODE_HOSTED_APP_URL?.trim() || PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_HOSTED_APP_URL,
  };
}

export function validateReleaseVersion(version: string): string | undefined {
  const trimmed = version.trim();
  return SEMVER_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function expandHomePath(inputPath: string, homeDir = NodeOS.homedir()): string {
  if (inputPath === "~") return homeDir;
  if (inputPath.startsWith("~/")) {
    return `${homeDir}/${inputPath.slice(2)}`;
  }
  return inputPath;
}

export function parsePortalReleaseEnv(
  rawEnv: string,
  homeDir = NodeOS.homedir(),
): PortalMacSigningEnv | { readonly missing: ReadonlyArray<string> } {
  const parsed = NodeUtil.parseEnv(rawEnv);
  const read = (key: string) => parsed[key]?.trim() ?? "";
  const required = [
    "CSC_NAME",
    "T3CODE_APPLE_TEAM_ID",
    "APPLE_API_KEY",
    "APPLE_API_KEY_ID",
    "APPLE_API_ISSUER",
  ] as const;
  const missing = required.filter((key) => read(key).length === 0);
  if (missing.length > 0) {
    return { missing };
  }

  return {
    cscName: read("CSC_NAME"),
    appleTeamId: read("T3CODE_APPLE_TEAM_ID"),
    appleApiKeyPath: expandHomePath(read("APPLE_API_KEY"), homeDir),
    appleApiKeyId: read("APPLE_API_KEY_ID"),
    appleApiIssuer: read("APPLE_API_ISSUER"),
    updateRepository: read("T3CODE_DESKTOP_UPDATE_REPOSITORY") || DEFAULT_UPDATE_REPOSITORY,
  };
}

export function resolveDeveloperIdIdentity(
  findIdentityOutput: string,
  cscName: string,
): string | undefined {
  const identities: string[] = [];
  for (const line of findIdentityOutput.split(/\r?\n/u)) {
    const match = /"(Developer ID Application: [^"]+)"/u.exec(line);
    if (match?.[1]) {
      identities.push(match[1]);
    }
  }
  const normalizedTarget = cscName.trim();
  const exactFull = identities.find((identity) => identity === normalizedTarget);
  if (exactFull) return exactFull;
  const prefixedTarget = normalizedTarget.startsWith("Developer ID Application:")
    ? normalizedTarget
    : `Developer ID Application: ${normalizedTarget}`;
  const exactPrefixed = identities.find((identity) => identity === prefixedTarget);
  if (exactPrefixed) return exactPrefixed;
  return identities.find((identity) => identity.includes(normalizedTarget));
}

const collectStreamAsString = <E>(stream: Stream.Stream<Uint8Array, E>): Effect.Effect<string, E> =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const collectCommandOutput = <E>(
  stream: Stream.Stream<Uint8Array, E>,
  target: NodeJS.WriteStream,
  verbose: boolean,
): Effect.Effect<string, E> =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFoldEffect(
      () => "",
      (acc, chunk) =>
        Effect.as(
          verbose ? Effect.sync(() => target.write(chunk)) : Effect.void,
          (acc + chunk).slice(-24_000),
        ),
    ),
  );

const runCheckedCommand = Effect.fn("releasePortalMac.runCheckedCommand")(function* (
  command: ChildProcess.Command,
  options: { readonly label: string; readonly verbose: boolean },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(command);
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      collectCommandOutput(child.stdout, process.stdout, options.verbose),
      collectCommandOutput(child.stderr, process.stderr, options.verbose),
      child.exitCode.pipe(Effect.map(Number)),
    ],
    { concurrency: "unbounded" },
  );
  if (exitCode !== 0) {
    return yield* new PortalReleaseCommandError({
      label: options.label,
      exitCode,
      output: [stderr.trim(), stdout.trim()].filter(Boolean).join("\n"),
    });
  }
  return { stdout, stderr } as const;
});

const runCapturedCommand = Effect.fn("releasePortalMac.runCapturedCommand")(function* (
  command: ChildProcess.Command,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(command);
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      collectStreamAsString(child.stdout),
      collectStreamAsString(child.stderr),
      child.exitCode.pipe(Effect.map(Number)),
    ],
    { concurrency: "unbounded" },
  );
  return { stdout, stderr, exitCode } as const;
});

export const computeFileSha512AndSize = Effect.fn("releasePortalMac.computeFileSha512AndSize")(
  function* (filePath: string) {
    const fs = yield* FileSystem.FileSystem;
    const hash = NodeCrypto.createHash("sha512");
    let size = 0;
    yield* fs.stream(filePath).pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          hash.update(chunk);
          size += chunk.byteLength;
        }),
      ),
    );
    return {
      sha512: hash.digest("base64"),
      size,
    } as const;
  },
);

export const refreshManifestChecksums = Effect.fn("releasePortalMac.refreshManifestChecksums")(
  function* (
    manifest: UpdateManifest,
    artifactsDir: string,
  ): Effect.fn.Return<UpdateManifest, never, FileSystem.FileSystem | Path.Path> {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const updatedFiles = yield* Effect.forEach(manifest.files, (file) =>
      Effect.gen(function* () {
        const candidatePath = path.join(artifactsDir, file.url);
        const exists = yield* fs.exists(candidatePath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return file;
        const refreshed = yield* computeFileSha512AndSize(candidatePath).pipe(
          Effect.orElseSucceed(() => null),
        );
        if (!refreshed) return file;
        return {
          url: file.url,
          sha512: refreshed.sha512,
          size: refreshed.size,
        };
      }),
    );
    return {
      ...manifest,
      files: updatedFiles,
    };
  },
);

const loadSigningEnv = Effect.fn("releasePortalMac.loadSigningEnv")(function* (
  envFilePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const resolvedEnvPath = expandHomePath(envFilePath);
  if (!(yield* fs.exists(resolvedEnvPath))) {
    return yield* new PortalReleaseConfigError({
      message: `Signing env file not found at ${resolvedEnvPath}.`,
    });
  }
  const raw = yield* fs.readFileString(resolvedEnvPath);
  const parsed = parsePortalReleaseEnv(raw);
  if ("missing" in parsed) {
    return yield* new PortalReleaseConfigError({
      message: `Missing required keys in ${resolvedEnvPath}: ${parsed.missing.join(", ")}.`,
    });
  }
  if (!(yield* fs.exists(parsed.appleApiKeyPath))) {
    return yield* new PortalReleaseConfigError({
      message: `APPLE_API_KEY file does not exist at ${parsed.appleApiKeyPath}.`,
    });
  }
  const keychain = yield* runCheckedCommand(
    ChildProcess.make("security", ["find-identity", "-v", "-p", "codesigning"]),
    { label: "security find-identity", verbose: false },
  );
  const signingIdentity = resolveDeveloperIdIdentity(keychain.stdout, parsed.cscName);
  if (!signingIdentity) {
    return yield* new PortalReleaseConfigError({
      message: `No valid Developer ID Application identity matching CSC_NAME was found in the keychain.`,
    });
  }
  return { ...parsed, signingIdentity } as const;
});

const signNotarizeAndVerifyDmg = Effect.fn("releasePortalMac.signNotarizeAndVerifyDmg")(
  function* (input: {
    readonly dmgPath: string;
    readonly version: string;
    readonly arch: MacArch;
    readonly signing: PortalMacSigningEnv & { readonly signingIdentity: string };
    readonly verbose: boolean;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dmgName = path.basename(input.dmgPath);

    yield* Effect.log(`[portal-mac] Signing outer DMG (${dmgName})...`);
    yield* runCheckedCommand(
      ChildProcess.make("codesign", [
        "--force",
        "--sign",
        input.signing.signingIdentity,
        "--timestamp",
        input.dmgPath,
      ]),
      { label: `codesign ${dmgName}`, verbose: input.verbose },
    );
    yield* runCheckedCommand(
      ChildProcess.make("codesign", ["--verify", "--strict", "--verbose=2", input.dmgPath]),
      { label: `codesign --verify ${dmgName}`, verbose: input.verbose },
    );

    yield* Effect.log(`[portal-mac] Submitting outer DMG to Apple notarization (${dmgName})...`);
    yield* runCheckedCommand(
      ChildProcess.make("xcrun", [
        "notarytool",
        "submit",
        input.dmgPath,
        "--key",
        input.signing.appleApiKeyPath,
        "--key-id",
        input.signing.appleApiKeyId,
        "--issuer",
        input.signing.appleApiIssuer,
        "--wait",
      ]),
      { label: `notarytool submit ${dmgName}`, verbose: input.verbose },
    );

    yield* Effect.log(`[portal-mac] Stapling & validating outer DMG (${dmgName})...`);
    yield* runCheckedCommand(ChildProcess.make("xcrun", ["stapler", "staple", input.dmgPath]), {
      label: `stapler staple ${dmgName}`,
      verbose: input.verbose,
    });
    yield* runCheckedCommand(ChildProcess.make("xcrun", ["stapler", "validate", input.dmgPath]), {
      label: `stapler validate ${dmgName}`,
      verbose: input.verbose,
    });
    yield* runCheckedCommand(
      ChildProcess.make("spctl", [
        "--assess",
        "-vv",
        "--type",
        "open",
        "--context",
        "context:primary-signature",
        input.dmgPath,
      ]),
      { label: `spctl open ${dmgName}`, verbose: input.verbose },
    );

    const mountDir = yield* fs.makeTempDirectoryScoped({
      prefix: `portal-dmg-verify-${input.arch}-`,
    });
    yield* runCheckedCommand(
      ChildProcess.make("hdiutil", [
        "attach",
        "-nobrowse",
        "-readonly",
        "-mountpoint",
        mountDir,
        input.dmgPath,
      ]),
      { label: `hdiutil attach ${dmgName}`, verbose: input.verbose },
    );
    yield* Effect.gen(function* () {
      const appPath = path.join(mountDir, `${EXPECTED_PRODUCT_NAME}.app`);
      if (!(yield* fs.exists(appPath))) {
        return yield* new PortalReleaseConfigError({
          message: `Mounted DMG ${dmgName} does not contain ${EXPECTED_PRODUCT_NAME}.app.`,
        });
      }
      yield* runCheckedCommand(
        ChildProcess.make("codesign", ["--verify", "--deep", "--strict", appPath]),
        {
          label: `codesign --verify ${dmgName}/${EXPECTED_PRODUCT_NAME}.app`,
          verbose: input.verbose,
        },
      );
      yield* runCheckedCommand(
        ChildProcess.make("spctl", ["--assess", "-vv", "--type", "execute", appPath]),
        { label: `spctl execute ${dmgName}/${EXPECTED_PRODUCT_NAME}.app`, verbose: input.verbose },
      );
      yield* runCheckedCommand(ChildProcess.make("xcrun", ["stapler", "validate", appPath]), {
        label: `stapler validate ${dmgName}/${EXPECTED_PRODUCT_NAME}.app`,
        verbose: input.verbose,
      });

      const infoPlist = path.join(appPath, "Contents", "Info.plist");
      const bundleId = (yield* runCheckedCommand(
        ChildProcess.make("/usr/libexec/PlistBuddy", [
          "-c",
          "Print :CFBundleIdentifier",
          infoPlist,
        ]),
        { label: `read CFBundleIdentifier (${input.arch})`, verbose: false },
      )).stdout.trim();
      const bundleVersion = (yield* runCheckedCommand(
        ChildProcess.make("/usr/libexec/PlistBuddy", [
          "-c",
          "Print :CFBundleShortVersionString",
          infoPlist,
        ]),
        { label: `read CFBundleShortVersionString (${input.arch})`, verbose: false },
      )).stdout.trim();
      if (bundleId !== EXPECTED_BUNDLE_ID) {
        return yield* new PortalReleaseConfigError({
          message: `Expected CFBundleIdentifier '${EXPECTED_BUNDLE_ID}', found '${bundleId}' in ${dmgName}.`,
        });
      }
      if (bundleVersion !== input.version) {
        return yield* new PortalReleaseConfigError({
          message: `Expected CFBundleShortVersionString '${input.version}', found '${bundleVersion}' in ${dmgName}.`,
        });
      }

      const asarPath = path.join(appPath, "Contents", "Resources", "app.asar");
      yield* Effect.try({
        try: () => statFile(asarPath, path.join(...STARTER_CANVAS_SENTINEL_PARTS)),
        catch: (cause) =>
          new PortalReleaseConfigError({
            message: `Packaged ${dmgName} is missing bundled Dunn starter canvas inside app.asar: ${String(cause)}`,
          }),
      });
    }).pipe(
      Effect.ensuring(
        runCapturedCommand(ChildProcess.make("hdiutil", ["detach", mountDir, "-force"])).pipe(
          Effect.ignore,
        ),
      ),
    );
    yield* Effect.log(
      `[portal-mac] Verified ${dmgName} (signature, notarization, stapler, app.asar).`,
    );
  },
);

const buildMacArchitecture = Effect.fn("releasePortalMac.buildMacArchitecture")(function* (input: {
  readonly repoRoot: string;
  readonly arch: MacArch;
  readonly version: string;
  readonly stageDir: string;
  readonly signing: PortalMacSigningEnv & { readonly signingIdentity: string };
  readonly verbose: boolean;
}) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;

  yield* Effect.log(
    `[portal-mac] Building signed macOS ${input.arch} artifact (${input.version})...`,
  );
  const buildEnv: Record<string, string | undefined> = {
    ...process.env,
    ...resolvePortalT3ConnectEnv(process.env),
    CSC_NAME: input.signing.cscName,
    T3CODE_APPLE_TEAM_ID: input.signing.appleTeamId,
    APPLE_API_KEY: input.signing.appleApiKeyPath,
    APPLE_API_KEY_ID: input.signing.appleApiKeyId,
    APPLE_API_ISSUER: input.signing.appleApiIssuer,
    T3CODE_DESKTOP_UPDATE_REPOSITORY: input.signing.updateRepository,
    // Avoid spawning the staged x64 binary under Rosetta on Apple Silicon hosts (triggers macOS Rosetta alerts).
    T3CODE_SKIP_ROSETTA_COMPILE_CACHE: "true",
    // Keep temp paths outside hidden `.t3` directories that can trip asar unpack globs.
    TMPDIR: "/tmp",
  };
  yield* runCheckedCommand(
    ChildProcess.make(
      process.execPath,
      [
        path.join(input.repoRoot, "scripts", "build-desktop-artifact.ts"),
        "--platform",
        "mac",
        "--target",
        "dmg",
        "--arch",
        input.arch,
        "--build-version",
        input.version,
        "--output-dir",
        input.stageDir,
        "--skip-build",
        "--signed",
        ...(input.verbose ? ["--verbose"] : []),
      ],
      {
        cwd: input.repoRoot,
        env: buildEnv,
      },
    ),
    { label: `build-desktop-artifact mac/${input.arch}`, verbose: input.verbose },
  );

  const dmgName = `${EXPECTED_PRODUCT_NAME}-${input.version}-${input.arch}.dmg`;
  const zipName = `${EXPECTED_PRODUCT_NAME}-${input.version}-${input.arch}.zip`;
  const dmgPath = path.join(input.stageDir, dmgName);
  const zipPath = path.join(input.stageDir, zipName);
  const manifestPath = path.join(input.stageDir, "latest-mac.yml");

  for (const requiredPath of [dmgPath, zipPath, manifestPath]) {
    if (!(yield* fs.exists(requiredPath))) {
      return yield* new PortalReleaseConfigError({
        message: `Expected macOS ${input.arch} build artifact at ${requiredPath}, but it was not produced.`,
      });
    }
  }

  // Drop stale DMG blockmap before signing/stapling mutates DMG bytes; Squirrel.Mac uses the ZIP.
  yield* fs.remove(`${dmgPath}.blockmap`, { force: true }).pipe(Effect.ignore);

  yield* signNotarizeAndVerifyDmg({
    dmgPath,
    version: input.version,
    arch: input.arch,
    signing: input.signing,
    verbose: input.verbose,
  });

  const rawManifest = yield* fs.readFileString(manifestPath);
  const parsedManifest = yield* Effect.try({
    try: () => parsePlatformUpdateManifest("mac", rawManifest, manifestPath),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Could not parse ${manifestPath}: ${String(cause)}`,
      }),
  });
  const refreshedManifest = yield* refreshManifestChecksums(parsedManifest, input.stageDir);

  const zipBlockmapPath = `${zipPath}.blockmap`;
  const hasZipBlockmap = yield* fs.exists(zipBlockmapPath);

  return {
    arch: input.arch,
    dmgPath,
    zipPath,
    zipBlockmapPath: hasZipBlockmap ? zipBlockmapPath : undefined,
    manifest: refreshedManifest,
  } as const;
});

const releasePortalMac = Effect.fn("releasePortalMac")(function* (input: {
  readonly version: string;
  readonly envFile: string;
  readonly outputDir: string | undefined;
  readonly dryRun: boolean;
  readonly skipBuild: boolean;
  readonly verbose: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repoRoot = yield* RepoRoot;

  const validatedVersion = validateReleaseVersion(input.version);
  if (!validatedVersion) {
    return yield* new PortalReleaseConfigError({
      message: `Invalid release version '${input.version}'. Expected semver like 0.1.13001.`,
    });
  }

  const signing = yield* loadSigningEnv(input.envFile);
  const outputDir = path.resolve(
    repoRoot,
    input.outputDir ?? path.join("release", "portal", validatedVersion),
  );
  const tagName = `v${validatedVersion}`;

  if (!input.dryRun) {
    const existing = yield* runCapturedCommand(
      ChildProcess.make("gh", ["release", "view", tagName, "--repo", signing.updateRepository], {
        env: { ...process.env, GH_PAGER: "cat" },
      }),
    );
    if (existing.exitCode === 0) {
      return yield* new PortalReleaseConfigError({
        message: `GitHub release ${tagName} already exists on ${signing.updateRepository}. Bump the version instead of overwriting an existing release.`,
      });
    }
  }

  if (!input.skipBuild) {
    yield* Effect.log(
      `[portal-mac] Building shared web/server/desktop bundles (${validatedVersion})...`,
    );
    yield* buildDesktopBundles(repoRoot, validatedVersion, input.verbose, {
      ...resolvePortalT3ConnectEnv(process.env),
      T3CODE_DESKTOP_UPDATE_REPOSITORY: signing.updateRepository,
    });
  }

  const stageRoot = yield* fs.makeTempDirectoryScoped({
    prefix: `portal-mac-release-${validatedVersion}-`,
  });

  const arm64Result = yield* buildMacArchitecture({
    repoRoot,
    arch: "arm64",
    version: validatedVersion,
    stageDir: path.join(stageRoot, "arm64"),
    signing,
    verbose: input.verbose,
  });
  const x64Result = yield* buildMacArchitecture({
    repoRoot,
    arch: "x64",
    version: validatedVersion,
    stageDir: path.join(stageRoot, "x64"),
    signing,
    verbose: input.verbose,
  });

  const mergedManifest = yield* Effect.try({
    try: () => mergePlatformUpdateManifests("mac", arm64Result.manifest, x64Result.manifest),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Could not merge arm64 and x64 latest-mac.yml manifests: ${String(cause)}`,
      }),
  });
  const serializedManifest = yield* Effect.try({
    try: () => serializePlatformUpdateManifest("mac", mergedManifest),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Could not serialize merged latest-mac.yml manifest: ${String(cause)}`,
      }),
  });

  yield* fs.remove(outputDir, { recursive: true, force: true }).pipe(Effect.ignore);
  yield* fs.makeDirectory(outputDir, { recursive: true });

  const assetPaths: string[] = [];
  for (const result of [arm64Result, x64Result]) {
    for (const sourcePath of [result.dmgPath, result.zipPath, result.zipBlockmapPath]) {
      if (!sourcePath) continue;
      const destPath = path.join(outputDir, path.basename(sourcePath));
      yield* fs.copyFile(sourcePath, destPath);
      assetPaths.push(destPath);
    }
  }
  const mergedManifestPath = path.join(outputDir, "latest-mac.yml");
  yield* fs.writeFileString(mergedManifestPath, serializedManifest);
  assetPaths.push(mergedManifestPath);

  yield* Effect.log(`[portal-mac] Release assets ready in ${outputDir}:`);
  for (const assetPath of assetPaths) {
    const stat = yield* fs.stat(assetPath);
    const sizeMb = (Number(stat.size) / (1024 * 1024)).toFixed(2);
    yield* Effect.log(`  - ${path.basename(assetPath)} (${sizeMb} MB)`);
  }

  const headSha = (yield* runCheckedCommand(
    ChildProcess.make("git", ["rev-parse", "HEAD"], { cwd: repoRoot }),
    {
      label: "git rev-parse HEAD",
      verbose: false,
    },
  )).stdout.trim();

  const releaseNotes = [
    `## Download Portal ${validatedVersion}`,
    "",
    `- **Mac (Apple Silicon — M1 / M2 / M3 / M4):** download \`Portal-${validatedVersion}-arm64.dmg\`, double-click it, and drag **Portal** into **Applications**.`,
    `- **Mac (Intel):** download \`Portal-${validatedVersion}-x64.dmg\`, double-click it, and drag **Portal** into **Applications**.`,
    `- **Windows (x64):** download \`Portal-${validatedVersion}-x64.exe\` and double-click it. If Windows SmartScreen appears, click **More info → Run anyway**.`,
    "",
    "Mac builds are signed and notarized by Apple. Once installed, Portal checks this repository for updates automatically.",
  ].join("\n");

  const ghArgs = [
    "release",
    "create",
    tagName,
    ...assetPaths,
    "--repo",
    signing.updateRepository,
    "--verify-tag",
    "--latest",
    "--title",
    `${EXPECTED_PRODUCT_NAME} ${validatedVersion}`,
    "--notes",
    releaseNotes,
  ];

  if (input.dryRun) {
    yield* Effect.log(`[portal-mac] --dry-run enabled; skipping GitHub release publish.`);
    yield* Effect.log(
      `[portal-mac] Would push tag ${tagName} (${headSha}) and run: gh ${ghArgs.join(" ")}`,
    );
    return;
  }

  // Push the tag over git (SSH) first so gh release create does not need the OAuth workflow scope.
  yield* Effect.log(`[portal-mac] Tagging and pushing ${tagName} (${headSha}) to origin...`);
  yield* runCheckedCommand(
    ChildProcess.make("git", ["tag", "-f", tagName, headSha], { cwd: repoRoot }),
    {
      label: `git tag ${tagName}`,
      verbose: input.verbose,
    },
  );
  yield* runCheckedCommand(
    ChildProcess.make("git", ["push", "origin", `refs/tags/${tagName}`], { cwd: repoRoot }),
    {
      label: `git push origin refs/tags/${tagName}`,
      verbose: true,
    },
  );

  yield* Effect.log(`[portal-mac] Publishing ${tagName} to ${signing.updateRepository}...`);
  const published = yield* runCheckedCommand(
    ChildProcess.make("gh", ghArgs, {
      cwd: repoRoot,
      env: { ...process.env, GH_PAGER: "cat" },
    }),
    {
      label: `gh release create ${tagName}`,
      verbose: true,
    },
  );
  yield* Effect.log(`[portal-mac] Published ${tagName}: ${published.stdout.trim()}`);
});

const releasePortalMacCommand = Command.make(
  "release-portal-mac",
  {
    buildVersion: Flag.String("build-version").pipe(
      Flag.withDescription("Release version to build and publish (for example 0.1.13001)."),
    ),
    envFile: Flag.String("env-file").pipe(
      Flag.withDescription("Path to signing env file."),
      Flag.withDefault(DEFAULT_ENV_FILE),
    ),
    outputDir: Flag.String("output-dir").pipe(
      Flag.withDescription("Output directory for final release assets."),
      Flag.optional,
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription(
        "Build, sign, notarize, staple, and verify without publishing to GitHub.",
      ),
      Flag.withDefault(false),
    ),
    skipBuild: Flag.Boolean("skip-build").pipe(
      Flag.withDescription("Reuse existing web/server/desktop bundles instead of rebuilding."),
      Flag.withDefault(false),
    ),
    verbose: Flag.Boolean("verbose").pipe(
      Flag.withDescription("Stream subprocess output."),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    releasePortalMac({
      version: input.buildVersion,
      envFile: input.envFile,
      outputDir: Option.getOrUndefined(input.outputDir),
      dryRun: input.dryRun,
      skipBuild: input.skipBuild,
      verbose: input.verbose,
    }),
).pipe(
  Command.withDescription(
    "Build, sign, notarize, staple, merge manifests, and optionally publish dual-arch macOS Portal releases.",
  ),
);

const cliRuntimeLayer = Layer.mergeAll(Logger.layer([Logger.consolePretty()]), NodeServices.layer);

if (import.meta.main) {
  Command.run(releasePortalMacCommand, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide(cliRuntimeLayer),
    NodeRuntime.runMain,
  );
}
