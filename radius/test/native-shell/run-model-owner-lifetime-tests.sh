#!/bin/bash
# Runs only the AppKit lifecycle suite against a pinned, already-built
# enable-testing library. No SwiftPM resolution, native rebuild, or UI capture.
set -euo pipefail

repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
build="${RADIUS_MODEL_OWNER_TEST_BUILD:?Set the absolute existing Swift release/debug build directory}"
[[ "$build" = /* && -f "$build/libRadiusNativeTabs.dylib" ]] || exit 2
donor="$(git -C "$build" rev-parse --show-toplevel)"
base=1d4d623b323c44540923743daf382c5048f9a960
git -C "$donor" diff --exit-code "$base" -- \
  radius/native/macos-native-browser-shell/src/swift/Sources radius/native/pane-kit
mkdir -p "$repo/tmp"
out="$(mktemp -d "$repo/tmp/model-owner-lifetime-XXXXXX")"
printf 'Evidence directory: %s\n' "$out"
mkdir -p "$out/home" "$out/module-cache"
platform="$(xcrun --show-sdk-platform-path)"
frameworks="$platform/Developer/Library/Frameworks"
source="$repo/radius/native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/RadiusNativeModelOwnerLifetimeTests.swift"
{
  printf 'Reviewed production source: %s\nRead-only donor: %s\nBuild directory: %s\n' "$base" "$donor" "$build"
  shasum -a 256 "$build/libRadiusNativeTabs.dylib" "$source"
  xcrun swiftc --version
} | tee "$out/provenance.log"
xcrun swiftc -swift-version 5 -parse-as-library -D RADIUS_MODEL_OWNER_LIFETIME_STANDALONE \
  -module-cache-path "$out/module-cache" \
  -I "$build/Modules" -I "$build/CElectronNativeBrowser.build" -I "$build/CRadiusPanePreview.build" \
  -I "$build/../../checkouts/swift-numerics/Sources/_NumericsShims/include" \
  -I "$platform/Developer/usr/lib" -L "$platform/Developer/usr/lib" -lXCTestSwiftSupport \
  -F "$frameworks" -framework XCTest \
  -L "$build" -lRadiusNativeTabs \
  -Xlinker -rpath -Xlinker "$build" \
  -Xlinker -rpath -Xlinker "$frameworks" \
  -Xlinker -rpath -Xlinker "$platform/Developer/usr/lib" \
  -Xlinker -export_dynamic \
  "$source" -o "$out/lifetime-tests" > "$out/compile.log" 2>&1 || {
    tail -80 "$out/compile.log"
    exit 1
  }
# No app startup/profile services. All NSWindows remain unshown, and only
# process-local NSEvents/notifications are delivered. User defaults are in memory.
HOME="$out/home" CFFIXED_USER_HOME="$out/home" RADIUS_HOME="$out/home" \
  CODEX_HOME="$out/home" "$out/lifetime-tests" 2>&1 | tee "$out/test.log"
printf 'Completed; preserved logs and executable: %s\n' "$out"
