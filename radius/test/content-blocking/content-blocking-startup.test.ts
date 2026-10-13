import assert from 'node:assert/strict'
import test from 'node:test'

import { initializeContentBlockingForSkippedOnboarding } from '../../src/main/features/content-blocking/content-blocking-startup'

test('skipped onboarding initializes protection without rewriting category choices', () => {
  let prefs = { enabled: false, enabledIsDefault: true, blockAds: false, blockTrackers: true }
  const patches: unknown[] = []
  const browserSession = {
    getContentBlockingPrefs: () => prefs,
    setContentBlockingPrefs: (patch: { enabled: boolean }) => {
      patches.push(patch)
      prefs = { ...prefs, ...patch, enabledIsDefault: false }
      return true
    },
  }
  assert.equal(initializeContentBlockingForSkippedOnboarding(browserSession, true), true)
  assert.equal(initializeContentBlockingForSkippedOnboarding(browserSession, true), false)
  assert.deepEqual(patches, [{ enabled: true }])
  assert.equal(prefs.blockAds, false)
})

for (const [name, skip, prefs] of [
  ['normal onboarding', false, { enabled: false, enabledIsDefault: true }],
  ['explicit opt-out or managed preference', true, { enabled: false, enabledIsDefault: false }],
  ['already enabled', true, { enabled: true, enabledIsDefault: true }],
  ['older Electron without preference provenance', true, { enabled: false }],
] as const) {
  test(`startup preserves ${name}`, () => {
    assert.equal(initializeContentBlockingForSkippedOnboarding({
      getContentBlockingPrefs: () => prefs,
      setContentBlockingPrefs: () => { assert.fail('must not write') },
    }, skip), false)
  })
}

test('startup tolerates a runtime without the native blocker API', () => {
  assert.equal(initializeContentBlockingForSkippedOnboarding({}, true), false)
})
