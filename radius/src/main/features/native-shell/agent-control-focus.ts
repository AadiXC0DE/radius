import type { NativeBrowserShellState } from '@shared/native-shell/contracts'

type FocusTab = {
  webContentsHandleId?: number
  webContents?: {
    isDestroyed(): boolean
    isFocused(): boolean
    on(event: 'focus' | 'destroyed', listener: () => void): unknown
    removeListener(event: 'focus' | 'destroyed', listener: () => void): unknown
  } | null
}
type FocusState = Pick<NativeBrowserShellState, 'tabs' | 'browserContentHidden' | 'contentFullscreen'>

/** Use holder identity to move only the covered page's native keyboard focus. */
export function focusClaimedPageControls(
  state: FocusState,
  getTabs: () => readonly FocusTab[],
  focus: (tabId: number) => boolean,
): boolean {
  if (state.browserContentHidden || state.contentFullscreen) return false
  const claimed = new Set(state.tabs.filter(tab => tab.agentControlId).map(tab => tab.tabId))
  if (claimed.size === 0) return false
  for (const tab of getTabs()) {
    if (tab.webContentsHandleId === undefined || !claimed.has(tab.webContentsHandleId)
      || !tab.webContents || tab.webContents.isDestroyed() || !tab.webContents.isFocused()) continue
    // Native chrome validates that this claimed pane is still visible. No
    // window activation, global focus change, or focus stolen from chat.
    if (focus(tab.webContentsHandleId)) return true
  }
  return false
}

/** Keep physical focus covered even when agent clicks refocus the guest. */
export class NativeAgentControlFocusController {
  private state: FocusState | null = null
  private readonly subscriptions = new Map<number, {
    page: NonNullable<FocusTab['webContents']>
    dispose(): void
  }>()

  constructor(private readonly getTabs: () => readonly FocusTab[], private readonly focus: (tabId: number) => boolean) {}

  update(state: FocusState): void {
    const unchanged = this.state === state
    this.state = state
    const claimed = new Set(state.browserContentHidden || state.contentFullscreen
      ? [] : state.tabs.filter(tab => tab.agentControlId).map(tab => tab.tabId))
    if (unchanged && claimed.size === this.subscriptions.size
      && [...claimed].every(id => this.subscriptions.has(id))
      && ![...this.subscriptions.values()].some(({ page }) => !page.isDestroyed() && page.isFocused())) {
      // Geometry is published every resize frame. Only read the native tab
      // catalog again if a page actually needs its keyboard focus covered.
      return
    }
    const tabs = claimed.size ? this.getTabs() : []
    const eligible = new Map(tabs.flatMap(tab => tab.webContentsHandleId !== undefined
      && claimed.has(tab.webContentsHandleId) && tab.webContents && !tab.webContents.isDestroyed()
      ? [[tab.webContentsHandleId, tab.webContents] as const] : []))
    for (const [id, entry] of this.subscriptions) {
      if (eligible.get(id) === entry.page) continue
      entry.dispose()
      this.subscriptions.delete(id)
    }
    for (const [id, page] of eligible) {
      if (this.subscriptions.has(id)) continue
      const onFocus = () => {
        if (this.state && this.subscriptions.get(id)?.page === page) {
          focusClaimedPageControls(this.state, this.getTabs, this.focus)
        }
      }
      const onDestroyed = () => {
        if (this.subscriptions.get(id)?.page !== page) return
        this.subscriptions.get(id)?.dispose()
        this.subscriptions.delete(id)
      }
      this.subscriptions.set(id, { page, dispose: () => {
        page.removeListener('focus', onFocus)
        page.removeListener('destroyed', onDestroyed)
      } })
      page.on('focus', onFocus)
      page.on('destroyed', onDestroyed)
    }
    focusClaimedPageControls(state, () => tabs, this.focus)
  }

  release(): void {
    this.state = null
    for (const entry of this.subscriptions.values()) entry.dispose()
    this.subscriptions.clear()
  }
}
