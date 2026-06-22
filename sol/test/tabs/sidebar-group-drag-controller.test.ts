import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldBlockSidebarGroupDragForManagedGroup } from '../../src/renderer/features/tabs/hooks/use-sidebar-group-drag-controller.ts'

test('sidebar group drag allows transient managed agent groups', () => {
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'agent',
      managed: true,
      pinned: false,
    }),
    false,
  )
})

test('sidebar group drag still blocks ordinary non-pinned managed groups', () => {
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'project-chat',
      managed: true,
      pinned: false,
    }),
    true,
  )
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      managed: true,
      pinned: false,
    }),
    true,
  )
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'project-chat',
      managed: true,
      pinned: true,
    }),
    false,
  )
})
