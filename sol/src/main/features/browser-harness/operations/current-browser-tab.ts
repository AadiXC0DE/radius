/**
 * The renderer's active tab (`current`) is the globally-focused browser tab,
 * which for a side chat can be a background tab from another browser view —
 * marked current but not visible — while the chat is attached to a visible
 * page. When that happens, report the page the chat is actually looking at
 * (the focused visible tab, else any visible tab) so the agent targets it
 * instead of a stale off-view tab. The active tab is kept as-is whenever it is
 * visible, so the common single-view case is unchanged.
 *
 * Kept free of Electron imports so it can be unit-tested directly.
 */
export function pickCurrentBrowserTab(
  tabsList: Array<Record<string, unknown>>,
  focusedBrowserTabId: number | null | undefined,
): Record<string, unknown> | null {
  const active = tabsList.find((tab) => tab.current === true) ?? null
  if (active && active.visible === true) return active

  const focusedId = focusedBrowserTabId === undefined || focusedBrowserTabId === null
    ? null
    : String(focusedBrowserTabId)
  const focusedVisible = focusedId
    ? tabsList.find((tab) => (
      tab.visible === true && (String(tab.tabId) === focusedId || String(tab.browserTabId) === focusedId)
    ))
    : undefined
  if (focusedVisible) return focusedVisible

  return tabsList.find((tab) => tab.visible === true) ?? active
}
