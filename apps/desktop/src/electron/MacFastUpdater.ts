// @effect-diagnostics nodeBuiltinImport:off -- Stages and verifies a downloaded macOS .app bundle before atomically swapping it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

export type MacInstallPhase = "extracting" | "verifying" | "restarting";

export interface MacFastUpdaterInternals {
  readonly downloadedUpdateHelper: { readonly file: string | null } | null;
  readonly _logger?: {
    readonly info?: (message: string) => void;
    readonly warn?: (message: string) => void;
    readonly error?: (message: string) => void;
  } | null;
  closeServerIfExists?: () => void;
}

export interface MacFastUpdaterTools {
  readonly ditto: string;
  readonly plutil: string;
  readonly xattr: string;
  readonly codesign: string;
  readonly open: string;
  readonly sh: string;
}

const DEFAULT_MAC_TOOLS: MacFastUpdaterTools = {
  ditto: "/usr/bin/ditto",
  plutil: "/usr/bin/plutil",
  xattr: "/usr/bin/xattr",
  codesign: "/usr/bin/codesign",
  open: "/usr/bin/open",
  sh: "/bin/sh",
};

export interface MacFastUpdaterElectronHost {
  readonly isPackaged: boolean;
  readonly quit: () => void;
  readonly exit: (exitCode: number) => void;
  readonly emitBeforeQuitForUpdate: () => void;
}

export type MacFastInstallResult =
  | { readonly mode: "installed" }
  | { readonly mode: "fallback"; readonly reason: string };

export type MacFastEligibilityResult =
  | {
      readonly eligible: true;
      readonly targetAppPath: string;
      readonly zipPath: string;
      readonly tmpDir: string;
    }
  | { readonly eligible: false; readonly reason: string };

const QUIT_FORCE_EXIT_TIMEOUT_MS = 2_000;

export function resolveRunningAppBundlePath(execPath: string): string | null {
  if (!execPath) return null;
  const macOsDir = NodePath.dirname(execPath);
  if (NodePath.basename(macOsDir) !== "MacOS") return null;
  const contentsDir = NodePath.dirname(macOsDir);
  if (NodePath.basename(contentsDir) !== "Contents") return null;
  const bundlePath = NodePath.dirname(contentsDir);
  if (!bundlePath.endsWith(".app") || bundlePath === ".app") return null;
  return bundlePath;
}

export function parseDesignatedRequirement(codesignOutput: string): string | null {
  const match = codesignOutput.match(/designated\s*=>\s*(.+)/u);
  const requirement = match?.[1]?.trim();
  return requirement && requirement.length > 0 ? requirement : null;
}

export function checkFastMacUpdateEligibility(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly zipPath: string | null;
  readonly tmpDir: string;
}): MacFastEligibilityResult {
  if (input.platform !== "darwin") {
    return { eligible: false, reason: "not-darwin" };
  }
  if (!input.isPackaged) {
    return { eligible: false, reason: "not-packaged" };
  }
  if (!input.zipPath) {
    return { eligible: false, reason: "missing-zip-path" };
  }
  try {
    if (!NodeFS.statSync(input.zipPath).isFile()) {
      return { eligible: false, reason: "zip-not-regular-file" };
    }
  } catch {
    return { eligible: false, reason: "zip-missing" };
  }

  const rawBundlePath = resolveRunningAppBundlePath(input.execPath);
  if (rawBundlePath === null) {
    return { eligible: false, reason: "unrecognized-bundle-layout" };
  }

  let canonicalBundlePath: string;
  try {
    canonicalBundlePath = NodeFS.realpathSync(rawBundlePath);
  } catch {
    return { eligible: false, reason: "target-bundle-unresolvable" };
  }
  if (canonicalBundlePath !== rawBundlePath) {
    return { eligible: false, reason: "target-bundle-not-canonical" };
  }
  if (
    canonicalBundlePath.includes("/AppTranslocation/") ||
    canonicalBundlePath.startsWith("/Volumes/")
  ) {
    return { eligible: false, reason: "translocated-or-mounted-volume" };
  }

  const targetParentDir = NodePath.dirname(canonicalBundlePath);
  try {
    NodeFS.accessSync(targetParentDir, NodeFS.constants.W_OK);
    NodeFS.accessSync(canonicalBundlePath, NodeFS.constants.W_OK);
  } catch {
    return { eligible: false, reason: "target-not-writable" };
  }

  let canonicalTmpDir: string;
  try {
    canonicalTmpDir = NodeFS.realpathSync(input.tmpDir);
    if (NodeFS.statSync(targetParentDir).dev !== NodeFS.statSync(canonicalTmpDir).dev) {
      return { eligible: false, reason: "cross-volume-tmpdir" };
    }
  } catch {
    return { eligible: false, reason: "tmpdir-stat-failed" };
  }

  return {
    eligible: true,
    targetAppPath: canonicalBundlePath,
    zipPath: input.zipPath,
    tmpDir: canonicalTmpDir,
  };
}

