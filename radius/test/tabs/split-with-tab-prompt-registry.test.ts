import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SplitWithTabPromptRegistry,
} from '../../src/main/features/tabs/split-with-tab-prompt-registry.ts'

test('split prompt registry replaces only the same sender prompt', () => {
  const registry = new SplitWithTabPromptRegistry()
  const calls: string[] = []
  const first = registry.replace({
    senderId: 1,
    promptId: 'first',
    hide: () => {
      calls.push('hide:first')
      return true
    },
  })
  const otherSender = registry.replace({
    senderId: 2,
    promptId: 'first',
    hide: () => {
      calls.push('hide:other')
      return true
    },
  })
  const replacement = registry.replace({
    senderId: 1,
    promptId: 'second',
    hide: () => {
      calls.push('hide:second')
      return true
    },
  })

  assert.deepEqual(calls, ['hide:first'])
  assert.equal(registry.dismiss(1, 'first'), false)
  assert.equal(registry.dismiss(2, 'first'), true)
  assert.equal(registry.dismiss(1, 'second'), true)

  registry.release(first)
  registry.release(otherSender)
  registry.release(replacement)
})

test('split prompt registry ignores stale completion for a replaced prompt', () => {
  const registry = new SplitWithTabPromptRegistry()
  const first = registry.replace({ senderId: 3, promptId: 'first', hide: () => true })
  const second = registry.replace({ senderId: 3, promptId: 'second', hide: () => true })

  registry.release(first)

  assert.equal(registry.dismiss(3, 'second'), true)
  registry.release(second)
  assert.equal(registry.dismiss(3, 'second'), false)
})
