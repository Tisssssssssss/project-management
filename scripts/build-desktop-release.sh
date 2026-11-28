#!/bin/bash
set -euo pipefail
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 12)) { console.error("需要 Node.js 22.12 或更高版本"); process.exit(1); }'


root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
commit="$(git -C "$root" rev-parse --verify "${1:-HEAD}^{commit}")"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/yantai-release.XXXXXXXX")"
publish=""
cleanup() {
  rm -rf "$scratch"
  if [[ -n "$publish" ]]; then rm -rf "$publish"; fi
}
trap cleanup EXIT

git -C "$root" archive "$commit" | tar -xf - -C "$scratch"
cd "$scratch"
version="$(node -p 'require("./mac-app/package.json").version')"
destination="$root/release/out/$version-${commit:0:8}"
if [[ -e "$destination" ]]; then
  echo "发行目录已存在：$destination" >&2
  exit 1
fi

npm --prefix mac-app ci --no-audit --no-fund
node mac-app/node_modules/electron/install.js
npm --prefix win-app ci --no-audit --no-fund
npm --prefix mac-app run build
npm --prefix win-app run build

mac_app="$scratch/mac-app/out/砚台泼墨.app"
windows_setup="$scratch/win-app/out/YantaiInk-Setup-$version-x64.exe"
codesign --verify --strict --deep "$mac_app"
mac_version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$mac_app/Contents/Info.plist")"
[[ "$mac_version" == "$version" && -s "$windows_setup" ]]
mkdir -p "$root/release/out"
publish="$(mktemp -d "$root/release/out/.staging.XXXXXXXX")"
ditto -c -k --keepParent "$mac_app" "$publish/YantaiInk-$version-mac.zip"
cp "$windows_setup" "$publish/"
node "$scratch/scripts/verify-desktop-release.cjs" "$publish" "$version" "$commit"
mv "$publish" "$destination"
publish=""
printf '%s\n' "$destination"