function execFileAsync(
  file: string,
  args: ReadonlyArray<string>,
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      file,
      [...args],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || stdout || error.message).trim();
          reject(new Error(`${NodePath.basename(file)} failed: ${detail}`, { cause: error }));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

async function readBundleIdentifier(plutilPath: string, appPath: string): Promise<string> {
  const plistPath = NodePath.join(appPath, "Contents", "Info.plist");
  const { stdout } = await execFileAsync(plutilPath, [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    "-o",
    "-",
    plistPath,
  ]);
  const bundleId = stdout.trim();
  if (!bundleId) {
    throw new Error(`Empty CFBundleIdentifier in ${plistPath}`);
  }
  return bundleId;
}

async function findStagedAppBundle(stageDir: string): Promise<string> {
  const entries = await NodeFS.promises.readdir(stageDir, { withFileTypes: true });
  const appDirs = entries.filter((entry) => entry.isDirectory() && entry.name.endsWith(".app"));
  if (appDirs.length !== 1) {
    throw new Error(`Expected exactly one .app bundle in update archive, found ${appDirs.length}.`);
  }
  return NodePath.join(stageDir, appDirs[0]!.name);
}

// Positional args avoid shell interpolation:
// $1=oldPid $2=targetApp $3=stagedApp $4=backupApp $5=stageDir $6=backupDir $7=forceRelaunch $8=openBin
const MAC_ATOMIC_SWAP_SCRIPT = `
old_pid="$1"
target_app="$2"
staged_app="$3"
backup_app="$4"
stage_dir="$5"
backup_dir="$6"
force_relaunch="$7"
open_bin="$8"

relaunch() {
  if [ "$force_relaunch" = "1" ]; then
    "$open_bin" -n "$target_app" >/dev/null 2>&1 || {
      /bin/sleep 0.2
      "$open_bin" "$target_app" >/dev/null 2>&1 || true
    }
  fi
}

i=0
while kill -0 "$old_pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 600 ]; then
    /bin/rm -rf "$stage_dir" "$backup_dir" 2>/dev/null || true
    exit 1
  fi
  /bin/sleep 0.025
done

if ! /bin/mv "$target_app" "$backup_app" 2>/dev/null; then
  /bin/rm -rf "$stage_dir" "$backup_dir" 2>/dev/null || true
  relaunch
  exit 1
fi

if ! /bin/mv "$staged_app" "$target_app" 2>/dev/null; then
  /bin/mv "$backup_app" "$target_app" 2>/dev/null || true
  /bin/rm -rf "$stage_dir" "$backup_dir" 2>/dev/null || true
  relaunch
  exit 1
fi

relaunch
/bin/rm -rf "$stage_dir" "$backup_dir" 2>/dev/null || true
`;

