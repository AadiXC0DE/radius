import assert from 'node:assert/strict'
import test from 'node:test'

import {
  initialSidebarDragCommitLifecycle,
  reduceSidebarDragCommitLifecycle,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-commit-lifecycle.ts'

test('drag commit lifecycle accepts only the matching operation revision', () => {
  const committing = reduceSidebarDragCommitLifecycle(initialSidebarDragCommitLifecycle, {
    type: 'begin',
    operationId: 'drop-1',
    tabId: 7,
  })
  const stale = reduceSidebarDragCommitLifecycle(committing, {
    type: 'accept',
    operationId: 'drop-old',
    acceptedRevision: 10,
  })
  assert.equal(stale, committing)
  assert.deepEqual(
    reduceSidebarDragCommitLifecycle(committing, {
      type: 'accept',
      operationId: 'drop-1',
      acceptedRevision: 11,
    }),
    {
      phase: 'settled',
      operationId: 'drop-1',
      tabId: 7,
      acceptedRevision: 11,
    },
  )
})

test('a new drag commit supersedes an older in-flight operation', () => {
  const first = reduceSidebarDragCommitLifecycle(initialSidebarDragCommitLifecycle, {
    type: 'begin',
    operationId: 'drop-1',
    tabId: 7,
  })
  const second = reduceSidebarDragCommitLifecycle(first, {
    type: 'begin',
    operationId: 'drop-2',
    tabId: 8,
  })
  assert.deepEqual(second, {
    phase: 'committing',
    operationId: 'drop-2',
    tabId: 8,
  })
  assert.equal(
    reduceSidebarDragCommitLifecycle(second, {
      type: 'reject',
      operationId: 'drop-1',
    }),
    second,
  )
})

test('reset cannot tear down a newer commit', () => {
  const committing = reduceSidebarDragCommitLifecycle(initialSidebarDragCommitLifecycle, {
    type: 'begin',
    operationId: 'drop-2',
    tabId: 8,
  })
  assert.equal(
    reduceSidebarDragCommitLifecycle(committing, {
      type: 'reset',
      operationId: 'drop-1',
    }),
    committing,
  )
  assert.deepEqual(
    reduceSidebarDragCommitLifecycle(committing, {
      type: 'reset',
      operationId: 'drop-2',
    }),
    { phase: 'idle' },
  )
})
