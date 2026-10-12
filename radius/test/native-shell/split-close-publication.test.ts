import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererNativeTabLayoutReconciliationService } from '../../src/renderer/features/tabs/runtime/renderer-native-tab-layout-reconciliation-service.ts'
import { TabWorkspaceModel } from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'
import { NativeBrowserShellViewportGeometryController } from '../../src/shared/native-shell/viewport-geometry-controller.ts'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize.ts'
import { NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, type NativeBrowserShellGeometry } from '../../src/shared/native-shell/contracts.ts'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

function layout(ids: number[], activeTabId: number): TabSlotsState {
  return {
    slots: [{ id: 'slot', root: {
      kind: 'split', id: 'split', axis: 'vertical',
      children: ids.map(tabId => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
    } }],
    activeSlotId: 'slot', focusedCellId: `cell-${activeTabId}`,
  }
}

function geometry(ids: number[], revision: number): NativeBrowserShellGeometry {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, shellId: 'split-close',
    sequence: revision, layoutRevision: 0, nativeLayoutRevision: revision, enabled: false,
    targetWebContentsId: null, viewportRect: null, toolbarFrame: null, addressBarFrame: null,
    omniboxActivationFrame: null, splitControlFrame: null, bookmarksFrame: null, tearOutTargetLayout: null,
    windowContentBounds: { x: 0, y: 0, width: 1000, height: 720 },
    mainRendererFrame: { x: 320, y: 0, width: 680, height: 720 },
    sidebarFrame: { x: 0, y: 0, width: 320, height: 720 },
    browserCardFrame: { x: 326, y: 6, width: 668, height: 708 },
    splitViewports: ids.map((tabId, index) => ({
      cellId: `cell-${tabId}`, tabId, targetWebContentsId: tabId,
      viewportRect: { x: 326, y: 40 + index * 200, width: 668, height: 190 },
    })),
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: ids, visibleViewportTargetWebContentsIds: ids,
  }
}

for (const eventOrder of ['layout-first', 'snapshot-first'] as const) {
  for (const closedId of [1, 2, 3]) {
    test(`split close keeps survivors attached: ${eventOrder}, closing pane ${closedId}`, () => {
      const model = new TabWorkspaceModel()
      model.foldNativeCommit({ revision: 3, layoutRevision: 6, ids: [1, 2, 3], activeTabId: 3 }, {
        splits: layout([1, 2, 3], 3),
      })
      model.publishCoherent()
      const readState = () => {
        const s = model.getSnapshot()
        return sanitizeNativeBrowserShellState({
          shellId: 'split-close', nativeRevision: s.nativeRevision,
          nativeLayoutRevision: s.nativeLayoutRevision, activeTabId: s.activeTabId, splitLayout: s.splits,
          tabs: s.orderedTabIds.map(tabId => ({ tabId, title: `Pane ${tabId}`, url: 'about:blank', active: tabId === s.activeTabId })),
        })
      }
      const batches: number[][] = []
      const viewports = new NativeBrowserShellViewportGeometryController({ setBrowserTabViewports: values => {
        batches.push(values.filter(value => value.visible).map(value => value.webContentsHandleId))
        return true
      } })
      viewports.receive(geometry([1, 2, 3], 6), readState())
      let receiveLayout: ((layout: unknown, revision?: number) => void) | undefined
      const service = new RendererNativeTabLayoutReconciliationService({ subscribe: listener => {
        receiveLayout = listener
        return () => {}
      } })
      const owner = {}
      service.bind(owner, {
        enabled: true,
        getCurrentLayout: () => model.getLatest().splits,
        getWorkspaceLayoutRevision: () => model.getLatest().nativeLayoutRevision,
        reconcileWindow: () => assert.fail('Sequential close must use its pushed snapshot, not a blocking resync'),
        applyLayout: splits => model.foldWorkspaceChange({ splits }),
      })
      const survivors = [1, 2, 3].filter(id => id !== closedId)
      const activeTabId = closedId === 3 ? 2 : 3
      const nextLayout = layout(survivors, activeTabId)
      const publishAndCheck = () => {
        model.publishCoherent()
        const state = readState()
        viewports.reconcile(state)
        assert.notEqual(batches.at(-1)?.length, 0, 'Never detach all live panes')
        // A subscriber must not see new membership with the old native tuple.
        if (state.splitLayout.slots[0].root.kind === 'split') {
          assert.equal(state.splitLayout.slots[0].root.children.length, state.tabs.length)
        }
      }
      const snapshot = () => {
        model.foldNativeCommit({ revision: 4, layoutRevision: 7, ids: survivors, activeTabId }, { splits: nextLayout })
        service.noteAcceptedRevision(7)
        publishAndCheck()
      }
      if (eventOrder === 'snapshot-first') snapshot()
      receiveLayout?.(nextLayout, 7)
      publishAndCheck()
      if (eventOrder === 'layout-first') snapshot()
      viewports.receive(geometry(survivors, 7), readState())
      assert.deepEqual(batches.at(-1), survivors)
      assert.equal(model.getSnapshot().activeTabId, activeTabId)
      service.release(owner)
    })
  }
}
