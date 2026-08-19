import assert from 'node:assert/strict'
import test from 'node:test'

import { NativeOmnibarOwnership } from '../../src/renderer/features/navigation/lib/native-omnibar-ownership'

test('replacing an omnibar owner rejects stale responses and cleanup', () => {
  const ownership = new NativeOmnibarOwnership<{ id: number }>()
  const firstOwner = {
    promptId: 'prompt-a',
    tabId: 1,
    webContents: { id: 1 },
    webContentsId: 1,
  }
  const secondOwner = {
    promptId: 'prompt-b',
    tabId: 2,
    webContents: { id: 2 },
    webContentsId: 2,
  }

  ownership.claim(firstOwner)
  assert.equal(ownership.matchesTarget(1, 1), true)

  ownership.claim(secondOwner)
  assert.equal(ownership.isCurrentPrompt(firstOwner.promptId), false)
  assert.equal(ownership.release(firstOwner.promptId), null)
  assert.deepEqual(ownership.current(), secondOwner)
  assert.equal(ownership.matchesTarget(2, 2), true)
  assert.equal(ownership.matchesTarget(2, 1), false)
  assert.equal(ownership.matchesTarget(1, 2), false)

  assert.deepEqual(ownership.release(secondOwner.promptId), secondOwner)
  assert.equal(ownership.current(), null)
})
