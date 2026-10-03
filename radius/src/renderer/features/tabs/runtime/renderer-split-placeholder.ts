import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'

type SplitPlaceholderSource = {
  getSnapshot: () => Pick<NativeBrowserShellTabsSourceSnapshot,
    'tabs' | 'tabSlots' | 'activeTabId' | 'nativeRevision' | 'getWebContentsById' | 'closeTabs'>
}

/** Own one newly created split, not an arbitrary about:blank tab. Removal and
 * successor selection belong to the native close transaction, never a local
 * layout edit or direct guest destruction. */
export function captureSplitPlaceholderCancellation(
  source: SplitPlaceholderSource, tabId: number, anchorTabId: number,
): () => Promise<void> {
  const initial = source.getSnapshot()
  const handle = initial.getWebContentsById(tabId)
  const tab = initial.tabs.find(candidate => candidate.tabId === tabId)
  const slot = initial.tabSlots.find(candidate => (
    candidate.split && candidate.leaves.some(leaf => leaf.tabId === tabId)
    && candidate.leaves.some(leaf => leaf.tabId === anchorTabId)
  ))
  const cellId = slot?.leaves.find(leaf => leaf.tabId === tabId)?.id
  let finished = false
  return async () => {
    if (finished) return
    finished = true
    if (!handle || handle.isDestroyed || tab?.url !== 'about:blank' || !slot || !cellId) return
    const current = source.getSnapshot()
    const currentTab = current.tabs.find(candidate => candidate.tabId === tabId)
    const currentSlot = current.tabSlots.find(candidate => candidate.slotId === slot.slotId)
    if (
      current.getWebContentsById(tabId) !== handle || handle.isDestroyed
      || handle.url !== 'about:blank' || currentTab?.url !== 'about:blank'
      || currentTab.canGoBack || currentTab.canGoForward
      || currentTab.groupId !== tab.groupId || currentTab.pinned !== tab.pinned
      || !currentSlot?.split
      || !currentSlot.leaves.some(leaf => leaf.id === cellId && leaf.tabId === tabId)
      || !currentSlot.leaves.some(leaf => leaf.tabId === anchorTabId)
    ) return
    const result = await current.closeTabs([tabId], {
      causeLabel: 'native-shell.cancel-split-placeholder',
      expectedRevision: current.nativeRevision,
      ...(current.activeTabId === tabId ? { nextActiveTabId: anchorTabId } : {}),
    })
    if (!result?.closedTabIds.includes(tabId)) {
      throw new Error('The unused split pane could not be closed.')
    }
  }
}
