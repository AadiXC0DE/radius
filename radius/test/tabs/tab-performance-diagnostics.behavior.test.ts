import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

// Tab performance diagnostics record benchmark events in the renderer when
// the test bridge (or an explicit flag) enables them, and stream the
// high-value tab interaction events to the main-process debug log in one
// batched call per flush window.

type DebugLogCall = { runId: string; location: string; message: string; data: { events: Array<{ name: string; durationMs?: number; detail?: Record<string, unknown> }> } }

const debugLogCalls: DebugLogCall[] = []
const fakeWindow: Record<string, unknown> = {
  performance: { now: () => performance.now() },
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  browserShell: {
    isTestBridgeEnabled: false,
    debugLog: async (entry: DebugLogCall) => { debugLogCalls.push(entry) },
  },
}
;(globalThis as Record<string, unknown>).window = fakeWindow

const diagnostics = await import('../../src/renderer/features/tabs/lib/benchmark-diagnostics')

function enableTestBridge(enabled: boolean): void {
  (fakeWindow.browserShell as { isTestBridgeEnabled: boolean }).isTestBridgeEnabled = enabled
  delete fakeWindow.__browserShellBenchmarkDiagnostics
  delete fakeWindow.__browserShellBenchmarkDebugLogEnabled
  delete fakeWindow.__browserShellBenchmarkDiagnosticsEnabled
  debugLogCalls.length = 0
}

const FLUSH_WAIT_MS = 60

test('diagnostics are off outside dev builds unless the test bridge or flag enables them', async () => {
  enableTestBridge(false)
  assert.equal(diagnostics.diagnosticsEnabled(), false)
  diagnostics.recordBenchmarkEvent('switchTab.start')
  let ran = false
  assert.equal(diagnostics.benchmarkTime('switchTab.total', () => { ran = true; return 7 }), 7)
  assert.equal(ran, true, 'timed operations still run when diagnostics are off')
  assert.deepEqual(diagnostics.getBenchmarkDiagnostics().events, [])
  await delay(FLUSH_WAIT_MS)
  assert.equal(debugLogCalls.length, 0)

  fakeWindow.__browserShellBenchmarkDiagnosticsEnabled = true
  assert.equal(diagnostics.diagnosticsEnabled(), true)
  diagnostics.recordBenchmarkEvent('switchTab.start')
  assert.deepEqual(diagnostics.getBenchmarkDiagnostics().events.map((event) => event.name), ['switchTab.start'])
})

test('high-value tab events stream to the debug log in one batch; other events stay local', async () => {
  enableTestBridge(true)
  diagnostics.recordBenchmarkEvent('shortcut.tabs.new')
  diagnostics.recordBenchmarkSample('tabManager.createActiveTab.nativeRequest', 4)
  diagnostics.recordBenchmarkDuration('closeActiveTab.total', performance.now() - 3)
  diagnostics.recordBenchmarkEvent('sidebar.unrelated.event')

  assert.deepEqual(
    diagnostics.getBenchmarkDiagnostics().events.map((event) => event.name),
    ['shortcut.tabs.new', 'tabManager.createActiveTab.nativeRequest', 'closeActiveTab.total', 'sidebar.unrelated.event'],
    'every event is recorded locally',
  )
  assert.equal(debugLogCalls.length, 0, 'streaming waits for the flush window')

  await delay(FLUSH_WAIT_MS)
  assert.equal(debugLogCalls.length, 1)
  const [call] = debugLogCalls
  assert.equal(call.runId, 'radius-tab-performance')
  assert.equal(call.location, 'tab-performance')
  assert.equal(call.message, 'tab-performance.events')
  assert.deepEqual(call.data.events.map((event) => event.name), [
    'shortcut.tabs.new',
    'tabManager.createActiveTab.nativeRequest',
    'closeActiveTab.total',
  ])
  assert.equal(call.data.events[1].durationMs, 4)
  assert.equal(typeof call.data.events[2].durationMs, 'number')
})

test('streaming can be disabled explicitly while local recording continues', async () => {
  enableTestBridge(true)
  fakeWindow.__browserShellBenchmarkDebugLogEnabled = false
  diagnostics.recordBenchmarkEvent('switchTab.start')
  await delay(FLUSH_WAIT_MS)
  assert.equal(debugLogCalls.length, 0)
  assert.deepEqual(diagnostics.getBenchmarkDiagnostics().events.map((event) => event.name), ['switchTab.start'])
})

test('events inside an interaction trace carry its trace id, and the trace records its total', async () => {
  enableTestBridge(true)
  const traceId = diagnostics.beginBenchmarkInteractionTrace('cmd-t')
  diagnostics.recordBenchmarkEvent('createActiveTab.ack')
  diagnostics.endBenchmarkInteractionTrace(traceId)
  diagnostics.recordBenchmarkEvent('createActiveTab.after')

  const events = diagnostics.getBenchmarkDiagnostics().events
  assert.deepEqual(events.map((event) => event.name), [
    'tabs.interaction.begin',
    'createActiveTab.ack',
    'tabs.interaction.total',
    'createActiveTab.after',
  ])
  assert.equal(events[1].detail?.traceId, traceId)
  assert.equal(events[1].detail?.interactionLabel, 'cmd-t')
  assert.equal(typeof events[2].durationMs, 'number')
  assert.equal(events[3].detail, undefined, 'events after the trace ends are not attributed to it')

  diagnostics.clearBenchmarkDiagnostics()
  assert.deepEqual(diagnostics.getBenchmarkDiagnostics().events, [])
  await delay(FLUSH_WAIT_MS)
})
