import assert from 'node:assert/strict'
import test from 'node:test'

import {
  projectClosedTabs,
  projectCreatedTabs,
} from '../../src/renderer/features/tabs/runtime/native-tab-mutation-delta.ts'

type Tab = { tabId: number; active: boolean; highlighted: boolean; label: string }

function tab(tabId: number, active = false): Tab {
  return { tabId, active, highlighted: active, label: `tab-${tabId}` }
}

test('create delta inserts exact tabs and changes only active identities', () => {
  const first = tab(1, true)
  const second = tab(2)
  const created = tab(3)
  const projected = projectCreatedTabs(
    [first, second],
    [{ tab: created, index: 2 }],
    3,
  )

  assert.deepEqual(projected.map(({ tabId }) => tabId), [1, 2, 3])
  assert.equal(projected[0]?.active, false)
  assert.equal(projected[1], second, 'unaffected inactive tabs retain object identity')
  assert.equal(projected[2]?.active, true)
  assert.equal(projected[2]?.highlighted, true)
})

test('create delta is idempotent for an observer echo', () => {
  const projected = projectCreatedTabs(
    [tab(1), tab(2, true)],
    [{ tab: tab(2), index: 1 }],
    2,
  )
  assert.deepEqual(projected.map(({ tabId }) => tabId), [1, 2])
})

test('close delta removes exact tabs and activates the acknowledged successor', () => {
  const first = tab(1)
  const closing = tab(2, true)
  const successor = tab(3)
  const fourth = tab(4)
  const projected = projectClosedTabs(
    [first, closing, successor, fourth],
    [2],
    3,
  )
  assert.deepEqual(projected.map(({ tabId }) => tabId), [1, 3, 4])
  assert.equal(projected.length, 3)
  assert.equal(projected[0], first, 'unaffected inactive tabs retain object identity')
  assert.equal(projected[1]?.active, true)
  assert.equal(projected[1]?.highlighted, true)
  assert.equal(projected[2], fourth, 'tabs after the close retain object identity')
})

test('close delta trusts the native successor rather than an index guess', () => {
  const opener = tab(10)
  const left = tab(11)
  const closing = tab(12, true)
  const right = tab(13)
  const projected = projectClosedTabs([opener, left, closing, right], [12], 10)

  assert.deepEqual(projected.map(({ tabId }) => tabId), [10, 11, 13])
  assert.equal(projected.find((candidate) => candidate.active)?.tabId, 10)
  assert.equal(projected.filter((candidate) => candidate.active).length, 1)
})

test('a blocked close is a no-op when no closed ids are acknowledged', () => {
  const first = tab(1)
  const active = tab(2, true)
  const projected = projectClosedTabs([first, active], [], 2)

  assert.equal(projected[0], first)
  assert.equal(projected[1], active)
  assert.equal(projected.length, 2)
})
