#!/usr/bin/env bash
set -euo pipefail

# Safe migration helper for Ivan's Mac:
# - Never kills running apps (refuses to run while T3 Code / Portal is open)
# - Backs up ~/.t3/userdata/statev2.sqlite* before changing /Applications
# - Installs /Applications/Portal.app from a signed & notarized DMG
# - Moves /Applications/T3 Code (ielm).app to ~/.Trash
# - Optional --cleanup-sharpe removes legacy Portal (Nightly) & Sharpe app data
#   while preserving ~/.config/sharpe* and all keychain items.

usage() {
  cat <<'EOF'
Usage: scripts/install-portal-mac.sh [options]

Options:
  --dmg <path>        Path to a signed Portal-<version>-<arch>.dmg
                      (defaults to newest matching DMG under release/portal/)
  --cleanup-sharpe    Also remove /Applications/Portal (Nightly).app and approved
                      legacy Sharpe app data (never touches ~/.config/sharpe* or keychain)
  --yes               Skip interactive confirmation prompts
  -h, --help          Show this help
EOF
}

DMG_PATH=""
CLEANUP_SHARPE=0
ASSUME_YES=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dmg)
      DMG_PATH="${2:-}"
      shift 2
      ;;
    --cleanup-sharpe)
      CLEANUP_SHARPE=1
      shift
      ;;
    --yes)
      ASSUME_YES=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

ARCH="$(uname -m)"
if [[ "$ARCH" == "arm64" ]]; then
  DMG_ARCH="arm64"
else
  DMG_ARCH="x64"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -z "$DMG_PATH" ]]; then
  DMG_PATH="$(ls -t "$REPO_ROOT"/release/portal/*/Portal-*-"${DMG_ARCH}".dmg 2>/dev/null | head -n 1 || true)"
fi

if [[ -z "$DMG_PATH" || ! -f "$DMG_PATH" ]]; then
  echo "Could not find a Portal ${DMG_ARCH} DMG. Pass --dmg <path-to-dmg>." >&2
  exit 1
fi

# Ensure no Portal or T3 Code desktop app is currently running before modifying /Applications or backing up SQLite.
for proc_name in "Portal" "Portal (Beta)" "Portal (Nightly)" "T3 Code" "T3 Code (Beta)" "T3 Code (ielm)" "T3 Code (Nightly)"; do
  if pgrep -x "$proc_name" >/dev/null 2>&1; then
    echo "Refusing to continue while '$proc_name' is running. Quit it first (Cmd+Q), then rerun this script." >&2
    exit 1
  fi
done

echo "Verifying DMG signature and notarization: $DMG_PATH"
xcrun stapler validate "$DMG_PATH"
spctl --assess -vv --type open --context context:primary-signature "$DMG_PATH"

USERDATA_DIR="$HOME/.t3/userdata"
if [[ -f "$USERDATA_DIR/statev2.sqlite" ]]; then
  STAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP_DIR="$HOME/.t3/backups/statev2-$STAMP"
  mkdir -p "$BACKUP_DIR"
  for db_file in "$USERDATA_DIR"/statev2.sqlite*; do
    [[ -e "$db_file" ]] && cp -p "$db_file" "$BACKUP_DIR/"
  done
  echo "Backed up statev2.sqlite* to $BACKUP_DIR"
fi

MOUNT_DIR="$(mktemp -d /tmp/portal-install-mount.XXXXXX)"
cleanup_mount() {
  hdiutil detach "$MOUNT_DIR" -force >/dev/null 2>&1 || true
  rmdir "$MOUNT_DIR" >/dev/null 2>&1 || true
}
trap cleanup_mount EXIT

hdiutil attach -nobrowse -readonly -mountpoint "$MOUNT_DIR" "$DMG_PATH" >/dev/null
SOURCE_APP="$MOUNT_DIR/Portal.app"
if [[ ! -d "$SOURCE_APP" ]]; then
  echo "Mounted DMG does not contain Portal.app." >&2
  exit 1
fi

echo "Verifying Portal.app inside DMG..."
codesign --verify --deep --strict "$SOURCE_APP"
spctl --assess -vv --type execute "$SOURCE_APP"
xcrun stapler validate "$SOURCE_APP"

if [[ -d "/Applications/Portal.app" ]]; then
  echo "Replacing existing /Applications/Portal.app..."
  rm -rf "/Applications/Portal.app"
fi

echo "Installing /Applications/Portal.app..."
ditto "$SOURCE_APP" "/Applications/Portal.app"

OLD_FORK_APP="/Applications/T3 Code (ielm).app"
if [[ -d "$OLD_FORK_APP" ]]; then
  TRASH_TARGET="$HOME/.Trash/T3 Code (ielm)-$(date +%Y%m%d-%H%M%S).app"
  echo "Moving '$OLD_FORK_APP' to '$TRASH_TARGET'..."
  mv "$OLD_FORK_APP" "$TRASH_TARGET"
fi

if [[ "$CLEANUP_SHARPE" -eq 1 ]]; then
  TARGETS=(
    "/Applications/Portal (Nightly).app"
    "$HOME/.sharpe"
    "$HOME/.local/bin/sc"
    "$HOME/Library/Application Support/sharpe"
    "$HOME/Library/Application Support/sharpe-dev"
    "$HOME/Library/Preferences/com.sharpe.app.plist"
    "$HOME/Library/Preferences/com.sharpe.code.plist"
    "$HOME/Library/Preferences/com.sharpe.code.dev.sharpecodedevapp.plist"
    "$HOME/Library/Preferences/com.sharpe.code.dev.sharpecodeprodsandbox.plist"
    "$HOME/Library/Preferences/com.sharpe.code.dev.sharpecodestaging.plist"
    "$HOME/Library/Preferences/com.sharpe.code.dev.sharpecodestagingsandbox.plist"
  )
  EXISTING=()
  for target in "${TARGETS[@]}"; do
    if [[ -e "$target" || -L "$target" ]]; then
      EXISTING+=("$target")
    fi
  done

  if [[ ${#EXISTING[@]} -eq 0 ]]; then
    echo "No legacy Sharpe / Portal (Nightly) app data found to clean up."
  else
    echo ""
    echo "Legacy Sharpe / Portal (Nightly) paths to remove (preserving ~/.config/sharpe* and keychain):"
    for target in "${EXISTING[@]}"; do
      echo "  - $target"
    done
    if [[ "$ASSUME_YES" -ne 1 ]]; then
      read -r -p "Remove these paths? [y/N] " reply
      if [[ ! "$reply" =~ ^[Yy]$ ]]; then
        echo "Skipped cleanup."
        EXISTING=()
      fi
    fi
    for target in "${EXISTING[@]}"; do
      rm -rf "$target"
    done
    if [[ ${#EXISTING[@]} -gt 0 ]]; then
      echo "Removed ${#EXISTING[@]} legacy paths."
    fi
  fi
fi

echo ""
echo "Done! Launch /Applications/Portal.app whenever you're ready."
