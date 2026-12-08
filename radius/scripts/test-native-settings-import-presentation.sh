#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
default_headers="$(dirname "$(command -v node)")/../include/node"
headers="${RADIUS_NODE_HEADERS:-$default_headers}"
if [[ ! -f "$headers/node_api.h" ]]; then
  echo 'Set RADIUS_NODE_HEADERS to a directory containing node_api.h.' >&2
  exit 1
fi
output="$(mktemp -d "${TMPDIR:-/tmp}/radius-settings-import.XXXXXX")"
trap 'rm -rf "$output"' EXIT
clang++ -fobjc-arc -std=c++20 -mmacosx-version-min=13.0 -I"$headers" \
  "$root/native/macos-settings/tests/settings-import-presentation.mm" -o "$output/test" \
  -framework AppKit -framework CoreImage -framework CoreText -framework QuartzCore \
  -framework Metal -framework Security -framework SecurityInterface -framework UniformTypeIdentifiers \
  -Wl,-undefined,dynamic_lookup
cd "$root"
"$output/test"
