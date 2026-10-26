import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'

import {
  isActionReceipt,
  isPageObservationReceipt,
  receiptMethodPath,
  shouldObserveAfterAction,
  afterActionEnabled,
  waitForPageQuiet,
} from '../../src/main/features/browser-harness/user-runtime/after-action.ts'

const op = (method: string, status: 'returned' | 'threw' | 'pending' = 'returned', dispatch = 0) => ({
  method, status, ...(dispatch ? { inputDispatch: { count: dispatch, lastMethod: 'Input.dispatchMouseEvent' } } : {}),
})

test('receipt paths drop the embedded argument labels', () => {
  assert.equal(receiptMethodPath('radiuswright.getByRole(["button",{"name":"Apply (now)"}]).click'), 'radiuswright.getByRole.click')
  assert.equal(receiptMethodPath('tab.ax.get'), 'tab.ax.get')
})

test('actions and page observations are classified from the receipt method', () => {
  assert.equal(isActionReceipt('tab.ax.click'), true)
  assert.equal(isActionReceipt('radiuswright.getByRole(["button"]).click'), true)
  assert.equal(isActionReceipt('tab.goto'), true)
  assert.equal(isActionReceipt('radiuswright.setCombobox'), true)
  assert.equal(isActionReceipt('tab.ax.get'), false)
  assert.equal(isActionReceipt('tab.query.findText'), false)
  assert.equal(isPageObservationReceipt('tab.ax.get'), true)
  assert.equal(isPageObservationReceipt('radiuswright.observe'), true)
  assert.equal(isPageObservationReceipt('tab.inspect'), true)
  assert.equal(isPageObservationReceipt('tab.query.findText'), false)
  assert.equal(isPageObservationReceipt('radiuswright.locator(["#x"]).innerText'), false)
})

test('a cell that acted without reading the page afterwards gets the after-action view', () => {
  assert.equal(shouldObserveAfterAction([op('tab.ax.get'), op('tab.ax.click', 'returned', 1)]), true)
  assert.equal(shouldObserveAfterAction([op('tab.goto'), op('tab.url')]), true)
  assert.equal(shouldObserveAfterAction([op('tab.ax.fill'), op('tab.ax.press'), op('tab.expect(["x"]).toBeVisible')]), true)
})

test('a cell that read the tree after its last action does not', () => {
  assert.equal(shouldObserveAfterAction([op('tab.ax.click', 'returned', 1), op('tab.ax.get')]), false)
  assert.equal(shouldObserveAfterAction([op('tab.goto'), op('radiuswright.observe')]), false)
})

test('observe-only, verify-only and empty cells do not', () => {
  assert.equal(shouldObserveAfterAction([op('tab.ax.get')]), false)
  assert.equal(shouldObserveAfterAction([op('tab.checkpoint'), op('tab.expect(["x"]).toHaveURL')]), false)
  assert.equal(shouldObserveAfterAction([]), false)
})

test('input dispatched without a receipt (native input) still counts as acting', () => {
  assert.equal(shouldObserveAfterAction([op('tab.url')], 2), true)
  assert.equal(shouldObserveAfterAction([op('tab.cua.click', 'returned', 1), op('tab.ax.get')]), false)
})

test('a failed action still yields the view; a pending one is ignored', () => {
  assert.equal(shouldObserveAfterAction([op('tab.ax.click', 'threw')]), true)
  assert.equal(shouldObserveAfterAction([op('tab.ax.click', 'pending')]), false)
})

test('RADIUS_HARNESS_AFTER_ACTION=0 disables it', () => {
  assert.equal(afterActionEnabled({}), true)
  assert.equal(afterActionEnabled({ RADIUS_HARNESS_AFTER_ACTION: '0' }), false)
})

test('page settling stays bounded when the renderer stops answering', async (t) => {
  const wc = Object.assign(new EventEmitter(), {
    id: 923412, isDestroyed: () => false, getZoomFactor: () => 1,
    debugger: Object.assign(new EventEmitter(), { isAttached: () => false }),
  }) as unknown as WebContents
  const session = getBrowserPageSession(wc)
  t.mock.method(session, 'evaluatePageFunction', () => new Promise(() => {}))
  const started = Date.now()
  try {
    const elapsed = await waitForPageQuiet(wc, 30, 5)
    assert.ok(elapsed >= 20)
    assert.ok(Date.now() - started < 500, 'renderer silence must not exceed the settle deadline')
  } finally {
    await releaseBrowserPageSession(wc)
  }
})
