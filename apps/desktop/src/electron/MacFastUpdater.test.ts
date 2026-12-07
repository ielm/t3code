// @effect-diagnostics nodeBuiltinImport:off -- Exercises real filesystem staging, atomic mv swap, and mock tool binaries.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";

import {
  checkFastMacUpdateEligibility,
  parseDesignatedRequirement,
  resolveRunningAppBundlePath,
  tryInstallMacUpdateFast,
  type MacInstallPhase,
} from "./MacFastUpdater.ts";

function makeTempDir(prefix: string): string {
  return NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
}

function writeExecutable(filePath: string, script: string): void {
  NodeFS.writeFileSync(filePath, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

function waitForFile(filePath: string): Promise<string> {
  return new Promise((resolve) => {
    const dir = NodePath.dirname(filePath);
    const name = NodePath.basename(filePath);
    const tryRead = () => {
      try {
        return NodeFS.readFileSync(filePath, "utf8");
      } catch {
        return null;
      }
    };
    const immediate = tryRead();
    if (immediate !== null) {
      resolve(immediate);
      return;
    }
    const watcher = NodeFS.watch(dir, (_event, changedName) => {
      if (changedName !== name) return;
      const content = tryRead();
      if (content === null) return;
      watcher.close();
      resolve(content);
    });
  });
}

describe("MacFastUpdater", () => {
  it("resolves canonical .app bundle paths and rejects non-bundle executables", () => {
    assert.strictEqual(
      resolveRunningAppBundlePath("/Applications/Portal.app/Contents/MacOS/Portal"),
      "/Applications/Portal.app",
    );
    assert.isNull(resolveRunningAppBundlePath("/usr/local/bin/portal"));
    assert.isNull(resolveRunningAppBundlePath("/Applications/Portal/Contents/MacOS/Portal"));
    assert.isNull(resolveRunningAppBundlePath(""));
  });

  it("parses designated requirements from codesign output", () => {
    const output = [
      "Executable=/Applications/Portal.app/Contents/MacOS/Portal",
      'designated => identifier "com.ielm.portal" and anchor apple generic and certificate leaf[subject.OU] = "8UPSB797V4"',
    ].join("\n");
    assert.strictEqual(
      parseDesignatedRequirement(output),
      'identifier "com.ielm.portal" and anchor apple generic and certificate leaf[subject.OU] = "8UPSB797V4"',
    );
    assert.isNull(parseDesignatedRequirement("Executable=/Applications/Portal.app"));
  });

  it("checks eligibility and falls back for non-canonical, translocated, or missing-zip installs", () => {
    const root = makeTempDir("t3-mac-fast-elig-");
    try {
      const appDir = NodePath.join(root, "Portal.app");
      const execPath = NodePath.join(appDir, "Contents", "MacOS", "Portal");
      NodeFS.mkdirSync(NodePath.dirname(execPath), { recursive: true });
      NodeFS.writeFileSync(execPath, "");
      const zipPath = NodePath.join(root, "Portal-update.zip");
      NodeFS.writeFileSync(zipPath, "zip");

      const eligible = checkFastMacUpdateEligibility({
        platform: "darwin",
        isPackaged: true,
        execPath,
        zipPath,
        tmpDir: root,
      });
      assert.isTrue(eligible.eligible);

      const missingZip = checkFastMacUpdateEligibility({
        platform: "darwin",
        isPackaged: true,
        execPath,
        zipPath: NodePath.join(root, "missing.zip"),
        tmpDir: root,
      });
      assert.deepEqual(missingZip, { eligible: false, reason: "zip-missing" });

      const symlinkApp = NodePath.join(root, "PortalLink.app");
      NodeFS.symlinkSync(appDir, symlinkApp);
      const nonCanonical = checkFastMacUpdateEligibility({
        platform: "darwin",
        isPackaged: true,
        execPath: NodePath.join(symlinkApp, "Contents", "MacOS", "Portal"),
        zipPath,
        tmpDir: root,
      });
      assert.deepEqual(nonCanonical, { eligible: false, reason: "target-bundle-not-canonical" });

      const translocatedDir = NodePath.join(root, "AppTranslocation", "ABC", "d", "Portal.app");
      const translocatedExec = NodePath.join(translocatedDir, "Contents", "MacOS", "Portal");
      NodeFS.mkdirSync(NodePath.dirname(translocatedExec), { recursive: true });
      NodeFS.writeFileSync(translocatedExec, "");
      const translocated = checkFastMacUpdateEligibility({
        platform: "darwin",
        isPackaged: true,
        execPath: translocatedExec,
        zipPath,
        tmpDir: root,
      });
      assert.deepEqual(translocated, {
        eligible: false,
        reason: "translocated-or-mounted-volume",
      });
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("extracts, verifies, atomically swaps the bundle after exit, and relaunches", async () => {
    if (HostProcess.Platform.defaultValue() === "win32") return;
    const root = makeTempDir("t3-mac-fast-swap-");
    let dummyChild: NodeChildProcess.ChildProcess | undefined;
    try {
      const bin = NodePath.join(root, "bin");
      const tmp = NodePath.join(root, "tmp");
      const targetApp = NodePath.join(root, "Portal.app");
      const execPath = NodePath.join(targetApp, "Contents", "MacOS", "Portal");
      const zipPath = NodePath.join(root, "Portal-0.1.14.zip");
      const openedPath = NodePath.join(root, "opened.txt");
      const codesignArgsPath = NodePath.join(root, "codesign-args.txt");

      NodeFS.mkdirSync(bin, { recursive: true });
      NodeFS.mkdirSync(tmp, { recursive: true });
      NodeFS.mkdirSync(NodePath.dirname(execPath), { recursive: true });
      NodeFS.writeFileSync(execPath, "old-binary");
      NodeFS.writeFileSync(NodePath.join(targetApp, "Contents", "Info.plist"), "com.ielm.portal");
      NodeFS.writeFileSync(NodePath.join(targetApp, "Contents", "version.txt"), "0.1.13");
      NodeFS.writeFileSync(zipPath, "fake-zip");

      writeExecutable(
        NodePath.join(bin, "ditto"),
        `
stage_dir="$4"
mkdir -p "$stage_dir/Portal.app/Contents/MacOS"
printf 'new-binary' > "$stage_dir/Portal.app/Contents/MacOS/Portal"
printf 'com.ielm.portal' > "$stage_dir/Portal.app/Contents/Info.plist"
printf '0.1.14' > "$stage_dir/Portal.app/Contents/version.txt"
`,
      );
      writeExecutable(NodePath.join(bin, "plutil"), `cat "$6"`);
      writeExecutable(NodePath.join(bin, "xattr"), `exit 0`);
      writeExecutable(
        NodePath.join(bin, "codesign"),
        `
if [ "$1" = "-d" ]; then
  printf 'designated => identifier "com.ielm.portal" and anchor apple generic\\n'
  exit 0
fi
printf '%s\\n' "$@" > '${codesignArgsPath}'
exit 0
`,
      );
      writeExecutable(NodePath.join(bin, "open"), `printf '%s\\n' "$@" > '${openedPath}'`);

      // Dummy process standing in for the quitting Electron main process.
      dummyChild = NodeChildProcess.spawn("/bin/sleep", ["30"]);
      const dummyPid = dummyChild.pid!;

      const phases: Array<MacInstallPhase> = [];
      let proxyClosed = false;
      let beforeQuitEmitted = false;
      let quitCalled = false;

      const result = await tryInstallMacUpdateFast({
        updater: {
          downloadedUpdateHelper: { file: zipPath },
          closeServerIfExists: () => {
            proxyClosed = true;
          },
        },
        host: {
          isPackaged: true,
          emitBeforeQuitForUpdate: () => {
            beforeQuitEmitted = true;
          },
          quit: () => {
            quitCalled = true;
            dummyChild?.kill("SIGTERM");
          },
          exit: () => undefined,
        },
        isForceRunAfter: true,
        onPhase: (phase) => phases.push(phase),
        platform: "darwin",
        execPath,
        tmpDir: tmp,
        pid: dummyPid,
        tools: {
          ditto: NodePath.join(bin, "ditto"),
          plutil: NodePath.join(bin, "plutil"),
          xattr: NodePath.join(bin, "xattr"),
          codesign: NodePath.join(bin, "codesign"),
          open: NodePath.join(bin, "open"),
          sh: "/bin/sh",
        },
      });

      assert.deepEqual(result, { mode: "installed" });
      assert.deepEqual(phases, ["extracting", "verifying", "restarting"]);
      assert.isTrue(proxyClosed);
      assert.isTrue(beforeQuitEmitted);
      assert.isTrue(quitCalled);

      const opened = (await waitForFile(openedPath)).trim().split("\n");
      assert.deepEqual(opened, ["-n", targetApp]);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(targetApp, "Contents", "version.txt"), "utf8"),
        "0.1.14",
      );
      const codesignArgs = NodeFS.readFileSync(codesignArgsPath, "utf8").trim().split("\n");
      assert.include(codesignArgs, "--deep");
      assert.include(codesignArgs, "--strict");
      assert.include(codesignArgs, '=identifier "com.ielm.portal" and anchor apple generic');
    } finally {
      dummyChild?.kill("SIGKILL");
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("aborts cleanly without quitting or mutating target when code signature verification fails", async () => {
    if (HostProcess.Platform.defaultValue() === "win32") return;
    const root = makeTempDir("t3-mac-fast-reject-");
    try {
      const bin = NodePath.join(root, "bin");
      const tmp = NodePath.join(root, "tmp");
      const targetApp = NodePath.join(root, "Portal.app");
      const execPath = NodePath.join(targetApp, "Contents", "MacOS", "Portal");
      const zipPath = NodePath.join(root, "Portal-bad.zip");

      NodeFS.mkdirSync(bin, { recursive: true });
      NodeFS.mkdirSync(tmp, { recursive: true });
      NodeFS.mkdirSync(NodePath.dirname(execPath), { recursive: true });
      NodeFS.writeFileSync(execPath, "old-binary");
      NodeFS.writeFileSync(NodePath.join(targetApp, "Contents", "Info.plist"), "com.ielm.portal");
      NodeFS.writeFileSync(NodePath.join(targetApp, "Contents", "version.txt"), "0.1.13");
      NodeFS.writeFileSync(zipPath, "fake-zip");

      writeExecutable(
        NodePath.join(bin, "ditto"),
        `
stage_dir="$4"
mkdir -p "$stage_dir/Portal.app/Contents/MacOS"
printf 'com.ielm.portal' > "$stage_dir/Portal.app/Contents/Info.plist"
printf '0.1.14-bad' > "$stage_dir/Portal.app/Contents/version.txt"
`,
      );
      writeExecutable(NodePath.join(bin, "plutil"), `cat "$6"`);
      writeExecutable(NodePath.join(bin, "xattr"), `exit 0`);
      writeExecutable(
        NodePath.join(bin, "codesign"),
        `
if [ "$1" = "-d" ]; then
  printf 'designated => identifier "com.ielm.portal"\\n'
  exit 0
fi
printf 'invalid signature\\n' >&2
exit 1
`,
      );

      let quitCalled = false;
      let rejected: unknown;
      try {
        await tryInstallMacUpdateFast({
          updater: { downloadedUpdateHelper: { file: zipPath } },
          host: {
            isPackaged: true,
            emitBeforeQuitForUpdate: () => {
              quitCalled = true;
            },
            quit: () => {
              quitCalled = true;
            },
            exit: () => {
              quitCalled = true;
            },
          },
          isForceRunAfter: true,
          platform: "darwin",
          execPath,
          tmpDir: tmp,
          tools: {
            ditto: NodePath.join(bin, "ditto"),
            plutil: NodePath.join(bin, "plutil"),
            xattr: NodePath.join(bin, "xattr"),
            codesign: NodePath.join(bin, "codesign"),
            open: "/usr/bin/open",
            sh: "/bin/sh",
          },
        });
      } catch (error) {
        rejected = error;
      }

      assert.instanceOf(rejected, Error);
      assert.include((rejected as Error).message, "invalid signature");
      assert.isFalse(quitCalled);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(targetApp, "Contents", "version.txt"), "utf8"),
        "0.1.13",
      );
      assert.deepEqual(NodeFS.readdirSync(tmp), []);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