export async function tryInstallMacUpdateFast(options: {
  readonly updater: MacFastUpdaterInternals;
  readonly host: MacFastUpdaterElectronHost;
  readonly isForceRunAfter: boolean;
  readonly onPhase?: (phase: MacInstallPhase) => void;
  readonly platform?: NodeJS.Platform;
  readonly execPath?: string;
  readonly tmpDir?: string;
  readonly pid?: number;
  readonly tools?: Partial<MacFastUpdaterTools>;
}): Promise<MacFastInstallResult> {
  const tools: MacFastUpdaterTools = { ...DEFAULT_MAC_TOOLS, ...options.tools };
  const eligibility = checkFastMacUpdateEligibility({
    platform: options.platform ?? HostProcess.Platform.defaultValue(),
    isPackaged: options.host.isPackaged,
    execPath: options.execPath ?? process.execPath,
    zipPath: options.updater.downloadedUpdateHelper?.file ?? null,
    tmpDir: options.tmpDir ?? NodeOS.tmpdir(),
  });
  if (!eligibility.eligible) {
    options.updater._logger?.info?.(
      `Fast macOS updater ineligible (${eligibility.reason}); falling back to Squirrel.Mac.`,
    );
    return { mode: "fallback", reason: eligibility.reason };
  }

  const { targetAppPath, zipPath, tmpDir } = eligibility;
  const stageDir = await NodeFS.promises.mkdtemp(NodePath.join(tmpDir, "portal-update-stage-"));
  await NodeFS.promises.chmod(stageDir, 0o700);
  let backupDir: string | null = null;
  let swapSpawned = false;

  try {
    options.onPhase?.("extracting");
    await execFileAsync(tools.ditto, ["-x", "-k", zipPath, stageDir]);
    const stagedAppPath = await findStagedAppBundle(stageDir);

    const [runningBundleId, stagedBundleId] = await Promise.all([
      readBundleIdentifier(tools.plutil, targetAppPath),
      readBundleIdentifier(tools.plutil, stagedAppPath),
    ]);
    if (runningBundleId !== stagedBundleId) {
      throw new Error(
        `Update bundle identifier "${stagedBundleId}" does not match running app "${runningBundleId}".`,
      );
    }

    // Remove quarantine if present so Gatekeeper/LaunchServices does not prompt or stall on launch.
    await execFileAsync(tools.xattr, ["-dr", "com.apple.quarantine", stagedAppPath]).catch(
      () => undefined,
    );

    options.onPhase?.("verifying");
    const reqResult = await execFileAsync(tools.codesign, ["-d", "-r", "-", targetAppPath]);
    const designatedRequirement = parseDesignatedRequirement(
      `${reqResult.stdout}\n${reqResult.stderr}`,
    );
    if (designatedRequirement === null) {
      throw new Error(
        `Could not determine designated code-signing requirement for ${targetAppPath}.`,
      );
    }
    await execFileAsync(tools.codesign, [
      "--verify",
      "--deep",
      "--strict",
      "-R",
      `=${designatedRequirement}`,
      stagedAppPath,
    ]);

    options.onPhase?.("restarting");
    backupDir = await NodeFS.promises.mkdtemp(NodePath.join(tmpDir, "portal-update-backup-"));
    await NodeFS.promises.chmod(backupDir, 0o700);
    const backupAppPath = NodePath.join(backupDir, NodePath.basename(targetAppPath));

    options.updater.closeServerIfExists?.();

    const child = NodeChildProcess.spawn(
      tools.sh,
      [
        "-c",
        MAC_ATOMIC_SWAP_SCRIPT,
        "portal-mac-updater",
        String(options.pid ?? process.pid),
        targetAppPath,
        stagedAppPath,
        backupAppPath,
        stageDir,
        backupDir,
        options.isForceRunAfter ? "1" : "0",
        tools.open,
      ],
      {
        detached: true,
        stdio: "ignore",
      },
    );
    child.unref();
    swapSpawned = true;

    options.host.emitBeforeQuitForUpdate();
    options.host.quit();
    // @effect-diagnostics-next-line globalTimers:off -- Unref'd process exit failsafe outside the Effect runtime.
    const forceExitTimer = setTimeout(() => {
      options.host.exit(0);
    }, QUIT_FORCE_EXIT_TIMEOUT_MS);
    forceExitTimer.unref();

    return { mode: "installed" };
  } catch (error) {
    if (!swapSpawned) {
      await NodeFS.promises.rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
      if (backupDir !== null) {
        await NodeFS.promises
          .rm(backupDir, { recursive: true, force: true })
          .catch(() => undefined);
      }
    }
    throw error;
  }
}
