import assert from 'node:assert/strict'
import test from 'node:test'
import { trackNativeJavaScriptDialogPresentation, type NativeJavaScriptDialogPresentation } from '../../src/main/features/dialogs/native-javascript-dialog-presentation'
import { RendererJavaScriptDialogFocusService } from '../../src/renderer/features/tabs/runtime/renderer-javascript-dialog-focus-service'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source'
import type { BrowserShellJavaScriptDialogFocusOwnerRequest } from '../../src/shared/dialogs/contracts'

test('native dialog tracks geometry and keyboard ownership, hides on detach, and releases its listener', () => {
  let state: NativeJavaScriptDialogPresentation | undefined = {
    pageViewportBounds: { x: 300, y: 44, width: 400, height: 600 }, visible: true, keyboardActive: false,
  }
  const applied: NativeJavaScriptDialogPresentation[] = []
  let changed!: () => void
  let released = 0
  const stop = trackNativeJavaScriptDialogPresentation({
    read: () => state,
    subscribe: (callback) => { changed = callback; return () => { released++ } },
    apply: (current) => { applied.push(current) },
  })
  assert.deepEqual(applied, [state])
  changed()
  assert.equal(applied.length, 1, 'unchanged geometry must not churn native layout')
  state = { ...state, keyboardActive: true }
  changed()
  state = { ...state, pageViewportBounds: { x: 310, y: 44, width: 500, height: 600 } }
  changed()
  assert.equal(applied.at(-1)?.pageViewportBounds?.width, 500)
  state = undefined
  changed()
  assert.deepEqual(applied.at(-1), { visible: false, keyboardActive: false })
  stop()
  state = { visible: true, keyboardActive: true }
  changed()
  assert.equal(released, 1)
  assert.equal(applied.length, 4, 'released dialogs cannot reappear')
})

test('dialog activation selects its live split cell without stealing dialog first responder', async () => {
  const callbacks: Array<(request: BrowserShellJavaScriptDialogFocusOwnerRequest) => void> = []
  const selections: unknown[] = []
  let released = 0
  let tabs = [{ tabId: 7 }]
  const source = { getSnapshot: () => ({
    tabs,
    splitLayout: { activeSlotId: 'split', focusedCellId: 'other', slots: [{ id: 'split',
      root: { kind: 'split', id: 'root', axis: 'horizontal', children: [
        { kind: 'leaf', id: 'dialog-cell', tabId: 7 }, { kind: 'leaf', id: 'other', tabId: 8 },
      ] } }] },
    setActiveTab: async (...args: unknown[]) => { selections.push(args) },
  } as unknown as NativeBrowserShellTabsSourceSnapshot) }
  const service = new RendererJavaScriptDialogFocusService({
    available: () => true,
    subscribe: (callback) => { callbacks.push(callback); return () => { released++ } },
  })
  const oldOwner = {}, owner = {}
  service.bind(oldOwner, source)
  service.bind(owner, source)
  service.bind(owner, source)
  callbacks[0]({ dialogId: 'stale', ownerTabId: 7 })
  callbacks[1]({ dialogId: 'live', ownerTabId: 7 })
  callbacks[1]({ dialogId: 'missing', ownerTabId: 99 })
  service.release(oldOwner)
  assert.equal(released, 1)
  await Promise.resolve()
  assert.deepEqual(selections, [[7, { focus: 'preserve', focusedCellId: 'dialog-cell' }]])
  tabs = []
  callbacks[1]({ dialogId: 'closed', ownerTabId: 7 })
  service.release(owner)
  tabs = [{ tabId: 7 }]
  callbacks[1]({ dialogId: 'released', ownerTabId: 7 })
  assert.equal(selections.length, 1)
  assert.equal(released, 2)
})
