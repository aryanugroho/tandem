#!/usr/bin/env bash
# Builds a signed update for installed copies of Tandem, and publishes it on GitHub Releases.
#   scripts/release.sh bump 0.2.0                 set the version in the app's config files (commit it in a PR)
#   scripts/release.sh --key PATH [options]       build dist/release/ for the version in the config; changes nothing online
#   scripts/release.sh --key PATH --publish       the same, then create the GitHub release (needs `gh auth login`)
# Options:
#   --key PATH                  the private update key (required; there is no default location)
#   --key-password-env NAME     name of the environment variable that holds the key's password (the password itself is never an argument)
#   --repo OWNER/NAME           where to publish (default aryanugroho/tandem; the app's update address in tauri.conf.json must match)
#   --out DIR                   where the files go (default dist/release; it is emptied first)
#   --publish                   create the GitHub release after the build
#   -h, --help
# Installed apps check https://github.com/aryanugroho/tandem/releases/latest/download/latest.json,
# and install only a download signed by the update key whose public half is in tauri.conf.json.
# The private key stays outside the repo: back it up. Without it no installed copy can update again.
set -euo pipefail
cd "$(dirname "$0")/.."

conf=apps/desktop/src-tauri/tauri.conf.json
cargo=apps/desktop/src-tauri/Cargo.toml
repo=aryanugroho/tandem
version() { node -p "JSON.parse(require('fs').readFileSync('$conf','utf8')).version"; }

if [ "${1:-}" = bump ]; then
  next="${2:-}"
  [[ "$next" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Usage: scripts/release.sh bump X.Y.Z" >&2; exit 2; }
  node -e "const f='$conf',s=require('fs'),c=JSON.parse(s.readFileSync(f,'utf8'));c.version='$next';s.writeFileSync(f,JSON.stringify(c,null,2)+'\n')"
  # Only the package's own version line, the first one in the file.
  /usr/bin/sed -i.bak "1,/^version = \".*\"/s/^version = \".*\"/version = \"$next\"/" "$cargo"
  rm -f "$cargo.bak"
  echo "Version is now $next in $conf and $cargo. Commit both (and Cargo.lock) in a PR, merge, then run scripts/release.sh."
  exit 0
fi

publish=0 key="" password_env="" out=dist/release
usage() { /usr/bin/sed -n '2,/^# Installed apps/p' "$0" | /usr/bin/sed '$d;s/^# \{0,1\}//'; }
while [ $# -gt 0 ]; do
  case "$1" in
    --publish) publish=1; shift ;;
    --key|--key-password-env|--repo|--out)
      [ $# -ge 2 ] && [[ "$2" != --* ]] || { echo "$1 needs a value." >&2; exit 2; }
      case "$1" in --key) key="$2" ;; --key-password-env) password_env="$2" ;; --repo) repo="$2" ;; --out) out="$2" ;; esac
      shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done
[ -n "$key" ] || { echo "Say where the update key is: --key PATH (see --help)." >&2; exit 2; }
[ -f "$key" ] || { echo "Missing the update key: $key" >&2; exit 1; }
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "--repo must look like OWNER/NAME." >&2; exit 2; }
[ -z "$password_env" ] || [[ "$password_env" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "--key-password-env takes the name of a variable, not the password." >&2; exit 2; }
password=""
[ -z "$password_env" ] || password="${!password_env:-}"
[ -n "$out" ] && [ "$out" != / ] && [ "$out" != . ] && [ "$out" != "$HOME" ] || { echo "--out must be a folder made for this." >&2; exit 2; }
[ "$(uname -m)" = arm64 ] || { echo "Needs an Apple silicon Mac." >&2; exit 1; }
if [ "$publish" = 1 ]; then
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "Publish from main." >&2; exit 1; }
  [ -z "$(git status --porcelain -- . ':!.github')" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
  git fetch -q origin main
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "main is not the same as origin/main." >&2; exit 1; }
  command -v gh >/dev/null && gh auth status >/dev/null 2>&1 || { echo "Run: gh auth login" >&2; exit 1; }
fi

v="$(version)"
echo "==> Building Tandem $v"
npx -y pnpm@12.29.0 install --frozen-lockfile
# The build and every dependency script in it never see the update key: it signs a finished file below.
npx -y pnpm@12.29.0 app

bundle=apps/desktop/src-tauri/target/release/bundle/macos
[ -d "$bundle/Tandem.app" ] || { echo "The build made no app." >&2; exit 1; }
rm -rf "$out" && mkdir -p "$out"
COPYFILE_DISABLE=1 tar -czf "$out/Tandem.app.tar.gz" -C "$bundle" Tandem.app
# Only the signer runs with the key, in an empty environment, straight from the installed CLI (no npx, no package scripts).
env -i PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" HOME="$HOME" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$password" \
  "$PWD/apps/desktop/node_modules/.bin/tauri" signer sign -f "$key" "$out/Tandem.app.tar.gz" >/dev/null
[ -s "$out/Tandem.app.tar.gz.sig" ] || { echo "Signing the update failed." >&2; exit 1; }
ditto -c -k --keepParent "$bundle/Tandem.app" "$out/Tandem.zip"
node -e "
const s=require('fs');
s.writeFileSync('$out/latest.json', JSON.stringify({
  version: '$v',
  pub_date: new Date().toISOString(),
  platforms: { 'darwin-aarch64': {
    signature: s.readFileSync('$out/Tandem.app.tar.gz.sig','utf8').trim(),
    url: 'https://github.com/$repo/releases/download/v$v/Tandem.app.tar.gz',
  } },
}, null, 2) + '\n');
"
echo "==> Ready in $out: Tandem.app.tar.gz (the update), Tandem.zip (first install), latest.json"

cmd=(gh release create "v$v" "$out/Tandem.app.tar.gz" "$out/latest.json" "$out/Tandem.zip" --repo "$repo" --target main --title "Tandem $v" --generate-notes)
if [ "$publish" = 1 ]; then
  "${cmd[@]}"
  echo "==> Published v$v. Installed copies pick it up within a day, or at Settings > General > Check."
else
  echo "Nothing was published. To publish: scripts/release.sh --key PATH --publish   (runs: ${cmd[*]})"
fi
