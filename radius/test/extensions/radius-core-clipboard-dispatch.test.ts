import assert from 'node:assert/strict'
import test from 'node:test'

import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch.ts'
import { isRadiusCoreHostApiPathAllowedForSurface } from '../../src/shared/radius-core-surfaces/capabilities.ts'

function installFakeWindow(writeClipboardText: (text: string) => Promise<boolean>): () => void {
  const previousWindow = (globalThis as typeof globalThis & { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: { writeClipboardText },
    },
  })
  return () => {
    if (previousWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
      return
    }
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: previousWindow,
    })
  }
}

test('Radius Core clipboard dispatch uses the native browser-shell bridge', async () => {
  const copied: string[] = []
  const restoreWindow = installFakeWindow(async (text) => {
    copied.push(text)
    return true
  })
  try {
    assert.equal(
      await invokeRadiusCoreBrowserShellPath('clipboard.writeText', [{ text: 'assistant reply' }]),
      true,
    )
    assert.deepEqual(copied, ['assistant reply'])
  } finally {
    restoreWindow()
  }
})

test('Radius Core clipboard writes are scoped to the chat surface', () => {
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', 'clipboard.writeText', 'request'), true)
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('diffs', 'clipboard.writeText', 'request'), false)
})

test('Radius Core clipboard dispatch rejects requests without text', async () => {
  const restoreWindow = installFakeWindow(async () => true)
  try {
    await assert.rejects(
      () => invokeRadiusCoreBrowserShellPath('clipboard.writeText', [{}]),
      /requires text/,
    )
  } finally {
    restoreWindow()
  }
})
