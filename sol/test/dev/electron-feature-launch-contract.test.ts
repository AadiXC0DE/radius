import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const makefile = readFileSync(resolve(repoRoot, 'Makefile'), 'utf8')
const electronLanes = readFileSync(resolve(repoRoot, 'scripts/electron-lanes.mjs'), 'utf8')

test('make electron is the complete Electron development CLI', () => {
  assert.match(makefile, /electron:.*dashboard, or build \+ launch Sol with NAME=feature\/foo/)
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
})

test('one command creates, builds, and launches an Electron feature branch with Sol', () => {
  assert.match(electronLanes, /function runFeature\(branchInput\)/)
  assert.match(electronLanes, /function runLane\(root = activeLane\(\)\)/)
  assert.match(electronLanes, /lane\.freshness === 'missing' \|\| lane\.freshness === 'stale'/)
  assert.match(electronLanes, /freshness === 'unverified'[\s\S]*launching without rebuilding/)
  assert.match(electronLanes, /buildLane\(root\)/)
  assert.match(electronLanes, /return runLane\(root\)/)
  assert.match(electronLanes, /command === 'run'[\s\S]*argument \? runFeature\(argument\) : runLane\(\)/)
})

test('named lane launch and launch output identify both source branches', () => {
  assert.match(makefile, /electron-lane-launch:.*NAME=feature\/foo/)
  assert.match(electronLanes, /Launch context:/)
  assert.match(electronLanes, /Sol:\s+\$\{sol\.branch\}/)
  assert.match(electronLanes, /Electron:\s+\$\{electron\.branch\}/)
  assert.match(electronLanes, /Checkout:\s+\$\{ROOT\}/)
  assert.match(electronLanes, /Source:\s+\$\{electron\.sourceFingerprint\}/)
})

test('the interactive dashboard can build if needed and launch Sol', () => {
  assert.match(electronLanes, /menuAction\('▶', 'Launch Sol'/)
  assert.match(electronLanes, /value: 'run-current'/)
  assert.match(electronLanes, /if \(action === 'run-current'\)[\s\S]*runLane\(\)/)
})

test('the dashboard distinguishes creating a lane from selecting one', () => {
  assert.match(electronLanes, /menuAction\('＋', 'Create feature lane'/)
  assert.match(electronLanes, /\.\.\.lanes\.map\(\(lane\) => \(\{/)
  assert.match(electronLanes, /value: \{ action: 'select-lane', root: lane\.root \}/)
  assert.doesNotMatch(electronLanes, /New or existing feature lane/)
  assert.doesNotMatch(electronLanes, /Change current lane/)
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
