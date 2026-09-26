type TabGroupLinksState = {
  tabGroups: readonly { id: string; tabIds: readonly number[] }[]
  tabById: ReadonlyMap<number, { url?: string | null }>
}

export async function copyTabGroupLinks(
  groupId: string,
  state: TabGroupLinksState,
  browserShell: Pick<Window['browserShell'], 'writeClipboardText' | 'showJavaScriptDialog'> = window.browserShell,
): Promise<void> {
  const group = state.tabGroups.find((candidate) => candidate.id === groupId)
  if (!group) return

  const links = group.tabIds
    .map((tabId) => state.tabById.get(tabId)?.url?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
  if (!links) return

  try {
    if (await browserShell.writeClipboardText(links)) return
  } catch (error) {
    console.warn('[tabs] Failed to copy group links', error)
  }

  try {
    await browserShell.showJavaScriptDialog({
      kind: 'alert',
      origin: 'Radius',
      message: 'Unable to copy group links to the clipboard. Please try again.',
    })
  } catch (error) {
    console.warn('[tabs] Failed to show the clipboard error dialog', error)
  }
}
