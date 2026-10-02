import type { NativeBrowserShellViewportsReady } from '@shared/native-shell/contracts'
import type { RendererTabSplitCommit } from '../runtime/renderer-tab-split-service'
import type { WorkspaceSnapshot } from '../workspace/tab-workspace-model'
import { isChatComposerSurfaceUrl, isTerminalPageUrl } from './active-guest-focus'
import { findLeafByTabId, findSlotContainingTab, type TabSlotsState } from './tab-slots'

/** Resolve input ownership from the active tab, not remembered layout focus. */
export function activeGuestFocusCellId(splits: TabSlotsState, activeTabId: number | null): string | null {
  if (activeTabId === null) return null
  const slot = findSlotContainingTab(splits, activeTabId)
  return slot ? findLeafByTabId(slot.root, activeTabId)?.id ?? null : null
}

type PendingFocusTarget = {
  targetTabId?: number | null
  targetCellId?: string | null
}

/** Readiness may retry an existing intent; it must never create a new one. */
export function subscribeNativeViewportFocusReadiness<Request extends PendingFocusTarget>({
  shellId,
  subscribe,
  getSnapshot,
  getPending,
  retry,
}: {
  shellId: string
  subscribe: (listener: (receipt: NativeBrowserShellViewportsReady) => void) => () => void
  getSnapshot: () => Pick<WorkspaceSnapshot, 'activeTabId' | 'nativeLayoutRevision' | 'splits'>
  getPending: () => Request | null
  retry: (request: Request) => void
}): () => void {
  return subscribe((receipt) => {
    const pending = getPending()
    if (!pending || receipt.shellId !== shellId) return
    const snapshot = getSnapshot()
    const tabId = pending.targetTabId ?? snapshot.activeTabId
    const activeCellId = activeGuestFocusCellId(snapshot.splits, snapshot.activeTabId)
    const cellId = pending.targetCellId ?? activeCellId
    if (
      tabId === null
      || receipt.nativeLayoutRevision !== snapshot.nativeLayoutRevision
      || receipt.activeTabId !== tabId
      || snapshot.activeTabId !== tabId
      || receipt.focusedCellId !== cellId
      || activeCellId !== cellId
      || !receipt.visibleWebContentsIds.includes(tabId)
    ) return
    retry(pending)
  })
}

/** A committed split activation hands input to its terminal or chat surface.
 * Use the requested destination while a cold guest still reports about:blank;
 * later observed URLs must win so an unrelated navigation is never refocused. */
export function splitInputFocusRequest(
  commit: RendererTabSplitCommit,
  handle: { id: number; url?: string; isDestroyed?: boolean } | null,
  currentActiveTabId: number | null,
) {
  const targetUrl = !handle?.url || handle.url === 'about:blank'
    ? commit.targetUrl
    : handle.url
  if (
    commit.presentation !== 'full'
    || !commit.kind.startsWith('split-tab-with-')
    || !handle
    || handle.isDestroyed
    || handle.id !== commit.tabId
    || handle.id !== commit.snapshot.activeTabId
    || handle.id !== currentActiveTabId
    || (!isTerminalPageUrl(targetUrl) && !isChatComposerSurfaceUrl(targetUrl))
  ) return null
  return {
    reason: 'active-tab-create' as const,
    targetTabId: handle.id,
    targetCellId: activeGuestFocusCellId(commit.snapshot.splits, handle.id),
    targetUrl,
  }
}
