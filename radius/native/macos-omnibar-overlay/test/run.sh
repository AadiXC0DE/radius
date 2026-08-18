#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

clang++ -std=c++17 -fobjc-arc -framework Foundation \
  "${here}/omnibar-inline-stickiness-test.mm" \
  -o "${tmp}/omnibar-inline-stickiness-test"

"${tmp}/omnibar-inline-stickiness-test"
