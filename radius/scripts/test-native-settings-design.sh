#!/bin/bash
set -euo pipefail
radius_root="$(cd "$(dirname "$0")/.." && pwd)"
settings_headers="${RADIUS_NODE_HEADERS:-$radius_root/../vendor/electron-dev/src/third_party/electron_node/src}"
settings_output="$(mktemp -d "${TMPDIR:-/tmp}/radius-settings-design.XXXXXX")"
trap 'rm -rf "$settings_output"' EXIT
if [[ ! -f "$settings_headers/node_api.h" ]]; then
  echo 'Set RADIUS_NODE_HEADERS to a directory containing node_api.h.' >&2
  exit 1
fi
clang++ -fobjc-arc -std=c++20 -mmacosx-version-min=13.0 \
  -I"$settings_headers" "$radius_root/native/macos-settings/tests/settings-design-system.mm" \
  -o "$settings_output/settings-design" \
  -framework AppKit -framework Contacts -framework CoreImage -framework CoreText -framework QuartzCore \
  -framework Metal -framework Security -framework SecurityInterface -framework UniformTypeIdentifiers \
  -Wl,-undefined,dynamic_lookup
"$settings_output/settings-design" "$@"
