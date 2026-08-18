import test from 'node:test'
import assert from 'node:assert/strict'

import { computeDropdownLifecycleEffect } from '../../src/renderer/internal-pages/newtab/components/dropdown-lifecycle-state.ts'

test('computeDropdownLifecycleEffect emits open on close→open transitions', () => {
  assert.deepEqual(computeDropdownLifecycleEffect(true, false), { kind: 'open' })
})

test('computeDropdownLifecycleEffect emits close on open→close transitions', () => {
  assert.deepEqual(computeDropdownLifecycleEffect(false, true), { kind: 'close' })
})

test('computeDropdownLifecycleEffect emits noop when isOpen is unchanged', () => {
  assert.deepEqual(computeDropdownLifecycleEffect(true, true), { kind: 'noop' })
  assert.deepEqual(computeDropdownLifecycleEffect(false, false), { kind: 'noop' })
})
