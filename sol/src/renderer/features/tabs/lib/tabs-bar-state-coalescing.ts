export function shouldBypassTabsBarStateCoalescingForReorder(
  previousTabIds: readonly number[],
  nextTabIds: readonly number[],
): boolean {
  if (previousTabIds.length !== nextTabIds.length) return false

  const previousTabIdSet = new Set(previousTabIds)
  if (previousTabIdSet.size !== previousTabIds.length) return false

  let orderChanged = false
  for (let index = 0; index < nextTabIds.length; index += 1) {
    const tabId = nextTabIds[index]
    if (!previousTabIdSet.has(tabId)) return false
    if (tabId !== previousTabIds[index]) orderChanged = true
  }
  return orderChanged
}
