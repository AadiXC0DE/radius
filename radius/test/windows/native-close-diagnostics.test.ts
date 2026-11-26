import assert from 'node:assert/strict'
import test from 'node:test'
import { recordNativeCloseDiagnostic } from '../../src/main/windows/native-close-diagnostics'
import { setCloseDiagnosticSink, traceCloseWait } from '../../src/main/windows/close-diagnostic-events'

test('native stages preserve reply identity but never URLs, titles, document text or arbitrary strings', t => {
  const rows: unknown[] = []
  setCloseDiagnosticSink((event, detail) => rows.push({ event, detail }))
  t.after(() => setCloseDiagnosticSink(undefined))
  recordNativeCloseDiagnostic({ nativeStage: 'dispatch-beforeunload', scope: 'guest', windowId: 7,
    tabId: 31, rendererPid: 999, frameRoutingId: 2, frameProcessId: 6, generation: 3,
    transactionId: 11, sequence: 40, url: 'PRIVATE', title: 'PRIVATE', document: 'PRIVATE' })
  assert.equal(rows.length, 1)
  assert.match(JSON.stringify(rows), /frameRoutingId/)
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/)
  recordNativeCloseDiagnostic({ scope: 'guest', nativeStage: 'PRIVATE' })
  recordNativeCloseDiagnostic(null)
  assert.equal(rows.length, 1)
})

test('a broken sink cannot change coordinator results or thrown errors', async t => {
  setCloseDiagnosticSink(() => { throw new Error('diagnostics failed') })
  t.after(() => setCloseDiagnosticSink(undefined))
  assert.equal(await traceCloseWait('surface-close', 1, async () => false), false)
  const error = new Error('original')
  await assert.rejects(traceCloseWait('surface-ready', 1, async () => { throw error }), value => value === error)
})
