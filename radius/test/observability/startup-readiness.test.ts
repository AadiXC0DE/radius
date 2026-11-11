import assert from 'node:assert/strict'
import test from 'node:test'
import { StartupReadinessState, startupReadinessAttributes } from '../../src/main/lib/observability/startup-readiness-state'

test('startup telemetry excludes URLs, titles, paths, snapshots and raw errors', () => {
  const attributes = startupReadinessAttributes({ windowId: 1, requestedShow: true, elapsedMs: 42,
    tabSessionWindowId: 'private-session', profileId: 'personal@example.test', currentUrl: 'https://private.test/secret',
    title: 'Confidential', pathname: '/Users/private', tabs: [{ url: 'https://private.test' }],
    error: new Error('private details'), reason: 'https://private.test', durationMs: NaN })
  assert.deepEqual(Object.keys(attributes).sort(), ['elapsedMs', 'profileIdHash', 'requestedShow', 'tabSessionWindowIdHash', 'windowId'])
  assert.equal(String(attributes.tabSessionWindowIdHash).length, 16)
  assert.equal(JSON.stringify(attributes).includes('private'), false)
  assert.equal(attributes.tabSessionWindowIdHash, startupReadinessAttributes({ tabSessionWindowId: 'private-session' }).tabSessionWindowIdHash)
})

test('pending snapshots distinguish missing paint from native and collection readiness', () => {
  const logs: unknown[] = [], state = new StartupReadinessState((event, data) => logs.push({ event, data }))
  state.record('browser-window:constructed', { windowId: 1, requestedShow: true }, 1)
  state.record('webcontents:did-finish-load', { windowId: 1 }, 5)
  state.record('native-shell:attached', { windowId: 1 }, 7)
  state.record('space-collection:member', { windowId: 2, sourceWindowId: 1 }, 8)
  assert.deepEqual(state.pending()[0], { windowId: 1, requestedShow: true, documentReady: true,
    paintReady: false, nativeReady: true, collectionReady: false, isVisible: false, destroyed: false,
    phase: 'native-shell:attached', elapsedMs: 7 })
  state.record('browser-window:show', { windowId: 1 }, 10)
  assert.deepEqual(state.pending().map(window => window.windowId), [2])
  state.record('browser-window:closed', { windowId: 2 }, 12)
  assert.equal(state.pending().length, 0)
  assert.equal(logs.length, 6)
})

test('first paint and complete preparation are recorded independently and snapshots are immutable', () => {
  const state = new StartupReadinessState(() => {})
  state.record('browser-window:ready-to-show', { windowId: 1, requestedShow: true }, 1)
  const before = state.pending()[0]
  state.record('space-collection:ready', { windowId: 1 }, 2)
  assert.equal(before.collectionReady, false)
  assert.equal(state.pending()[0].paintReady, true)
  assert.equal(state.pending()[0].collectionReady, true)
})

test('startup state and phase logs have independent hard bounds', () => {
  let emitted = 0
  const state = new StartupReadinessState(() => { emitted++ })
  for (let i = 0; i < 2000; i++) state.record('browser-window:constructed', { windowId: i, requestedShow: true }, i)
  assert.equal(emitted, 1024)
  assert.equal(state.pending().length, 64)
})
