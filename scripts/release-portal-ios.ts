#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - Release tooling reads env files and spawns Expo/Xcode via Node built-ins.

import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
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

import {
  PORTAL_T3_CONNECT_PUBLIC_DEFAULTS,
  expandHomePath,
  validateReleaseVersion,
} from "./release-portal-mac.ts";

const DEFAULT_ENV_FILE = "~/.config/portal/release.env";
const DEFAULT_IOS_VERSION = "1.0.0";
const BUILD_NUMBER_PATTERN = /^\d+$/u;

export class PortalIosReleaseError extends Schema.TaggedError<PortalIosReleaseError>()(
  "PortalIosReleaseError",
  {
    message: Schema.String,
  },
) {}

interface PortalIosSigningEnv {
  readonly appleTeamId: string;
  readonly appleApiKeyPath: string;
  readonly appleApiKeyId: string;
  readonly appleApiIssuer: string;
  readonly provisioningProfile: string | null;
}

const RepoRoot = Effect.service(Path.Path).pipe(
  Effect.flatMap((path) => path.fromFileUrl(new URL("..", import.meta.url))),
);

function parseIosSigningEnv(
  rawEnv: string,
  homeDir = NodeOS.homedir(),
): PortalIosSigningEnv | { readonly missing: ReadonlyArray<string> } {
  const parsed = NodeUtil.parseEnv(rawEnv);
  const read = (key: string) => parsed[key]?.trim() ?? "";
  const required = [
    "T3CODE_APPLE_TEAM_ID",
    "APPLE_API_KEY",
    "APPLE_API_KEY_ID",
    "APPLE_API_ISSUER",
  ] as const;
  const missing = required.filter((key) => read(key).length === 0);
  if (missing.length > 0) return { missing };
  const provisioningProfile = read("T3CODE_IOS_PROVISIONING_PROFILE");
  return {
    appleTeamId: read("T3CODE_APPLE_TEAM_ID"),
    appleApiKeyPath: expandHomePath(read("APPLE_API_KEY"), homeDir),
    appleApiKeyId: read("APPLE_API_KEY_ID"),
    appleApiIssuer: read("APPLE_API_ISSUER"),
    provisioningProfile: provisioningProfile.length > 0 ? provisioningProfile : null,
  };
}

function escapePlistXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildExportOptionsPlist(options: {
  readonly teamId: string;
  readonly upload: boolean;
  readonly bundleId: string;
  readonly provisioningProfile: string | null;
}): string {
  const manualSigningEntries = options.provisioningProfile
    ? `  <key>signingStyle</key>
  <string>manual</string>
  <key>signingCertificate</key>
  <string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>${escapePlistXml(options.bundleId)}</key>
    <string>${escapePlistXml(options.provisioningProfile)}</string>
  </dict>`
    : `  <key>signingStyle</key>
  <string>automatic</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>destination</key>
  <string>${options.upload ? "upload" : "export"}</string>
  <key>method</key>
  <string>app-store-connect</string>
${manualSigningEntries}
  <key>teamID</key>
  <string>${escapePlistXml(options.teamId)}</string>
  <key>stripSwiftSymbols</key>
  <true/>
  <key>uploadSymbols</key>
  <true/>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
</dict>
</plist>
`;
}

const runCommand = Effect.fn("portalIos.runCommand")(function* (options: {
  readonly label: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly verbose: boolean;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const mergedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) mergedEnv[k] = v;
  }
  for (const [k, v] of Object.entries(options.env ?? {})) {
    if (v !== undefined) mergedEnv[k] = v;
  }

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(options.command, [...options.args], {
          cwd: options.cwd,
          env: mergedEnv,
          stdout: options.verbose ? "inherit" : "pipe",
          stderr: options.verbose ? "inherit" : "pipe",
        }),
      );
      if (options.verbose) {
        const exitCode = yield* handle.exitCode;
        if (exitCode !== 0) {
          return yield* new PortalIosReleaseError({
            message: `${options.label} failed with exit code ${exitCode}.`,
          });
        }
        return "";
      }
      const collect = <E>(stream: Stream.Stream<Uint8Array, E>) =>
        Stream.runCollect(stream).pipe(
          Effect.map((chunks) => Buffer.concat(Array.from(chunks)).toString("utf8")),
          Effect.orElseSucceed(() => ""),
        );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [collect(handle.stdout), collect(handle.stderr), handle.exitCode],
        { concurrency: "unbounded" },
      );
      if (exitCode !== 0) {
        const tail = `${stdout}\n${stderr}`.trim().split("\n").slice(-60).join("\n");
        return yield* new PortalIosReleaseError({
          message: `${options.label} failed with exit code ${exitCode}:\n${tail}`,
        });
      }
      return stdout;
    }),
  );
});

