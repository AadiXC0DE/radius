import assert from 'node:assert/strict'
import test from 'node:test'

// Main sends the synthetic-input announcement once, before it dispatches the
// key. The host must already be subscribed when that first announcement
// arrives, or the first agent key is forwarded as a Radius shortcut.
test('the host subscribes to synthetic-input announcements when the gate module loads', async () => {
  const listeners: Array<(event: unknown) => void> = []
  ;(globalThis as { window?: unknown }).window = {
    browserShell: {
      browserHarnessSyntheticInput: {
        onEvent: (listener: (event: unknown) => void) => {
          listeners.push(listener)
        },
      },
    },
  }
  try {
    const gate = await import('../../src/renderer/features/contentview/lib/synthetic-input-gate.ts')
    assert.equal(listeners.length, 1, 'subscription happens at module load, before any shortcut check')

    // The announcement lands before the host ever asks about this tab.
    listeners[0]({ targetWebContentsId: 41, kind: 'key', holdMs: 1_000 })
    assert.equal(gate.isSyntheticInputActiveFor(41), true, 'first announcement is honored')
    assert.equal(gate.isSyntheticInputActiveFor(42), false)
    assert.equal(listeners.length, 1, 'later checks do not subscribe again')
    gate.clearSyntheticInputFor(41)
    assert.equal(gate.isSyntheticInputActiveFor(41), false)
  } finally {
    delete (globalThis as { window?: unknown }).window
  }
})
