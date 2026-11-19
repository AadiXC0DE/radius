#!/bin/bash
# Verify dylib ABI + original view reuse + relocatable resources without windows.
# Build first with build-nux-preview.sh. Tests use only a private temporary copy.
set -euo pipefail
prototype_root="$(cd "$(dirname "$0")" && pwd)"
output_root="${1:-$prototype_root/../build/Release}"
output_root="$(cd "$output_root" && pwd)"
test_root="$(mktemp -d "${TMPDIR:-/tmp}/radius-nux-relocation.XXXXXX")"
trap 'rm -rf "$test_root"' EXIT
clang++ -fobjc-arc -std=c++20 -mmacosx-version-min=13.0 \
  "$prototype_root/nux-prototype-bridge-check.mm" -o "$test_root/check" -framework AppKit -framework QuartzCore
"$test_root/check" "$output_root/libradius-nux-preview.dylib"
relocated="$test_root/Relocated App/Contents/Resources/native"
mkdir -p "$relocated"
ditto "$output_root/libradius-nux-preview.dylib" "$relocated/libradius-nux-preview.dylib"
ditto "$output_root/RadiusNuxPreviewResources.bundle" "$relocated/RadiusNuxPreviewResources.bundle"
codesign --verify --strict "$relocated/libradius-nux-preview.dylib"
# A different working directory and a path with spaces exercise packaged use.
(cd / && "$test_root/check" "$relocated/libradius-nux-preview.dylib")
# Missing resources must use the existing browser's favicon fallback, not read
# from the original source checkout or the original build directory.
mv "$relocated/RadiusNuxPreviewResources.bundle" "$test_root/withheld-resources.bundle"
(cd / && RADIUS_NUX_CHECK_MISSING_RESOURCES=1 "$test_root/check" "$relocated/libradius-nux-preview.dylib")
xcrun vtool -show-build "$output_root/libradius-nux-preview.dylib"
/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$output_root/RadiusNuxPreviewResources.bundle/Contents/Info.plist"
