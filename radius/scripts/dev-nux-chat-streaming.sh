#!/bin/bash
# Standalone real WebKit/React chat replay. No full app or account required.
set -euo pipefail
radius_root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'The NUX streaming fixture requires macOS/WebKit.' >&2
  exit 1
fi
headers="${RADIUS_NODE_HEADERS:-$(node -p 'require("node:os").homedir()')/Library/Caches/node-gyp/$(node -p 'process.versions.node')/include/node}"
if [[ ! -f "$headers/node_api.h" ]]; then
  headers="$(brew --prefix node)/include/node"
fi
if [[ ! -f "$headers/node_api.h" ]]; then
  echo 'Set RADIUS_NODE_HEADERS to a directory containing node_api.h.' >&2
  exit 1
fi
output="$(mktemp -d "${TMPDIR:-/tmp}/radius-nux-chat-streaming.XXXXXX")"
trap 'rm -rf "$output"' EXIT
resources="$output/RadiusNuxPreviewResources.bundle/Contents/Resources"
mkdir -p "$resources"
node "$radius_root/native/macos-settings/import-prototype/build-nux-chat.mjs" "$resources/ChatPreview.html"
# Anchor the production passive view's resource lookup in this fixture bundle.
export RADIUS_NUX_PREVIEW_LIBRARY="$output/fixture"
clang++ -fobjc-arc -std=c++20 -mmacosx-version-min=13.0 \
  -I"$headers" "$radius_root/native/macos-settings/tests/nux-chat-streaming.mm" \
  -o "$output/nux-chat-streaming" \
  -framework AppKit -framework Contacts -framework CoreImage -framework CoreText -framework QuartzCore \
  -framework Metal -framework Security -framework SecurityInterface -framework UniformTypeIdentifiers -framework WebKit \
  -Wl,-undefined,dynamic_lookup
cd "$radius_root"
"$output/nux-chat-streaming" "$@"
