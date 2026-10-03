#!/bin/zsh
set -euo pipefail

package_dir="${0:A:h}"
output_dir="${1:?output directory is required}"
scratch_dir="$output_dir/spm"

mkdir -p "$output_dir"

/usr/bin/xcrun swift build \
  --package-path "$package_dir" \
  --scratch-path "$scratch_dir" \
  --configuration release \
  --product RadiusNativeTabs

bin_dir=$(/usr/bin/xcrun swift build \
  --package-path "$package_dir" \
  --scratch-path "$scratch_dir" \
  --configuration release \
  --show-bin-path)

source_library="$bin_dir/libRadiusNativeTabs.dylib"
destination_library="$output_dir/libRadiusNativeTabs.dylib"

if [[ ! -f "$source_library" ]]; then
  print -u2 "error: Swift build did not produce $source_library"
  exit 1
fi

/usr/bin/ditto "$source_library" "$destination_library"
/usr/bin/install_name_tool -id '@rpath/libRadiusNativeTabs.dylib' "$destination_library"
