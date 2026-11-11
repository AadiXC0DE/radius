import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StartupReadinessState, startupReadinessAttributes } from '../../src/main/lib/observability/startup-readiness-state'
import { clearStartupUpdateDiagnostic, consumeStartupUpdateDiagnostic } from '../../src/main/lib/observability/startup-update-diagnostic'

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

test('a shown window becomes pending again when hidden, even after the log budget', () => {
  let emitted = 0
  const state = new StartupReadinessState(() => { emitted++ })
  state.record('browser-window:constructed', { windowId: 1, requestedShow: true }, 1)
  state.record('browser-window:show', { windowId: 1 }, 2)
  assert.equal(state.pending().length, 0)
  for (let i = 0; i < 1024; i++) state.record('browser-window:focus', { windowId: 1 }, i + 3)
  state.record('browser-window:hide', { windowId: 1 }, 2000)
  assert.equal(state.pending()[0].windowId, 1)
  assert.equal(state.pending()[0].isVisible, false)
  assert.equal(state.pending()[0].phase, 'browser-window:hide')
  assert.equal(emitted, 1024)
})

test('an update handoff is consumed once and cancellation prevents attribution', t => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-startup-marker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'handoff.json')
  const marker = { restartId: 'restart-1', previousRunId: 'run-1', targetVersion: '1.2.3', createdAt: 1000 }
  writeFileSync(path, JSON.stringify(marker))
  assert.deepEqual(consumeStartupUpdateDiagnostic(path, 1001), {
    restartId: marker.restartId, previousRunId: marker.previousRunId, targetVersion: marker.targetVersion,
  })
  assert.equal(existsSync(path), false)
  assert.deepEqual(consumeStartupUpdateDiagnostic(path, 1002), {})
  writeFileSync(path, JSON.stringify(marker))
  clearStartupUpdateDiagnostic(path)
  assert.deepEqual(consumeStartupUpdateDiagnostic(path, 1003), {})
  assert.doesNotThrow(() => clearStartupUpdateDiagnostic(path))
})

test('expired, future and malformed handoffs are consumed without attribution', t => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-startup-marker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'handoff.json')
  for (const raw of ['invalid', 'null', JSON.stringify({ createdAt: 0 }), JSON.stringify({ createdAt: 700000 })]) {
    writeFileSync(path, raw)
    assert.deepEqual(consumeStartupUpdateDiagnostic(path, 600000), {})
    assert.equal(existsSync(path), false)
  }
})
