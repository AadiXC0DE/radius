import test from 'node:test'
import assert from 'node:assert/strict'

import { withMenuClose } from '../../src/renderer/internal-pages/newtab/helpers/menu-callbacks.ts'

test('withMenuClose forwards the value to the setter and then closes the menu', () => {
  const calls: string[] = []
  const setter = (next: string) => calls.push(`setter:${next}`)
  const closeMenu = () => calls.push('close')

  const callback = withMenuClose(setter, closeMenu)
  callback('Auto approve')

  assert.deepEqual(calls, ['setter:Auto approve', 'close'])
})

test('withMenuClose calls closeMenu exactly once even if invoked multiple times', () => {
  let setterCalls = 0
  let closeCalls = 0
  const callback = withMenuClose(
    () => {
      setterCalls += 1
    },
    () => {
      closeCalls += 1
    },
  )

  callback('first')
  callback('second')

  assert.equal(setterCalls, 2)
  assert.equal(closeCalls, 2)
})

test('withMenuClose forwards generic value types', () => {
  const seen: number[] = []
  const callback = withMenuClose<number>(
    (next) => {
      seen.push(next)
    },
    () => {},
  )
  callback(42)
  callback(7)
  assert.deepEqual(seen, [42, 7])
})
