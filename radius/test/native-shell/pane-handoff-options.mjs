import assert from 'node:assert/strict'
import { isAbsolute, resolve } from 'node:path'

// Explicit names only: unknown prefixed keys must not carry credentials,
// development URLs or injected child-process behavior into this fixture.
const inheritedNames = new Set([
  'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ',
  'RADIUS_PANE_RUN_DIR', 'RADIUS_PANE_RESTORE_FROM', 'RADIUS_PANE_STRESS_COUNT',
  'RADIUS_PANE_EXPECT_RECOVERY', 'RADIUS_PANE_STALL_MS', 'RADIUS_PANE_HIDDEN',
  'RADIUS_PANE_CAPTURE', 'RADIUS_PANE_CAPTURE_BINARY', 'RADIUS_PANE_GROUPED',
  'RADIUS_PANE_MULTI_SPACE', 'RADIUS_PANE_NATIVE_SOURCE_REVISION',
  'RADIUS_PANE_BACKDROP_SENTINEL',
  'RADIUS_ELECTRON_EXEC_PATH', 'RADIUS_ELECTRON_NODE_HEADERS',
  'RADIUS_AGENT_RUNTIME_ROOT',
  'CODEX_VIRTUAL_DISPLAY_ID', 'CODEX_VIRTUAL_DISPLAY_NAME',
  'CODEX_VIRTUAL_DISPLAY_REFRESH_HZ', 'CODEX_VIRTUAL_DISPLAY_SCALE_FACTOR',
  'CODEX_VIRTUAL_DISPLAY_BOUNDS_X', 'CODEX_VIRTUAL_DISPLAY_BOUNDS_Y',
  'CODEX_VIRTUAL_DISPLAY_BOUNDS_WIDTH', 'CODEX_VIRTUAL_DISPLAY_BOUNDS_HEIGHT',
  'CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X', 'CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y',
  'CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH', 'CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT',
  'CODEX_VIRTUAL_DISPLAY_METADATA', 'CODEX_VIRTUAL_DISPLAY_SERIAL',
])

export function paneHarnessEnvironment(source) {
  return Object.fromEntries([...inheritedNames]
    .filter(name => typeof source[name] === 'string')
    .map(name => [name, source[name]]))
}

export function validatePaneHarnessOptions(env, pathExists) {
  const absolute = name => {
    assert(typeof env[name] === 'string' && env[name].trim() !== '' && isAbsolute(env[name]),
      `${name} must be an explicit absolute path`)
    return resolve(env[name])
  }
  // Validate before mkdir, compilation, servers, profiles or app launch.
  const output = absolute('RADIUS_PANE_RUN_DIR')
  assert(!pathExists(output), 'Use a fresh output directory')
  const executable = absolute('RADIUS_ELECTRON_EXEC_PATH')
  const headers = absolute('RADIUS_ELECTRON_NODE_HEADERS')
  const agentRuntimeRoot = absolute('RADIUS_AGENT_RUNTIME_ROOT')
  const restoreFrom = env.RADIUS_PANE_RESTORE_FROM === undefined ? undefined : absolute('RADIUS_PANE_RESTORE_FROM')
  const captureEnabled = env.RADIUS_PANE_CAPTURE !== '0'
  const captureBinary = captureEnabled ? absolute('RADIUS_PANE_CAPTURE_BINARY') : undefined
  for (const [name, value] of Object.entries({ executable, headers, restoreFrom, captureBinary })) {
    if (value) assert(pathExists(value), `${name} path is unavailable`)
  }
  const paneCount = Number(env.RADIUS_PANE_STRESS_COUNT ?? 2)
  assert([2, 4, 8].includes(paneCount), 'RADIUS_PANE_STRESS_COUNT must be 2, 4 or 8')
  const stallMs = Number(env.RADIUS_PANE_STALL_MS ?? 4000)
  assert(Number.isFinite(stallMs) && stallMs >= 4000 && stallMs <= 12000, 'Invalid bounded pane stall')
  const displayId = Number(env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(Number.isInteger(displayId) && displayId > 0, 'Run through a leased virtual display')
  for (const name of ['RADIUS_PANE_EXPECT_RECOVERY', 'RADIUS_PANE_HIDDEN', 'RADIUS_PANE_CAPTURE',
    'RADIUS_PANE_GROUPED', 'RADIUS_PANE_MULTI_SPACE', 'RADIUS_PANE_BACKDROP_SENTINEL']) {
    assert(env[name] === undefined || env[name] === '0' || env[name] === '1', `${name} must be 0 or 1`)
  }
  assert(!(captureEnabled && env.RADIUS_PANE_HIDDEN === '1'), 'Hidden runs cannot claim visible capture')
  return { output, executable, headers, agentRuntimeRoot, restoreFrom, captureEnabled, captureBinary, paneCount, stallMs, displayId }
}
