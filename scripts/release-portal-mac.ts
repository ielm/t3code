#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - Release tooling hashes stapled DMGs, parses env files, and streams multipart uploads via Node fetch.

import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

import { statFile } from "@electron/asar";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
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

const DEFAULT_UPDATE_REPOSITORY = "neumann-research/portal";
const DEFAULT_UPDATE_FEED_URL = "https://relay.ielm.io/v1/releases/feed";
const DEFAULT_ENV_FILE = "~/.config/portal/release.env";
const DEFAULT_RELAY_ENV_FILE = "~/.config/portal/relay.env";
const EXPECTED_BUNDLE_ID = "com.ielm.portal";
const EXPECTED_PRODUCT_NAME = "Portal";
const MAC_ARCHES = ["arm64", "x64"] as const;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const RELEASE_ASSET_VERSION_PATTERN = /^Portal-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-/u;
const MULTIPART_THRESHOLD_BYTES = 25 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 40 * 1024 * 1024;
const DEFAULT_RETAINED_RELEASES = 5;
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
  readonly updateFeedUrl?: string | undefined;
  readonly updateFeedToken?: string | undefined;
  readonly relayAdminSecret?: string | undefined;
}

export function resolvePreviousPortalTag(
  tags: ReadonlyArray<string>,
  currentVersion: string,
): string | null {
  const candidates: Array<{ readonly tag: string; readonly version: string }> = [];
  for (const rawTag of tags) {
    const tag = rawTag.trim();
    if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(tag)) continue;
    const version = tag.slice(1);
    if (
      version.includes("-nightly.") ||
      version.includes("-preview.") ||
      version.includes("-pr.")
    ) {
      continue;
    }
    if (compareSemverVersions(version, currentVersion) < 0) {
      candidates.push({ tag, version });
    }
  }
  candidates.sort((left, right) => compareSemverVersions(right.version, left.version));
  return candidates[0]?.tag ?? null;
}

export function formatPortalChangelog(
  commits: ReadonlyArray<{ readonly hash: string; readonly subject: string }>,
): string {
  const seen = new Set<string>();
  const bullets: string[] = [];
  for (const commit of commits) {
    const subject = commit.subject.trim();
    if (!subject || seen.has(subject)) continue;
    seen.add(subject);
    bullets.push(`- ${subject}`);
  }
  return bullets.length > 0 ? bullets.join("\n") : "- Maintenance and stability improvements";
}

