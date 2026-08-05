import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const makefile = readFileSync(resolve(repoRoot, 'Makefile'), 'utf8')
const electronLanes = readFileSync(resolve(repoRoot, 'scripts/electron-lanes.mjs'), 'utf8')

test('one command creates, builds, and launches an Electron feature branch with Sol', () => {
  assert.match(makefile, /electron-feature:.*NAME=feature\/foo/)
  assert.match(makefile, /node scripts\/electron-lanes\.mjs run "\$\(NAME\)"/)
  assert.match(electronLanes, /function runFeature\(branchInput\)/)
  assert.match(electronLanes, /lane\.freshness !== 'current'/)
  assert.match(electronLanes, /buildLane\(root\)/)
  assert.match(electronLanes, /return launchLane\(root\)/)
})

test('named lane launch and launch output identify both source branches', () => {
  assert.match(makefile, /electron-lane-launch:.*NAME=feature\/foo/)
  assert.match(makefile, /electron-lanes\.mjs launch "\$\(NAME\)"/)
  assert.match(electronLanes, /Launch context:/)
  assert.match(electronLanes, /Sol:\s+\$\{sol\.branch\}/)
  assert.match(electronLanes, /Electron:\s+\$\{electron\.branch\}/)
  assert.match(makefile, /Sol:\s+\$\$\{sol_branch:-detached\}/)
})
