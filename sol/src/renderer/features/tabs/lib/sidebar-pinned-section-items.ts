export type SidebarPinnedEntryLike = {
  leaves: readonly { tabId: number }[]
}

export type SidebarPinnedSectionItems<T extends SidebarPinnedEntryLike> = {
  hasPinnedContent: boolean
  hasPinnedPreview: boolean
  hasPinnedTabs: boolean
  hiddenPinnedSourceTabId: number | null
  pinnedItems: Array<T | null>
  placeholderIndex: number
  visiblePinnedEntries: T[]
}

export function buildSidebarPinnedSectionItems<T extends SidebarPinnedEntryLike>({
  collapseSingleDraggedOut,
  draggedOutTabId,
  draggingTabId,
  pinnedEntries,
  previewInsertionIndex,
}: {
  collapseSingleDraggedOut: boolean
  draggedOutTabId: number | null
  draggingTabId: number | null
  pinnedEntries: readonly T[]
  previewInsertionIndex: number | null
}): SidebarPinnedSectionItems<T> {
  const pinnedPreviewSourceTabId =
    previewInsertionIndex !== null && draggingTabId !== null
      ? draggingTabId
      : null
  const hiddenPinnedSourceTabId = pinnedPreviewSourceTabId ?? draggedOutTabId
  const visiblePinnedEntries = collapseSingleDraggedOut
    ? []
    : hiddenPinnedSourceTabId === null
      ? [...pinnedEntries]
      : pinnedEntries.filter((entry) =>
          !entry.leaves.some((leaf) => leaf.tabId === hiddenPinnedSourceTabId),
        )
  const hasPinnedPreview =
    previewInsertionIndex !== null &&
    draggingTabId !== null &&
    !collapseSingleDraggedOut
  const hasPinnedTabs = visiblePinnedEntries.length > 0
  const hasPinnedContent = hasPinnedTabs || hasPinnedPreview
  const placeholderIndex =
    !hasPinnedPreview || previewInsertionIndex === null
      ? -1
      : Math.max(0, Math.min(visiblePinnedEntries.length, previewInsertionIndex))
  const pinnedItems = hasPinnedPreview
    ? [
        ...visiblePinnedEntries.slice(0, placeholderIndex),
        null,
        ...visiblePinnedEntries.slice(placeholderIndex),
      ]
    : [...visiblePinnedEntries]

  return {
    hasPinnedContent,
    hasPinnedPreview,
    hasPinnedTabs,
    hiddenPinnedSourceTabId,
    pinnedItems,
    placeholderIndex,
    visiblePinnedEntries,
  }
}