export function selectStaleReleaseKeys(
  keys: ReadonlyArray<string>,
  keepVersions = DEFAULT_RETAINED_RELEASES,
): ReadonlyArray<string> {
  const versions = new Set<string>();
  for (const key of keys) {
    const match = RELEASE_ASSET_VERSION_PATTERN.exec(key);
    if (match?.[1]) versions.add(match[1]);
  }
  const ordered = [...versions].toSorted((left, right) => compareSemverVersions(right, left));
  const retained = new Set(ordered.slice(0, Math.max(1, keepVersions)));
  return keys.filter((key) => {
    const match = RELEASE_ASSET_VERSION_PATTERN.exec(key);
    return match?.[1] !== undefined && !retained.has(match[1]);
  });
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

  const updateFeedToken = read("T3CODE_DESKTOP_UPDATE_FEED_TOKEN") || undefined;
  const explicitFeedUrl = read("T3CODE_DESKTOP_UPDATE_FEED_URL") || undefined;
  const updateFeedUrl = explicitFeedUrl ?? (updateFeedToken ? DEFAULT_UPDATE_FEED_URL : undefined);
  const relayAdminSecret = read("RELAY_ADMIN_SECRET") || undefined;

  return {
    cscName: read("CSC_NAME"),
    appleTeamId: read("T3CODE_APPLE_TEAM_ID"),
    appleApiKeyPath: expandHomePath(read("APPLE_API_KEY"), homeDir),
    appleApiKeyId: read("APPLE_API_KEY_ID"),
    appleApiIssuer: read("APPLE_API_ISSUER"),
    updateRepository: read("T3CODE_DESKTOP_UPDATE_REPOSITORY") || DEFAULT_UPDATE_REPOSITORY,
    ...(updateFeedUrl ? { updateFeedUrl } : {}),
    ...(updateFeedToken ? { updateFeedToken } : {}),
    ...(relayAdminSecret ? { relayAdminSecret } : {}),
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
  relayEnvFilePath: string,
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

  const envOverrides = yield* Config.all({
    relayAdminSecret: Config.option(Config.String("RELAY_ADMIN_SECRET")),
    updateFeedToken: Config.option(Config.String("T3CODE_DESKTOP_UPDATE_FEED_TOKEN")),
    updateFeedUrl: Config.option(Config.String("T3CODE_DESKTOP_UPDATE_FEED_URL")),
  }).pipe(Effect.orDie);

  let relayAdminSecret =
    parsed.relayAdminSecret ?? Option.getOrUndefined(envOverrides.relayAdminSecret)?.trim();
  let updateFeedToken =
    parsed.updateFeedToken ?? Option.getOrUndefined(envOverrides.updateFeedToken)?.trim();
  const resolvedRelayEnvPath = expandHomePath(relayEnvFilePath);
  if ((!relayAdminSecret || !updateFeedToken) && (yield* fs.exists(resolvedRelayEnvPath))) {
    const relayParsed = NodeUtil.parseEnv(yield* fs.readFileString(resolvedRelayEnvPath));
    relayAdminSecret ||= relayParsed.RELAY_ADMIN_SECRET?.trim() || undefined;
    updateFeedToken ||= relayParsed.PORTAL_RELEASES_FEED_TOKEN?.trim() || undefined;
  }
  const updateFeedUrl =
    parsed.updateFeedUrl ??
    Option.getOrUndefined(envOverrides.updateFeedUrl)?.trim() ??
    (updateFeedToken ? DEFAULT_UPDATE_FEED_URL : undefined);

  return {
    ...parsed,
    ...(updateFeedUrl ? { updateFeedUrl } : {}),
    ...(updateFeedToken ? { updateFeedToken } : {}),
    ...(relayAdminSecret ? { relayAdminSecret } : {}),
    signingIdentity,
  } as const;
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
    ...(input.signing.updateFeedUrl
      ? { T3CODE_DESKTOP_UPDATE_FEED_URL: input.signing.updateFeedUrl }
      : {}),
    ...(input.signing.updateFeedToken
      ? { T3CODE_DESKTOP_UPDATE_FEED_TOKEN: input.signing.updateFeedToken }
      : {}),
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

const resolveReleaseChangelog = Effect.fn("releasePortalMac.resolveReleaseChangelog")(
  function* (input: {
    readonly repoRoot: string;
    readonly version: string;
    readonly notes: string | undefined;
    readonly notesFile: string | undefined;
  }) {
    const fs = yield* FileSystem.FileSystem;
    if (input.notesFile) {
      const content = (yield* fs.readFileString(expandHomePath(input.notesFile))).trim();
      if (content) return content;
    }
    if (input.notes?.trim()) {
      return input.notes.trim();
    }
    const tagsResult = yield* runCapturedCommand(
      ChildProcess.make("git", ["tag", "--list", "v*"], { cwd: input.repoRoot }),
    );
    const previousTag =
      tagsResult.exitCode === 0
        ? resolvePreviousPortalTag(tagsResult.stdout.split(/\r?\n/u), input.version)
        : null;
    const rangeArgs = previousTag ? [`${previousTag}..HEAD`] : ["-n", "15", "HEAD"];
    const logResult = yield* runCapturedCommand(
      ChildProcess.make("git", ["log", "--no-merges", "--format=%h%x09%s", ...rangeArgs], {
        cwd: input.repoRoot,
      }),
    );
    const commits =
      logResult.exitCode === 0
        ? logResult.stdout
            .split(/\r?\n/u)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
              const [hash = "", ...rest] = line.split("\t");
              return { hash, subject: rest.join("\t") };
            })
        : [];
    return formatPortalChangelog(commits);
  },
);

