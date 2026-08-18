export type BrowserTabSessionTab = {
  tabId: number
  webContentsId: number
  url: string
  title: string
  active: boolean
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  favicons: string[]
}

export type BrowserTabSessionState = {
  tabs: BrowserTabSessionTab[]
  activeTabId: number | null
  tabOrder: number[]
  updatedAt: number
}

const STORAGE_KEY = 'browser-shell.browser-session.v1'

const EMPTY_STATE: BrowserTabSessionState = {
  tabs: [],
  activeTabId: null,
  tabOrder: [],
  updatedAt: 0,
}

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function readPersistedState(): BrowserTabSessionState {
  if (!canUseStorage()) return EMPTY_STATE

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY_STATE
    const parsed = JSON.parse(raw) as Partial<BrowserTabSessionState>
    const tabs = Array.isArray(parsed.tabs)
      ? parsed.tabs.filter((tab): tab is BrowserTabSessionTab => typeof tab?.tabId === 'number')
      : []
    return createBrowserTabSessionState(tabs, parsed.tabOrder)
  } catch {
    return EMPTY_STATE
  }
}

function persistState(state: BrowserTabSessionState): void {
  if (!canUseStorage()) return

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Persistence is best-effort.
  }
}

export function createBrowserTabSessionState(
  tabs: BrowserTabSessionTab[],
  previousOrder: number[] = [],
): BrowserTabSessionState {
  const tabsById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  const liveIds = new Set(tabsById.keys())
  const tabOrder = previousOrder.filter((id) => liveIds.has(id))

  for (const tab of tabs) {
    if (!tabOrder.includes(tab.tabId)) {
      tabOrder.push(tab.tabId)
    }
  }

  const orderedTabs = tabOrder
    .map((id) => tabsById.get(id))
    .filter((tab): tab is BrowserTabSessionTab => tab !== undefined)
  const activeTabId = orderedTabs.find((tab) => tab.active)?.tabId ?? null

  return {
    tabs: orderedTabs,
    activeTabId,
    tabOrder,
    updatedAt: Date.now(),
  }
}

class BrowserTabSessionStore {
  private state = readPersistedState()
  private listeners = new Set<() => void>()

  getSnapshot = (): BrowserTabSessionState => {
    return this.state
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  updateFromTabs(tabs: BrowserTabSessionTab[]): BrowserTabSessionState {
    this.state = createBrowserTabSessionState(tabs, this.state.tabOrder)
    persistState(this.state)
    this.emit()
    return this.state
  }

  activateTab(tabId: number): BrowserTabSessionState {
    this.state = {
      ...this.state,
      activeTabId: tabId,
      tabs: this.state.tabs.map((tab) => ({ ...tab, active: tab.tabId === tabId })),
      updatedAt: Date.now(),
    }
    persistState(this.state)
    this.emit()
    return this.state
  }

  reorderTabs(tabOrder: number[]): BrowserTabSessionState {
    const liveIds = new Set(this.state.tabs.map((tab) => tab.tabId))
    const nextOrder = tabOrder.filter((tabId) => liveIds.has(tabId))
    for (const tab of this.state.tabs) {
      if (!nextOrder.includes(tab.tabId)) {
        nextOrder.push(tab.tabId)
      }
    }
    this.state = createBrowserTabSessionState(this.state.tabs, nextOrder)
    persistState(this.state)
    this.emit()
    return this.state
  }

  removeTab(tabId: number): BrowserTabSessionState {
    const nextTabs = this.state.tabs.filter((tab) => tab.tabId !== tabId)
    const nextOrder = this.state.tabOrder.filter((id) => id !== tabId)
    this.state = createBrowserTabSessionState(nextTabs, nextOrder)
    persistState(this.state)
    this.emit()
    return this.state
  }

  clear(): void {
    this.state = EMPTY_STATE
    persistState(this.state)
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export const browserTabSessionStore = new BrowserTabSessionStore()
