import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const makefile = readFileSync(resolve(repoRoot, 'Makefile'), 'utf8')
const electronLanes = readFileSync(resolve(repoRoot, 'scripts/electron-lanes.mjs'), 'utf8')

test('make electron is the complete Electron development CLI', () => {
  assert.match(makefile, /electron:.*workspace dashboard, or create\/build\/launch with NAME=feature\/foo/)
  assert.match(makefile, /if \[ -n "\$\$name" \]; then action="run"; else action="menu"; fi/)
  assert.match(makefile, /node scripts\/electron-lanes\.mjs "\$\$action" "\$\$name"/)
  assert.doesNotMatch(makefile, /\.electron-source-commit|\.electron-source-state/)
  assert.doesNotMatch(makefile, /git -C "\$\$electron_source"/)
  assert.match(makefile, /make electron ACTION=help/)
  assert.match(makefile, /electron-feature:[\s\S]*electron ACTION=run NAME="\$\(NAME\)"/)
  assert.match(makefile, /electron-lane-launch:[\s\S]*electron ACTION=launch NAME="\$\(NAME\)"/)
  assert.match(electronLanes, /function printCliHelp\(\)/)
  assert.match(electronLanes, /make electron ACTION=run \[NAME=feature\/foo\]/)
  assert.match(electronLanes, /make electron ACTION=status FORMAT=json/)
  assert.match(electronLanes, /make electron ACTION=sync/)
  assert.match(electronLanes, /make electron ACTION=open \[NAME=feature\/foo\]/)
  assert.match(electronLanes, /make electron ACTION=open-workspace \[NAME=feature\/foo\]/)
  assert.match(electronLanes, /make -s electron ACTION=path \[NAME=feature\/foo\]/)
  assert.match(electronLanes, /make -s electron ACTION=workspace-path \[NAME=feature\/foo\]/)
  assert.match(electronLanes, /make electron ACTION=doctor \[FORMAT=json\]/)
})

test('one command creates, builds, and launches an Electron feature branch with Radius', () => {
  assert.match(electronLanes, /function runFeature\(branchInput\)/)
  assert.match(electronLanes, /function runLane\(root = activeLane\(\)\)/)
  assert.match(electronLanes, /lane\.freshness === 'missing' \|\| lane\.freshness === 'stale'/)
  assert.match(electronLanes, /freshness === 'unverified'[\s\S]*launching without rebuilding/)
  assert.match(electronLanes, /buildLane\(root\)/)
  assert.match(electronLanes, /return runLane\(root\)/)
  assert.match(electronLanes, /command === 'run'[\s\S]*argument \? runFeature\(argument\) : runLane\(\)/)
})

