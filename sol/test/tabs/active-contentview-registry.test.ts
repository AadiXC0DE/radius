import assert from 'node:assert/strict'
import test from 'node:test'

import { createActiveContentViewRegistry } from '../../src/renderer/features/tabs/state/active-contentview-registry.ts'

test('active contentview registry can resolve a cell without activating it', () => {
  const registry = createActiveContentViewRegistry()
  const left = { id: 'left-view' } as unknown as ContentViewElement
  let rightFocusCount = 0
  const right = {
    id: 'right-view',
    focusGuest: () => {
      rightFocusCount += 1
      return true
    },
  } as unknown as ContentViewElement
  const emitted: Array<ContentViewElement | null> = []

  registry.bind('left-cell', left)
  registry.bind('right-cell', right)
  registry.setActiveCellId('left-cell')
  const unsubscribe = registry.subscribeActiveChange((element) => {
    emitted.push(element)
  })

  assert.equal(registry.getActive(), left)
  assert.equal(registry.getCell('right-cell'), right)
  assert.equal(registry.getCell('right-cell')?.focusGuest?.(), true)
  assert.equal(rightFocusCount, 1)
  assert.equal(registry.getActive(), left)
  assert.deepEqual(emitted, [])

  unsubscribe()
})
