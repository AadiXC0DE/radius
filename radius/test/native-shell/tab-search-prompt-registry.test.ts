import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TabSearchPromptRegistry,
  type TabSearchPromptRecord,
} from '../../src/main/features/tabs/tab-search-prompt-registry.ts'

function record(senderId: number, promptId: string, hidden: string[]): TabSearchPromptRecord {
  return {
    senderId,
    promptId,
    hide: () => {
      hidden.push(`${senderId}:${promptId}`)
      return true
    },
  }
}

test('tab-search registry replaces only the current prompt for one sender', () => {
  const hidden: string[] = []
  const registry = new TabSearchPromptRegistry()
  const first = registry.replace(record(1, 'first', hidden))
  const second = registry.replace(record(1, 'second', hidden))
  const other = registry.replace(record(2, 'other', hidden))

  assert.deepEqual(hidden, ['1:first'])
  assert.equal(registry.dismiss(1, 'first'), false)
  assert.equal(registry.dismiss(1, 'second'), true)
  assert.equal(registry.dismiss(2, 'other'), true)

  registry.release(first)
  registry.release(second)
  registry.release(other)
})
