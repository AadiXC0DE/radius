import assert from 'node:assert/strict'
import test from 'node:test'
import { javaScriptDialogFailureResponse } from '../../src/shared/dialogs/failure-response'

test('lost dialog ownership never grants beforeunload consent', () => {
  for (const kind of ['beforeunload', 'confirm', 'prompt'] as const) {
    assert.deepEqual(javaScriptDialogFailureResponse(kind), { action: 'cancel' })
  }
  assert.deepEqual(javaScriptDialogFailureResponse('alert'), { action: 'accept' })
})
