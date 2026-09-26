import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSplitPlaceholderCancellation } from '../../src/renderer/features/tabs/runtime/renderer-split-placeholder.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function harness() {
  const handle = { id: 3, url: 'about:blank', isDestroyed: false }
  const calls: Array<{ ids: readonly number[]; options: unknown }> = []
  const leaves = [1, 2, 3].map(tabId => ({ kind: 'leaf' as const, id: `cell-${tabId}`, tabId }))
  let state = {
    tabs: [1, 2, 3].map(tabId => ({
      tabId, url: tabId === 3 ? 'about:blank' : 'https://example.test/',
      canGoBack: false, canGoForward: false, groupId: 5, pinned: false,
    })),
    tabSlots: [{
      slotId: 'slot', split: true, active: true, leaves,
      root: { kind: 'split', id: 'split', axis: 'vertical', children: leaves },
    }],
    activeTabId: 3,
    nativeRevision: 10,
    getWebContentsById: (id: number) => id === 3 ? handle : null,
    closeTabs: async (ids: readonly number[], options: unknown) => {
      calls.push({ ids, options })
      return { closedTabIds: [...ids] }
    },
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const source = { getSnapshot: () => state }
  return { source, handle, calls,
    get state() { return state },
    set state(next: NativeBrowserShellTabsSourceSnapshot) { state = next },
  }
}

test('cancel closes only the captured blank pane once and restores its anchor in the native transaction', async () => {
  const h = harness()
  const cancel = captureSplitPlaceholderCancellation(h.source, 3, 2)
  h.state = { ...h.state, nativeRevision: 14 }
  await Promise.all([cancel(), cancel()])
  assert.deepEqual(h.calls, [{
    ids: [3],
    options: { causeLabel: 'native-shell.cancel-split-placeholder', expectedRevision: 14, nextActiveTabId: 2 },
  }])
})

test('cancel does not steal focus after the user switches to another pane', async () => {
  const h = harness()
  const cancel = captureSplitPlaceholderCancellation(h.source, 3, 2)
  h.state = { ...h.state, activeTabId: 1 }
  await cancel()
  assert.deepEqual(h.calls[0], {
    ids: [3], options: { causeLabel: 'native-shell.cancel-split-placeholder', expectedRevision: 10 },
  })
})

test('cancel protects navigated, moved, reused, closed, regrouped, and no-longer-split panes', async () => {
  for (const change of [
    'url', 'native-url', 'history', 'closed', 'destroyed', 'handle', 'cell', 'slot', 'separated', 'anchor', 'group', 'pinned',
  ]) {
    const h = harness()
    const cancel = captureSplitPlaceholderCancellation(h.source, 3, 2)
    const [slot] = h.state.tabSlots
    if (change === 'url') h.state = { ...h.state, tabs: h.state.tabs.map(t => t.tabId === 3 ? { ...t, url: 'radius://newtab/' } : t) }
    if (change === 'native-url') h.handle.url = 'https://navigating.test/'
    if (change === 'history') h.state = { ...h.state, tabs: h.state.tabs.map(t => ({ ...t, canGoBack: true })) }
    if (change === 'closed') h.state = { ...h.state, tabs: h.state.tabs.filter(t => t.tabId !== 3) }
    if (change === 'destroyed') h.handle.isDestroyed = true
    if (change === 'handle') h.state = { ...h.state, getWebContentsById: () => ({ ...h.handle }) as unknown as WebContentsHandle }
    if (change === 'cell') h.state = { ...h.state, tabSlots: [{ ...slot, leaves: slot.leaves.map(l => ({ ...l, id: 'new' })) }] }
    if (change === 'slot') h.state = { ...h.state, tabSlots: [{ ...slot, slotId: 'moved' }] }
    if (change === 'separated') h.state = { ...h.state, tabSlots: [{ ...slot, split: false }] }
    if (change === 'anchor') h.state = { ...h.state, tabSlots: [{ ...slot, leaves: slot.leaves.filter(l => l.tabId !== 2) }] }
    if (change === 'group') h.state = { ...h.state, tabs: h.state.tabs.map(t => ({ ...t, groupId: 8 })) }
    if (change === 'pinned') h.state = { ...h.state, tabs: h.state.tabs.map(t => ({ ...t, pinned: true })) }
    await cancel()
    assert.deepEqual(h.calls, [], change)
  }
})

test('cancellation never captures an ordinary blank tab or retries a rejected close', async () => {
  const h = harness()
  h.state = { ...h.state, tabSlots: [] }
  await captureSplitPlaceholderCancellation(h.source, 3, 2)()
  assert.deepEqual(h.calls, [])
  const other = harness()
  let attempts = 0
  other.state = { ...other.state, closeTabs: async () => { attempts++; return null } }
  const cancel = captureSplitPlaceholderCancellation(other.source, 3, 2)
  await assert.rejects(cancel, /could not be closed/)
  await cancel()
  assert.equal(attempts, 1)
})