async function fetchRelayAdminJson<T>(input: {
  readonly url: string;
  readonly method: string;
  readonly adminSecret: string;
  readonly body?: Uint8Array | string;
  readonly jsonBody?: unknown;
  readonly contentType?: string;
}): Promise<T> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${input.adminSecret}`,
  };
  let body: BodyInit | undefined;
  if (input.jsonBody !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(input.jsonBody);
  } else if (input.body !== undefined) {
    if (input.contentType) {
      headers["content-type"] = input.contentType;
    }
    body = typeof input.body === "string" ? input.body : Buffer.from(input.body);
  }
  const response = await fetch(input.url, {
    method: input.method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${input.method} ${input.url}: ${text}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

async function uploadMultipartPartsToRelay(input: {
  readonly base: string;
  readonly adminSecret: string;
  readonly key: string;
  readonly uploadId: string;
  readonly filePath: string;
  readonly size: number;
  readonly totalParts: number;
}): Promise<ReadonlyArray<{ readonly partNumber: number; readonly etag: string }>> {
  const handle = await NodeFSP.open(input.filePath, "r");
  const parts: Array<{ readonly partNumber: number; readonly etag: string }> = [];
  try {
    let offset = 0;
    let partNumber = 1;
    while (offset < input.size) {
      const chunkLen = Math.min(MULTIPART_CHUNK_BYTES, input.size - offset);
      const buffer = new Uint8Array(chunkLen);
      let readTotal = 0;
      while (readTotal < chunkLen) {
        const { bytesRead } = await handle.read(
          buffer,
          readTotal,
          chunkLen - readTotal,
          offset + readTotal,
        );
        if (bytesRead === 0) break;
        readTotal += bytesRead;
      }
      const slice = readTotal === chunkLen ? buffer : buffer.subarray(0, readTotal);
      const url = `${input.base}/v1/releases/admin/multipart/part?key=${encodeURIComponent(input.key)}&uploadId=${encodeURIComponent(input.uploadId)}&partNumber=${partNumber}`;
      const uploaded = await fetchRelayAdminJson<{
        readonly partNumber: number;
        readonly etag: string;
      }>({
        url,
        method: "PUT",
        adminSecret: input.adminSecret,
        contentType: "application/octet-stream",
        body: slice,
      });
      parts.push(uploaded);
      offset += readTotal;
      partNumber += 1;
    }
  } finally {
    await handle.close();
  }
  return parts;
}

function encodePrettyJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const relayAdminFetchJson = Effect.fn("releasePortalMac.relayAdminFetchJson")(function* <T>(input: {
  readonly url: string;
  readonly method: string;
  readonly adminSecret: string;
  readonly body?: Uint8Array | string;
  readonly jsonBody?: unknown;
  readonly contentType?: string;
}) {
  return yield* Effect.tryPromise({
    try: () => fetchRelayAdminJson<T>(input),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Relay release upload failed (${input.method} ${input.url}): ${String(cause)}`,
      }),
  });
});

