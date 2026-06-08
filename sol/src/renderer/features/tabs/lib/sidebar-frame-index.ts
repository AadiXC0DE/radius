export function resolveSidebarFrameGlobalInsertionIndex(input: {
  frameTabIds: readonly number[]
  liveTabIds: readonly number[]
  newIndex: number
}): number {
  const liveTabIdSet = new Set(input.liveTabIds)
  const frameTabIds = input.frameTabIds.filter((tabId) => liveTabIdSet.has(tabId))
  const targetIndex = Math.max(0, Math.min(frameTabIds.length, Math.floor(input.newIndex)))
  const targetTabId = frameTabIds[targetIndex]
  if (targetTabId !== undefined) {
    const liveIndex = input.liveTabIds.indexOf(targetTabId)
    return liveIndex >= 0 ? liveIndex : targetIndex
  }

  const lastFrameTabId = frameTabIds[frameTabIds.length - 1]
  if (lastFrameTabId !== undefined) {
    const liveIndex = input.liveTabIds.indexOf(lastFrameTabId)
    return liveIndex >= 0 ? liveIndex + 1 : input.liveTabIds.length
  }

  return 0
}
