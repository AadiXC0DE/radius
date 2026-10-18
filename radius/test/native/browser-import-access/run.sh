#!/bin/bash
set -euo pipefail
: "${RADIUS_ELECTRON_EXEC_PATH:?Set the exact Electron executable from make radius-electron-env}"
: "${RADIUS_ELECTRON_HEADERS_DIR:?Set the matching Electron headers include/node directory}"
if [ "${RADIUS_IMPORT_SMOKE_MODE:-}" != "granted-progress" ]; then
  : "${CODEX_VIRTUAL_DISPLAY_ID:?Run through the macos-virtual-display-lab runner}"
fi
script_dir="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$script_dir/../../.." && pwd)"
export RADIUS_IMPORT_EVIDENCE="$(mktemp -d /tmp/radius-import-access.XXXXXX)"
echo "Chrome import evidence: $RADIUS_IMPORT_EVIDENCE"
xcrun clang++ -std=c++20 -fobjc-arc -shared -undefined dynamic_lookup \
  -I "$RADIUS_ELECTRON_HEADERS_DIR" \
  -framework AppKit -framework CoreImage -framework CoreText -framework QuartzCore \
  -framework Metal -framework MetalKit -framework Security -framework SecurityInterface \
  -framework UniformTypeIdentifiers "$script_dir/smoke.mm" \
  -o "$RADIUS_IMPORT_EVIDENCE/smoke.node"
export BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION=1
if [ -n "${CODEX_VIRTUAL_DISPLAY_ID:-}" ]; then
  export BROWSER_SHELL_INITIAL_WINDOW_BOUNDS="${CODEX_VIRTUAL_DISPLAY_BOUNDS_X},${CODEX_VIRTUAL_DISPLAY_BOUNDS_Y},${CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH},${CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT}"
fi
unset ELECTRON_RUN_AS_NODE
cd "$app_dir"
python3 - "$script_dir/run.cjs" <<'PY'
import os, subprocess, sys
from pathlib import Path
evidence = Path(os.environ['RADIUS_IMPORT_EVIDENCE'])
with (evidence / 'runtime.log').open('w') as log:
    try:
        result = subprocess.run([os.environ['RADIUS_ELECTRON_EXEC_PATH'], sys.argv[1], '--use-mock-keychain'],
                                stdout=log, stderr=subprocess.STDOUT, timeout=180)
        sys.exit(result.returncode)
    except subprocess.TimeoutExpired:
        print('Chrome import smoke timed out; inspect runtime.log')
        sys.exit(124)
PY
