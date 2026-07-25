import assert from 'node:assert/strict'
import test from 'node:test'

import { serializeRendererDebugPayload } from '../../src/renderer/features/tabs/lib/renderer-debug-log-queue.ts'

test('renderer debug payload serialization strips structured-clone hazards', () => {
  const circular: Record<string, unknown> = {
    error: new Error('native transaction log failure'),
    fn: () => undefined,
    revision: 42n,
  }
  circular.self = circular

  const serialized = serializeRendererDebugPayload(circular)
  assert.ok(serialized)
  assert.deepEqual(serialized.value, {
    error: {
      message: 'native transaction log failure',
      name: 'Error',
      stack: (serialized.value as { error: { stack: string } }).error.stack,
    },
    revision: '42',
    self: '[Circular]',
  })
  assert.doesNotThrow(() => structuredClone(serialized.value))
})
