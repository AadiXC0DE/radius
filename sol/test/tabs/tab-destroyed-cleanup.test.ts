import assert from 'node:assert/strict'
import test from 'node:test'

import { registerTabDestroyedCleanup } from '../../src/renderer/features/tabs/state/tab-destroyed-cleanup'

test('destroy cleanup registration performs an identity-only handle lookup', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let destroyedListener: (() => void) | null = null
  let cleanupCount = 0
  let lookupOptions: unknown = null
  const handle = {
    isDestroyed: false,
    addEventListener(type: string, listener: () => void) {
      assert.equal(type, 'destroyed')
      destroyedListener = listener
    },
    removeEventListener(type: string, listener: () => void) {
      assert.equal(type, 'destroyed')
      if (destroyedListener === listener) destroyedListener = null
    },
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      webContents: {
        fromId(tabId: number, options: unknown) {
          assert.equal(tabId, 987_654)
          lookupOptions = options
          return handle
        },
      },
    },
  })

  try {
    registerTabDestroyedCleanup(987_654, 'test-cleanup', () => {
      cleanupCount += 1
    })
    assert.deepEqual(lookupOptions, {
      hydrate: false,
      initialHydration: 'none',
    })
    assert.equal(cleanupCount, 0)
    assert.ok(destroyedListener)
    destroyedListener()
    assert.equal(cleanupCount, 1)
    assert.equal(destroyedListener, null)
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
})
