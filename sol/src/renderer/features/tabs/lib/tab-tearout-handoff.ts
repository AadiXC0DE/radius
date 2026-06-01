import type { PendingTearOutAdoption } from '@shared/tabs/tab-tearout'
import type { TabManager, WebContentsHandle } from '../runtime/tab-manager'

export interface PendingTearOutTabAdoptionResult {
  adoptedWebContents: WebContentsHandle
  nextActiveTabId: number
  orderedTabIds: number[]
}

export function adoptPendingTearOutTab(options: {
  activeTabId: number | null
  lookupWebContentsById: (webContentsId: number) => WebContentsHandle | null
  manager: TabManager
  pending: PendingTearOutAdoption
}): PendingTearOutTabAdoptionResult | null {
  const { activeTabId, lookupWebContentsById, manager, pending } = options
  if (!pending.tab) return null

  const adoptedWebContents = lookupWebContentsById(pending.tab.webContentsId)
  if (!adoptedWebContents || adoptedWebContents.isDestroyed) {
    return null
  }

  if (pending.insertionIndex === undefined) {
    for (const handle of [...manager.list()]) {
      if (handle !== adoptedWebContents) {
        manager.close(handle)
      }
    }
  }

  manager.adopt(adoptedWebContents)

  const handlesAfterAdopt = manager.list()
  const fallbackIndex = Math.max(0, handlesAfterAdopt.length - 1)
  const targetIndex = Math.max(
    0,
    Math.min(fallbackIndex, pending.insertionIndex ?? fallbackIndex),
  )
  manager.move(adoptedWebContents, targetIndex)

  const orderedTabIds = manager.list().map((handle) => handle.id)
  const shouldActivateAdoptedTab =
    pending.insertionIndex === undefined ||
    activeTabId === null ||
    !orderedTabIds.includes(activeTabId)
  const nextActiveTabId = shouldActivateAdoptedTab ? adoptedWebContents.id : activeTabId

  return {
    adoptedWebContents,
    nextActiveTabId,
    orderedTabIds,
  }
}