test('local Electron builds pass the exact development RBE instance to build-tools', () => {
  assert.match(electronLanes, /const rbeInstance = process\.env\.SISO_REAPI_INSTANCE \|\| 'projects\/sol-rbe\/instances\/dev'/)
  assert.match(electronLanes, /const buildEnv = \{[\s\S]*ELECTRON_RBE_INSTANCE: rbeInstance/)
})

test('cloned Electron outputs discard path-bound Siso state without dropping reusable dependency history', () => {
  assert.match(electronLanes, /function invalidateCopiedElectronBuildState\(electronDev\)/)
  assert.match(electronLanes, /function ensureCopiedElectronBuildStateInvalidated\(electronDev\)/)
  assert.match(electronLanes, /const COPIED_BUILD_STATE_RECEIPT = '\.electron-build\/copied-build-state-v1'/)
  assert.match(electronLanes, /function copiedElectronSourceIdentity\(electronDev\)/)
  assert.match(electronLanes, /entry\.startsWith\('\.siso_fs_state'\)/)
  assert.match(electronLanes, /removeGeneratedTypeScriptConfigs\(join\(buildRoot, 'gen'\)\)/)
  assert.doesNotMatch(electronLanes, /entry === '\.siso_deps'/)
  assert.doesNotMatch(electronLanes, /entry === '\.ninja_log'/)
  assert.match(electronLanes, /if \(existing\) ensureCopiedElectronBuildStateInvalidated\(electronDevRoot\(existing\)\)/)
  assert.match(electronLanes, /if \(!layout\.legacy\) ensureCopiedElectronBuildStateInvalidated\(electronDev\)/)
})

test('named lane launch and launch output identify both source branches', () => {
  assert.match(makefile, /electron-lane-launch:.*NAME=feature\/foo/)
  assert.match(electronLanes, /Launch context:/)
  assert.match(electronLanes, /Radius:\s+\$\{radius\.branch\}/)
  assert.match(electronLanes, /Electron:\s+\$\{electron\.branch\}/)
  assert.match(electronLanes, /Checkout:\s+\$\{ROOT\}/)
  assert.match(electronLanes, /Source:\s+\$\{electron\.sourceFingerprint\}/)
})

test('the interactive dashboard can build if needed and launch Radius', () => {
  assert.match(electronLanes, /menuAction\('▶', 'Launch Radius'/)
  assert.match(electronLanes, /value: 'run-current'/)
  assert.match(electronLanes, /if \(action === 'run-current'\)[\s\S]*runLane\(\)/)
})

test('the dashboard distinguishes creating a workspace from selecting one', () => {
  assert.match(electronLanes, /menuAction\('＋', 'Create feature workspace'/)
  assert.match(electronLanes, /menuAction\('◎', 'Select existing workspace'/)
  assert.match(electronLanes, /chooseLane\('Select existing Electron workspace:'/)
  assert.doesNotMatch(electronLanes, /New or existing feature lane/)
  assert.doesNotMatch(electronLanes, /Change current lane/)
})

test('dashboard and agent commands share source-path and IDE resolution', () => {
  assert.match(electronLanes, /menuSection\('Run & develop'\)/)
  assert.match(electronLanes, /menuAction\('↗', 'Open complete workspace in IDE'/)
  assert.match(electronLanes, /menuAction\('↗', 'Open Electron source in IDE'/)
  assert.match(electronLanes, /menuAction\('□', 'Copy Electron source path'/)
  assert.match(electronLanes, /menuAction\('↻', 'Sync current workspace'/)
  assert.match(electronLanes, /menuAction\('⌫', 'Remove merged workspace'/)
  assert.match(electronLanes, /menuAction\('✓', 'Doctor \/ environment status'/)
  assert.match(electronLanes, /function resolveLaneRoot\(name = ''\)/)
  assert.match(electronLanes, /\['ELECTRON_LANE_IDE', process\.env\.ELECTRON_LANE_IDE\][\s\S]*\['VISUAL', process\.env\.VISUAL\][\s\S]*\['EDITOR', process\.env\.EDITOR\]/)
  assert.match(electronLanes, /\['cursor', 'code', 'zed'\]/)
  assert.match(electronLanes, /command === 'open'[\s\S]*openElectronSource\(resolveLaneRoot\(argument\)\)/)
  assert.match(electronLanes, /command === 'path'[\s\S]*electronSourcePath\(resolveLaneRoot\(argument\)\)/)
})

test('a canonical lane owns matching Inspector, electron-dev, and fork worktrees', () => {
  assert.match(electronLanes, /const FEATURE_WORKSPACES_ROOT/)
  assert.match(electronLanes, /function ensureInspectorWorktree/)
  assert.match(electronLanes, /function ensureElectronDevCheckout/)
  assert.match(electronLanes, /function ensureElectronForkCheckout/)
  assert.match(electronLanes, /function setupInspectorWorkspace/)
  assert.match(electronLanes, /electronDevRoot: canonicalElectronDev/)
  assert.match(electronLanes, /const launchRoot = layout\.workspaceRoot \|\| ROOT/)
  assert.match(electronLanes, /componentsClean/)
  assert.match(electronLanes, /componentsPreserved/)
  assert.match(electronLanes, /Legacy \/ unpaired|LEGACY \/ UNPAIRED/)
})

test('lane state is reconciled from Git and one build receipt', () => {
  assert.match(electronLanes, /function reconcileLaneState\(options = \{\}\)/)
  assert.match(electronLanes, /const RECEIPT = 'build-receipt\.json'/)
  assert.match(electronLanes, /function buildValidity\(root, source, executable\)/)
  assert.match(electronLanes, /function syncStableLane\(\)/)
  assert.match(electronLanes, /fetch.*--prune.*origin/s)
  assert.match(electronLanes, /merge.*--ff-only.*origin\/stable/s)
  assert.match(electronLanes, /upstreamDeleted/)
  assert.match(electronLanes, /Merged · safe to remove/)
  assert.match(electronLanes, /process\.env\.FORMAT === 'json'/)
  assert.doesNotMatch(electronLanes, /lane\.json/)
})
