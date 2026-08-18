import test from 'node:test'
import assert from 'node:assert/strict'

import { createSidebarOverlayDragSession } from '../../src/renderer/features/sidebar-overlay/lib/sidebar-overlay-drag-session.ts'

test('a fresh session has no preview, no tab, and nothing pending', () => {
  const session = createSidebarOverlayDragSession()
  assert.equal(session.getPreviewSessionId(), null)
  assert.equal(session.getTabId(), null)
  assert.equal(session.hasPendingLift(), false)
  assert.equal(session.takePendingUpdate(), null)
  assert.equal(session.takePendingEnd(), null)
})

test('prime() records the drag tab id and resets all other state', () => {
  const session = createSidebarOverlayDragSession()
  session.recordPendingLift()
  session.recordPendingUpdate({ phase: 'reordering', pointer: { x: 10, y: 20 } })
  session.recordPendingEnd({ tabId: 9 })
  session.setPreviewSessionId('stale')

  session.prime(42)

  assert.equal(session.getTabId(), 42)
  assert.equal(session.getPreviewSessionId(), null)
  assert.equal(session.hasPendingLift(), false)
  assert.equal(session.takePendingUpdate(), null)
  assert.equal(session.takePendingEnd(), null)
})

test('takePendingUpdate / takePendingEnd consume their stored value', () => {
  const session = createSidebarOverlayDragSession()
  session.prime(1)
  session.recordPendingUpdate({ phase: 'lifting', pointer: { x: 1, y: 2 } })
  session.recordPendingEnd({ tabId: 1, phase: 'lifting', releasedOutside: true })

  const update = session.takePendingUpdate()
  assert.deepEqual(update, { phase: 'lifting', pointer: { x: 1, y: 2 } })
  // Consumed: a second take returns null.
  assert.equal(session.takePendingUpdate(), null)

  const end = session.takePendingEnd()
  assert.deepEqual(end, { tabId: 1, phase: 'lifting', releasedOutside: true })
  assert.equal(session.takePendingEnd(), null)
})

test('reset() drops every field including the preview session id', () => {
  const session = createSidebarOverlayDragSession()
  session.prime(7)
  session.setPreviewSessionId('preview-1')
  session.recordPendingLift()
  session.recordPendingUpdate({ phase: 'reordering', pointer: { x: 0, y: 0 } })

  session.reset()

  assert.equal(session.getTabId(), null)
  assert.equal(session.getPreviewSessionId(), null)
  assert.equal(session.hasPendingLift(), false)
  assert.equal(session.takePendingUpdate(), null)
})

test('hasPendingLift reflects record/clear', () => {
  const session = createSidebarOverlayDragSession()
  assert.equal(session.hasPendingLift(), false)
  session.recordPendingLift()
  assert.equal(session.hasPendingLift(), true)
  session.reset()
  assert.equal(session.hasPendingLift(), false)
})