const releasePortalIosCommand = Command.make(
  "release-portal-ios",
  {
    version: Flag.String("version").pipe(
      Flag.withDefault(DEFAULT_IOS_VERSION),
      Flag.withDescription("iOS marketing version (CFBundleShortVersionString), e.g. 1.0.0."),
    ),
    buildNumber: Flag.String("build-number").pipe(
      Flag.optional,
      Flag.withDescription("Numeric iOS build number (CFBundleVersion). Defaults to YYYYMMDDHHMM."),
    ),
    envFile: Flag.String("env-file").pipe(
      Flag.withDefault(DEFAULT_ENV_FILE),
      Flag.withDescription(
        "Env file with T3CODE_APPLE_TEAM_ID and App Store Connect API key vars.",
      ),
    ),
    skipUpload: Flag.Boolean("skip-upload").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Export signed .ipa locally without uploading to TestFlight."),
    ),
    disableExtensions: Flag.Boolean("disable-extensions").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Omit iOS Widgets and Share Extension targets for simplified provisioning.",
      ),
    ),
    skipPrebuild: Flag.Boolean("skip-prebuild").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Reuse existing apps/mobile/ios project without running expo prebuild."),
    ),
    provisioningProfile: Flag.String("provisioning-profile").pipe(
      Flag.optional,
      Flag.withDescription(
        "Manual App Store provisioning profile name for com.ielm.portal (or set T3CODE_IOS_PROVISIONING_PROFILE in release.env).",
      ),
    ),
    verbose: Flag.Boolean("verbose").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Stream Expo, CocoaPods, and xcodebuild output."),
    ),
  },
  Effect.fn("releasePortalIos")(function* (args) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const repoRoot = yield* RepoRoot;
    const mobileRoot = path.join(repoRoot, "apps", "mobile");
    const iosRoot = path.join(mobileRoot, "ios");

    const validVersion = validateReleaseVersion(args.version);
    if (!validVersion) {
      return yield* new PortalIosReleaseError({
        message: `Invalid --version "${args.version}". Expected semver like 1.0.0.`,
      });
    }

    const nowParts = DateTime.toPartsUtc(yield* DateTime.now);
    const defaultBuildNumber = [
      nowParts.year,
      String(nowParts.month).padStart(2, "0"),
      String(nowParts.day).padStart(2, "0"),
      String(nowParts.hour).padStart(2, "0"),
      String(nowParts.minute).padStart(2, "0"),
    ].join("");
    const buildNumber = Option.getOrElse(args.buildNumber, () => defaultBuildNumber).trim();
    if (!BUILD_NUMBER_PATTERN.test(buildNumber)) {
      return yield* new PortalIosReleaseError({
        message: `Invalid --build-number "${buildNumber}". Expected digits only.`,
      });
    }

    const envFilePath = expandHomePath(args.envFile);
    if (!(yield* fs.exists(envFilePath))) {
      return yield* new PortalIosReleaseError({
        message: `Signing env file not found at ${envFilePath}.`,
      });
    }
    const rawEnv = yield* fs.readFileString(envFilePath);
    const signing = parseIosSigningEnv(rawEnv);
    if ("missing" in signing) {
      return yield* new PortalIosReleaseError({
        message: `Missing required keys in ${envFilePath}: ${signing.missing.join(", ")}`,
      });
    }
    if (!(yield* fs.exists(signing.appleApiKeyPath))) {
      return yield* new PortalIosReleaseError({
        message: `App Store Connect API key file not found at ${signing.appleApiKeyPath}.`,
      });
    }

    const buildEnv: Record<string, string> = {
      APP_VARIANT: "production",
      T3CODE_MOBILE_VERSION: validVersion,
      T3CODE_MOBILE_BUILD_NUMBER: buildNumber,
      T3CODE_APPLE_TEAM_ID: signing.appleTeamId,
      T3CODE_MOBILE_ASSOCIATED_DOMAINS: "1",
      T3CODE_MOBILE_UPDATES_ENABLED: "0",
      T3CODE_IOS_DISABLE_EXTENSIONS: args.disableExtensions ? "1" : "0",
      T3CODE_RELAY_URL: PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_RELAY_URL,
      EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY:
        PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_CLERK_PUBLISHABLE_KEY,
      EXPO_PUBLIC_CLERK_JWT_TEMPLATE: PORTAL_T3_CONNECT_PUBLIC_DEFAULTS.T3CODE_CLERK_JWT_TEMPLATE,
      CI: "1",
    };

    if (!args.skipPrebuild) {
      yield* Effect.logInfo(
        `[portal-ios] Running expo prebuild for Portal ${validVersion} (${buildNumber})...`,
      );
      yield* runCommand({
        label: "expo prebuild",
        command: "pnpm",
        args: ["exec", "expo", "prebuild", "--platform", "ios", "--clean", "--no-install"],
        cwd: mobileRoot,
        env: buildEnv,
        verbose: args.verbose,
      });

      yield* Effect.logInfo("[portal-ios] Running CocoaPods install...");
      yield* runCommand({
        label: "pod install",
        command: "pod",
        args: ["install"],
        cwd: iosRoot,
        env: buildEnv,
        verbose: args.verbose,
      });
    }

    const releaseDir = path.join(
      repoRoot,
      "release",
      "portal-ios",
      `${validVersion}-${buildNumber}`,
    );
    yield* fs.makeDirectory(releaseDir, { recursive: true });
    const archivePath = path.join(releaseDir, "Portal.xcarchive");
    const exportPath = path.join(releaseDir, "export");
    const exportOptionsPath = path.join(releaseDir, "ExportOptions.plist");

    const provisioningProfile =
      Option.getOrElse(args.provisioningProfile, () => signing.provisioningProfile ?? "").trim() ||
      null;
    const ascAuthArgs = [
      ...(provisioningProfile ? [] : ["-allowProvisioningUpdates"]),
      "-authenticationKeyPath",
      signing.appleApiKeyPath,
      "-authenticationKeyID",
      signing.appleApiKeyId,
      "-authenticationKeyIssuerID",
      signing.appleApiIssuer,
    ];
    const currentPath = yield* Config.String("PATH").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    // Prepend /usr/bin so Xcode's /usr/bin/rsync -E does not invoke Homebrew GNU rsync as its server.
    const xcodeExportEnv: Record<string, string> = {
      ...buildEnv,
      PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${currentPath}`,
    };

    yield* Effect.logInfo(`[portal-ios] Archiving Portal.xcworkspace -> ${archivePath}...`);
    yield* runCommand({
      label: "xcodebuild archive",
      command: "xcodebuild",
      args: [
        "-workspace",
        path.join(iosRoot, "Portal.xcworkspace"),
        "-scheme",
        "Portal",
        "-configuration",
        "Release",
        "-destination",
        "generic/platform=iOS",
        "-archivePath",
        archivePath,
        `DEVELOPMENT_TEAM=${signing.appleTeamId}`,
        `MARKETING_VERSION=${validVersion}`,
        `CURRENT_PROJECT_VERSION=${buildNumber}`,
        "CODE_SIGN_STYLE=Automatic",
        "CODE_SIGNING_ALLOWED=NO",
        "archive",
      ],
      cwd: iosRoot,
      env: buildEnv,
      verbose: args.verbose,
    });

    yield* fs.writeFileString(
      exportOptionsPath,
      buildExportOptionsPlist({
        teamId: signing.appleTeamId,
        upload: !args.skipUpload,
        bundleId: "com.ielm.portal",
        provisioningProfile,
      }),
    );

    yield* Effect.logInfo(
      args.skipUpload
        ? `[portal-ios] Exporting signed IPA to ${exportPath}...`
        : "[portal-ios] Uploading Portal to TestFlight via App Store Connect...",
    );
    yield* runCommand({
      label: args.skipUpload ? "xcodebuild exportArchive" : "xcodebuild upload to TestFlight",
      command: "xcodebuild",
      args: [
        "-exportArchive",
        "-archivePath",
        archivePath,
        "-exportOptionsPlist",
        exportOptionsPath,
        "-exportPath",
        exportPath,
        ...ascAuthArgs,
      ],
      cwd: iosRoot,
      env: xcodeExportEnv,
      verbose: args.verbose,
    });

    yield* Effect.logInfo(
      args.skipUpload
        ? `[portal-ios] Export complete: ${exportPath}`
        : `[portal-ios] Uploaded Portal ${validVersion} (${buildNumber}) to TestFlight!`,
    );
  }),
);

if (import.meta.main) {
  Command.run(releasePortalIosCommand, { version: "1.0.0" }).pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, Logger.layer([Logger.consolePretty()]))),
    NodeRuntime.runMain,
  );
}