const uploadFileToRelayR2 = Effect.fn("releasePortalMac.uploadFileToRelayR2")(function* (input: {
  readonly relayUrl: string;
  readonly adminSecret: string;
  readonly filePath: string;
}) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const key = path.basename(input.filePath);
  const stat = yield* fs.stat(input.filePath);
  const size = Number(stat.size);
  const base = input.relayUrl.replace(/\/+$/u, "");

  if (size <= MULTIPART_THRESHOLD_BYTES) {
    yield* Effect.log(
      `[portal-mac] Uploading ${key} (${(size / (1024 * 1024)).toFixed(2)} MB) to R2...`,
    );
    const bytes = yield* fs.readFile(input.filePath);
    yield* relayAdminFetchJson({
      url: `${base}/v1/releases/admin/objects/${encodeURIComponent(key)}`,
      method: "PUT",
      adminSecret: input.adminSecret,
      body: bytes,
    });
    return;
  }

  const totalParts = Math.ceil(size / MULTIPART_CHUNK_BYTES);
  yield* Effect.log(
    `[portal-mac] Multipart uploading ${key} (${(size / (1024 * 1024)).toFixed(2)} MB, ${totalParts} parts) to R2...`,
  );
  const created = yield* relayAdminFetchJson<{ readonly key: string; readonly uploadId: string }>({
    url: `${base}/v1/releases/admin/multipart/create`,
    method: "POST",
    adminSecret: input.adminSecret,
    jsonBody: { key },
  });

  const parts = yield* Effect.tryPromise({
    try: () =>
      uploadMultipartPartsToRelay({
        base,
        adminSecret: input.adminSecret,
        key,
        uploadId: created.uploadId,
        filePath: input.filePath,
        size,
        totalParts,
      }),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Multipart upload failed for ${key}: ${String(cause)}`,
      }),
  }).pipe(
    Effect.tapError(() =>
      relayAdminFetchJson({
        url: `${base}/v1/releases/admin/multipart/abort`,
        method: "POST",
        adminSecret: input.adminSecret,
        jsonBody: { key, uploadId: created.uploadId },
      }).pipe(Effect.ignore),
    ),
  );

  yield* relayAdminFetchJson({
    url: `${base}/v1/releases/admin/multipart/complete`,
    method: "POST",
    adminSecret: input.adminSecret,
    jsonBody: { key, uploadId: created.uploadId, parts },
  });
});

const publishReleaseToRelayR2 = Effect.fn("releasePortalMac.publishReleaseToRelayR2")(
  function* (input: {
    readonly relayUrl: string;
    readonly adminSecret: string;
    readonly binaryPaths: ReadonlyArray<string>;
    readonly manifestPaths: ReadonlyArray<string>;
    readonly keepVersions: number;
  }) {
    // Upload binaries & blockmaps first so manifests never point at missing objects.
    for (const filePath of [...input.binaryPaths, ...input.manifestPaths]) {
      yield* uploadFileToRelayR2({
        relayUrl: input.relayUrl,
        adminSecret: input.adminSecret,
        filePath,
      });
    }

    const base = input.relayUrl.replace(/\/+$/u, "");
    const listed = yield* relayAdminFetchJson<{
      readonly objects: ReadonlyArray<{ readonly key: string }>;
    }>({
      url: `${base}/v1/releases/admin/objects`,
      method: "GET",
      adminSecret: input.adminSecret,
    });
    const staleKeys = selectStaleReleaseKeys(
      listed.objects.map((entry) => entry.key),
      input.keepVersions,
    );
    for (const staleKey of staleKeys) {
      yield* Effect.log(`[portal-mac] Pruning old R2 release asset ${staleKey}...`);
      yield* relayAdminFetchJson({
        url: `${base}/v1/releases/admin/objects/${encodeURIComponent(staleKey)}`,
        method: "DELETE",
        adminSecret: input.adminSecret,
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning(`[portal-mac] Could not prune ${staleKey}: ${error.message}`),
        ),
      );
    }
  },
);

const releasePortalMac = Effect.fn("releasePortalMac")(function* (input: {
  readonly version: string;
  readonly envFile: string;
  readonly relayEnvFile: string;
  readonly outputDir: string | undefined;
  readonly notes: string | undefined;
  readonly notesFile: string | undefined;
  readonly gitRemote: string;
  readonly bridgeGithubRepo: string | undefined;
  readonly bridgeGitRemote: string | undefined;
  readonly keepVersions: number;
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
      message: `Invalid release version '${input.version}'. Expected semver like 0.1.14001.`,
    });
  }

  const signing = yield* loadSigningEnv(input.envFile, input.relayEnvFile);
  const t3ConnectEnv = resolvePortalT3ConnectEnv(process.env);
  const outputDir = path.resolve(
    repoRoot,
    input.outputDir ?? path.join("release", "portal", validatedVersion),
  );
  const tagName = `v${validatedVersion}`;
  const usePrivateR2 = Boolean(signing.updateFeedUrl && signing.updateFeedToken);

  if (!input.dryRun && usePrivateR2 && !signing.relayAdminSecret) {
    return yield* new PortalReleaseConfigError({
      message: `RELAY_ADMIN_SECRET is required to upload releases to ${t3ConnectEnv.T3CODE_RELAY_URL} (checked ${input.envFile}, ${input.relayEnvFile}, and env).`,
    });
  }

  const githubPublishRepo =
    input.bridgeGithubRepo?.trim() || (usePrivateR2 ? undefined : signing.updateRepository);
  if (!input.dryRun && githubPublishRepo) {
    const existing = yield* runCapturedCommand(
      ChildProcess.make("gh", ["release", "view", tagName, "--repo", githubPublishRepo], {
        env: { ...process.env, GH_PAGER: "cat" },
      }),
    );
    if (existing.exitCode === 0) {
      return yield* new PortalReleaseConfigError({
        message: `GitHub release ${tagName} already exists on ${githubPublishRepo}. Bump the version instead of overwriting an existing release.`,
      });
    }
  }

  const changelogBullets = yield* resolveReleaseChangelog({
    repoRoot,
    version: validatedVersion,
    notes: input.notes,
    notesFile: input.notesFile,
  });

  if (!input.skipBuild) {
    yield* Effect.log(
      `[portal-mac] Building shared web/server/desktop bundles (${validatedVersion})...`,
    );
    yield* buildDesktopBundles(repoRoot, validatedVersion, input.verbose, {
      ...t3ConnectEnv,
      T3CODE_DESKTOP_UPDATE_REPOSITORY: signing.updateRepository,
      ...(signing.updateFeedUrl ? { T3CODE_DESKTOP_UPDATE_FEED_URL: signing.updateFeedUrl } : {}),
      ...(signing.updateFeedToken
        ? { T3CODE_DESKTOP_UPDATE_FEED_TOKEN: signing.updateFeedToken }
        : {}),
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

  const mergedManifestBase = yield* Effect.try({
    try: () => mergePlatformUpdateManifests("mac", arm64Result.manifest, x64Result.manifest),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Could not merge arm64 and x64 latest-mac.yml manifests: ${String(cause)}`,
      }),
  });
  const mergedManifest: UpdateManifest = {
    ...mergedManifestBase,
    extras: {
      ...mergedManifestBase.extras,
      releaseNotes: changelogBullets,
    },
  };
  const serializedManifest = yield* Effect.try({
    try: () => serializePlatformUpdateManifest("mac", mergedManifest),
    catch: (cause) =>
      new PortalReleaseConfigError({
        message: `Could not serialize merged latest-mac.yml manifest: ${String(cause)}`,
      }),
  });

  yield* fs.remove(outputDir, { recursive: true, force: true }).pipe(Effect.ignore);
  yield* fs.makeDirectory(outputDir, { recursive: true });

  const binaryPaths: string[] = [];
  const downloads: Array<{
    readonly arch: MacArch;
    readonly label: string;
    readonly filename: string;
    readonly size: number;
  }> = [];
  for (const result of [arm64Result, x64Result]) {
    for (const sourcePath of [result.dmgPath, result.zipPath, result.zipBlockmapPath]) {
      if (!sourcePath) continue;
      const destPath = path.join(outputDir, path.basename(sourcePath));
      yield* fs.copyFile(sourcePath, destPath);
      binaryPaths.push(destPath);
      if (sourcePath === result.dmgPath) {
        const dmgStat = yield* fs.stat(destPath);
        downloads.push({
          arch: result.arch,
          label: result.arch === "arm64" ? "Apple Silicon" : "Intel",
          filename: path.basename(destPath),
          size: Number(dmgStat.size),
        });
      }
    }
  }

  const mergedManifestPath = path.join(outputDir, "latest-mac.yml");
  yield* fs.writeFileString(mergedManifestPath, serializedManifest);

  const latestDownloadsPath = path.join(outputDir, "latest-downloads.json");
  yield* fs.writeFileString(
    latestDownloadsPath,
    encodePrettyJson({
      version: validatedVersion,
      releaseDate: mergedManifest.releaseDate,
      releaseNotes: changelogBullets,
      downloads,
    }),
  );

  const manifestPaths = [mergedManifestPath, latestDownloadsPath];
  const githubAssetPaths = [...binaryPaths, mergedManifestPath];

  yield* Effect.log(`[portal-mac] Release assets ready in ${outputDir}:`);
  for (const assetPath of [...binaryPaths, ...manifestPaths]) {
    const stat = yield* fs.stat(assetPath);
    const sizeMb = (Number(stat.size) / (1024 * 1024)).toFixed(2);
    yield* Effect.log(`  - ${path.basename(assetPath)} (${sizeMb} MB)`);
  }
  yield* Effect.log(`[portal-mac] Changelog:\n${changelogBullets}`);

  const headSha = (yield* runCheckedCommand(
    ChildProcess.make("git", ["rev-parse", "HEAD"], { cwd: repoRoot }),
    {
      label: "git rev-parse HEAD",
      verbose: false,
    },
  )).stdout.trim();

  const githubReleaseBody = [
    `## What's changed`,
    "",
    changelogBullets,
    "",
    `## Download Portal ${validatedVersion}`,
    "",
    `- **Mac (Apple Silicon — M1 / M2 / M3 / M4):** download \`Portal-${validatedVersion}-arm64.dmg\`, double-click it, and drag **Portal** into **Applications**.`,
    `- **Mac (Intel):** download \`Portal-${validatedVersion}-x64.dmg\`, double-click it, and drag **Portal** into **Applications**.`,
    "",
    "Mac builds are signed and notarized by Apple.",
  ].join("\n");

  if (input.dryRun) {
    yield* Effect.log(`[portal-mac] --dry-run enabled; skipping publish.`);
    if (usePrivateR2) {
      yield* Effect.log(
        `[portal-mac] Would upload ${binaryPaths.length + manifestPaths.length} assets to private R2 via ${t3ConnectEnv.T3CODE_RELAY_URL} (keeping latest ${input.keepVersions} releases).`,
      );
    }
    if (githubPublishRepo) {
      yield* Effect.log(`[portal-mac] Would also publish GitHub release to ${githubPublishRepo}.`);
    }
    return;
  }

  if (usePrivateR2 && signing.relayAdminSecret) {
    yield* publishReleaseToRelayR2({
      relayUrl: t3ConnectEnv.T3CODE_RELAY_URL,
      adminSecret: signing.relayAdminSecret,
      binaryPaths,
      manifestPaths,
      keepVersions: input.keepVersions,
    });
    yield* Effect.log(
      `[portal-mac] Published ${tagName} to private R2 (${signing.updateFeedUrl}).`,
    );
  }

  yield* Effect.log(
    `[portal-mac] Tagging and pushing ${tagName} (${headSha}) to ${input.gitRemote}...`,
  );
  yield* runCheckedCommand(
    ChildProcess.make("git", ["tag", "-f", tagName, headSha], { cwd: repoRoot }),
    {
      label: `git tag ${tagName}`,
      verbose: input.verbose,
    },
  );
  yield* runCheckedCommand(
    ChildProcess.make("git", ["push", input.gitRemote, `refs/tags/${tagName}`], { cwd: repoRoot }),
    {
      label: `git push ${input.gitRemote} refs/tags/${tagName}`,
      verbose: true,
    },
  );

  if (githubPublishRepo) {
    const bridgeRemote = input.bridgeGitRemote?.trim();
    if (bridgeRemote && bridgeRemote !== input.gitRemote) {
      yield* runCheckedCommand(
        ChildProcess.make("git", ["push", bridgeRemote, `refs/tags/${tagName}`], {
          cwd: repoRoot,
        }),
        {
          label: `git push ${bridgeRemote} refs/tags/${tagName}`,
          verbose: true,
        },
      );
    }
    const ghArgs = [
      "release",
      "create",
      tagName,
      ...githubAssetPaths,
      "--repo",
      githubPublishRepo,
      "--verify-tag",
      "--latest",
      "--title",
      `${EXPECTED_PRODUCT_NAME} ${validatedVersion}`,
      "--notes",
      githubReleaseBody,
    ];
    yield* Effect.log(`[portal-mac] Publishing ${tagName} to GitHub (${githubPublishRepo})...`);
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
    yield* Effect.log(`[portal-mac] Published GitHub release: ${published.stdout.trim()}`);
  }
});

