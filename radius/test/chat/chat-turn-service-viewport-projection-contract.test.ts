import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const servicePath = new URL('../../src/main/lib/chat/chat-turn-service.ts', import.meta.url)

// Viewport projections are reduced in Electron's main process. The IPC path
// already streams one SQLite row at a time and yields between bounded batches
// so a 45 MB turn cannot monopolize the main thread. The turn-completion path
// must honor the same budget: it holds the full in-memory event array and the
// largest observed turn takes about half a second to reduce synchronously.

test('turn completion does not reduce the whole event array synchronously on main', async () => {
  const source = await readFile(servicePath, 'utf8')
  const completionBlock = source.slice(
    source.indexOf('persistChatTurnCompletedHistory(active.request, events, endPayload)'),
    source.indexOf('this.finishTurnTccTelemetry(active, status, endPayload.message, completedAt)'),
  )
  assert.ok(completionBlock.length > 0, 'located the turn-completion block')
  assert.doesNotMatch(
    completionBlock,
    /projectChatTurnForViewport\(/,
    'the completion path uses the synchronous whole-array projector inside one setImmediate; it must apply bounded batches with yields (ChatTurnViewportProjector.applyBatch) like the IPC path',
  )
})

test('the projection IPC handler yields before serializing and persisting the result', async () => {
  const source = await readFile(servicePath, 'utf8')
  const ipcBlock = source.slice(
    source.indexOf('const projection = projector.finish()'),
    source.indexOf('return {\n        ok: true,\n        totalTurns,\n        hydratedEventCount: visit.eventCount'),
  )
  assert.ok(ipcBlock.length > 0, 'located the projection-only response block')
  // finish() caps the model, then JSON.stringify of up to several megabytes and a
  // synchronous SQLite upsert run back to back on the main thread after the
  // cooperative visit already yielded. Persisting the derived row must not sit
  // on the response's critical path.
  assert.doesNotMatch(
    ipcBlock,
    /this\.journal\.storeViewportProjection\(\s*turn\.id,\s*CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION,\s*JSON\.stringify\(projection\)/,
    'the viewport projection response stringifies and persists the projection synchronously before replying',
  )
})

test('replacement-cancelled turns precompute their final viewport projection', async () => {
  const source = await readFile(servicePath, 'utf8')
  const replacementBlock = source.slice(
    source.indexOf('private cancelActiveTurnForReplacement('),
    source.indexOf('private appendCanonicalEventInputs('),
  )
  assert.ok(replacementBlock.length > 0, 'located the replacement-cancellation block')
  assert.match(
    replacementBlock,
    /this\.precomputeViewportProjection\(/,
    'replacement cancellation must prepare the collapsed Worked geometry instead of waiting for a later viewport request',
  )
})
