#!/bin/bash
set -euo pipefail
radius_root="$(cd "$(dirname "$0")/.." && pwd)"
default_headers="$(dirname "$(command -v node)")/../include/node"
headers="${RADIUS_NODE_HEADERS:-$default_headers}"
if [[ ! -f "$headers/node_api.h" ]]; then
  echo 'Set RADIUS_NODE_HEADERS to the directory containing node_api.h.' >&2
  exit 1
fi
output="$(mktemp -d "${TMPDIR:-/tmp}/radius-import-navigation.XXXXXX")"
trap 'rm -rf "$output"' EXIT
clang++ -fobjc-arc -std=c++20 -mmacosx-version-min=13.0 \
  -I"$headers" "$radius_root/native/macos-settings/tests/nux-import-navigation.mm" \
  -o "$output/import-navigation" \
  -framework AppKit -framework CoreImage -framework CoreText -framework QuartzCore \
  -framework Metal -framework Security -framework SecurityInterface -framework UniformTypeIdentifiers \
  -Wl,-undefined,dynamic_lookup
"$output/import-navigation"
