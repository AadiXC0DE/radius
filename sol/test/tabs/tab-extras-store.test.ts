import test from 'node:test'
import assert from 'node:assert/strict'

import { browserShellTabExtrasStore } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'

test('tab extras store updates and removes extras by tab id', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })

  assert.deepEqual(browserShellTabExtrasStore.getExtras(1), {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })

  browserShellTabExtrasStore.removeExtras(1)
  assert.equal(browserShellTabExtrasStore.getExtras(1), undefined)
})

test('tab extras store skips identical updates', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    projectLabel: 'Project',
    projectPath: '/tmp/project',
  })

  let emitCount = 0
  const unsubscribe = browserShellTabExtrasStore.subscribe(() => {
    emitCount += 1
  })

  browserShellTabExtrasStore.updateExtras(1, {
    projectLabel: 'Project',
    projectPath: '/tmp/project',
  })

  unsubscribe()
  assert.equal(emitCount, 0)
})

test('tab extras store transfers extras between tab ids', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })
  const transferred = browserShellTabExtrasStore.transferExtras(1, 2, {
    projectLabel: 'Project',
  })

  assert.equal(browserShellTabExtrasStore.getExtras(1), undefined)
  assert.deepEqual(transferred, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
    projectLabel: 'Project',
  })
  assert.deepEqual(browserShellTabExtrasStore.getExtras(2), transferred)
})
