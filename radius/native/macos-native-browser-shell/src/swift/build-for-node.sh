#!/bin/zsh
set -euo pipefail

package_dir="${0:A:h}"
output_dir="${1:?output directory is required}"
# node-gyp rebuild deletes build/, including the old build/swift/spm cache.
# Keep SwiftPM objects/dependency checkouts outside it, isolated by toolchain/SDK.
swift_flags=()
if [[ "${RADIUS_SWIFT_INCREMENTAL:-0}" == "1" ]]; then
  # Keep -O for responsive native UI, but let dev edits rebuild individual files.
  # Packaged builds retain SwiftPM's default whole-module release optimization.
  swift_flags=(-Xswiftc -no-whole-module-optimization -Xswiftc -incremental)
fi
cache_key=$( { /usr/bin/xcrun swift --version; /usr/bin/xcrun --show-sdk-path; /usr/bin/uname -m; print -r -- "${swift_flags[*]}"; } 2>/dev/null | /usr/bin/shasum -a 256 | /usr/bin/cut -d ' ' -f 1)
scratch_dir="$package_dir/../../.swift-build/$cache_key"
if [[ "${RADIUS_FORCE_REBUILD_NATIVE:-0}" == "1" ]]; then
  /bin/rm -rf "$scratch_dir"
fi

mkdir -p "$output_dir"

/usr/bin/xcrun swift build \
  --package-path "$package_dir" \
  --scratch-path "$scratch_dir" \
  --configuration release \
  --jobs 2 \
  "${swift_flags[@]}" \
  --product RadiusNativeTabs

bin_dir=$(/usr/bin/xcrun swift build \
  --package-path "$package_dir" \
  --scratch-path "$scratch_dir" \
  --configuration release \
  "${swift_flags[@]}" \
  --show-bin-path)

source_library="$bin_dir/libRadiusNativeTabs.dylib"
destination_library="$output_dir/libRadiusNativeTabs.dylib"

if [[ ! -f "$source_library" ]]; then
  print -u2 "error: Swift build did not produce $source_library"
  exit 1
fi

/usr/bin/ditto "$source_library" "$destination_library"
/usr/bin/install_name_tool -id '@rpath/libRadiusNativeTabs.dylib' "$destination_library"