const releasePortalMacCommand = Command.make(
  "release-portal-mac",
  {
    buildVersion: Flag.String("build-version").pipe(
      Flag.withDescription("Release version to build and publish (for example 0.1.14001)."),
    ),
    envFile: Flag.String("env-file").pipe(
      Flag.withDescription("Path to signing env file."),
      Flag.withDefault(DEFAULT_ENV_FILE),
    ),
    relayEnvFile: Flag.String("relay-env-file").pipe(
      Flag.withDescription("Path to relay env file for RELAY_ADMIN_SECRET / feed token fallback."),
      Flag.withDefault(DEFAULT_RELAY_ENV_FILE),
    ),
    outputDir: Flag.String("output-dir").pipe(
      Flag.withDescription("Output directory for final release assets."),
      Flag.optional,
    ),
    notes: Flag.String("notes").pipe(
      Flag.withDescription("Explicit markdown changelog bullets overriding git log generation."),
      Flag.optional,
    ),
    notesFile: Flag.String("notes-file").pipe(
      Flag.withDescription("Path to a markdown file with release notes."),
      Flag.optional,
    ),
    gitRemote: Flag.String("git-remote").pipe(
      Flag.withDescription("Git remote to push the release tag to."),
      Flag.withDefault("origin"),
    ),
    bridgeGithubRepo: Flag.String("bridge-github-repo").pipe(
      Flag.withDescription(
        "Optional GitHub owner/repo to also publish a bridge release to (for migrating legacy installs).",
      ),
      Flag.optional,
    ),
    bridgeGitRemote: Flag.String("bridge-git-remote").pipe(
      Flag.withDescription("Optional git remote to push the release tag to for a bridge release."),
      Flag.optional,
    ),
    keepVersions: Flag.Int("keep-versions").pipe(
      Flag.withDescription("Number of recent versions to retain in private R2 storage."),
      Flag.withDefault(DEFAULT_RETAINED_RELEASES),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription(
        "Build, sign, notarize, staple, and verify without publishing to R2 or GitHub.",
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
      relayEnvFile: input.relayEnvFile,
      outputDir: Option.getOrUndefined(input.outputDir),
      notes: Option.getOrUndefined(input.notes),
      notesFile: Option.getOrUndefined(input.notesFile),
      gitRemote: input.gitRemote,
      bridgeGithubRepo: Option.getOrUndefined(input.bridgeGithubRepo),
      bridgeGitRemote: Option.getOrUndefined(input.bridgeGitRemote),
      keepVersions: input.keepVersions,
      dryRun: input.dryRun,
      skipBuild: input.skipBuild,
      verbose: input.verbose,
    }),
).pipe(
  Command.withDescription(
    "Build, sign, notarize, staple, merge manifests with changelogs, and publish dual-arch macOS Portal releases to private R2.",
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
