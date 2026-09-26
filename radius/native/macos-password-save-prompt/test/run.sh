#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

# Standalone behavioral test only; does not build/load the addon or open UI.
clang++ -std=c++20 -fobjc-arc -framework AppKit \
  "${here}/password-save-prompt-lifecycle-test.mm" \
  -o "${tmp}/password-save-prompt-lifecycle-test"
"${tmp}/password-save-prompt-lifecycle-test"
