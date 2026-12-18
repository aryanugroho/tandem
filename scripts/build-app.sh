#!/usr/bin/env bash
# Builds Tandem.app on this Mac with an ad-hoc signature (no Apple Developer ID needed).
#   scripts/build-app.sh          build into dist/Tandem.app
#   scripts/build-app.sh --open   build, then open it
#   scripts/build-app.sh --zip    build, then also write dist/Tandem.zip to send to another Mac
set -euo pipefail
cd "$(dirname "$0")/.."

open_after=0 zip_after=0
for flag in "$@"; do
  case "$flag" in
    --open) open_after=1 ;;
    --zip) zip_after=1 ;;
    *) echo "Unknown option: $flag (use --open or --zip)" >&2; exit 2 ;;
  esac
done

fail() { echo "Missing: $1" >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || fail "macOS (Tandem is macOS only)"
[ "$(uname -m)" = arm64 ] || fail "an Apple silicon Mac (the bundled daemon is arm64 only for now)"
command -v node >/dev/null || fail "Node 26 or newer (https://nodejs.org)"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 26 ] || fail "Node 26 or newer (found $(node -v))"
command -v cargo >/dev/null || fail "Rust (https://rustup.rs)"
xcode-select -p >/dev/null 2>&1 || fail "Xcode command line tools (run: xcode-select --install)"

pnpm() { npx -y pnpm@12.29.0 "$@"; }

echo "==> Installing dependencies"
pnpm install --frozen-lockfile

echo "==> Building the app (first build takes several minutes)"
pnpm app

built=apps/desktop/src-tauri/target/release/bundle/macos/Tandem.app
[ -d "$built" ] || { echo "Build finished but $built is missing." >&2; exit 1; }
mkdir -p dist
rm -rf dist/Tandem.app
ditto "$built" dist/Tandem.app
codesign --verify --deep --strict dist/Tandem.app
echo "==> Signature: $(codesign -dv dist/Tandem.app 2>&1 | /usr/bin/grep '^Signature=')"

if [ "$zip_after" = 1 ]; then
  rm -f dist/Tandem.zip
  ditto -c -k --keepParent dist/Tandem.app dist/Tandem.zip
  echo "==> Wrote dist/Tandem.zip"
fi

cat <<EOF

Built: $PWD/dist/Tandem.app

Open it:      open dist/Tandem.app
Move it:      cp -R dist/Tandem.app /Applications/

It is signed ad-hoc, not by Apple, so Gatekeeper blocks it ONLY when it carries a download
quarantine flag (a copy sent by AirDrop, Slack or a browser). An app you built here opens normally.
If macOS says it "can't be opened" or "is damaged", do one of:
  1. System Settings > Privacy & Security > scroll to the message about Tandem > Open Anyway.
  2. Or remove the flag:  xattr -dr com.apple.quarantine /Applications/Tandem.app
Right-click > Open also works once on macOS before 15.

Then add your provider key in Settings > Providers (kept in the macOS Keychain).
EOF

[ "$open_after" = 1 ] && open dist/Tandem.app || true
