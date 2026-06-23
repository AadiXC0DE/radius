export type ExtensionListApi = {
  getAllExtensions?: () => unknown
}

export type ExtensionListSession = {
  extensions?: ExtensionListApi
}

type RestoredNavigationEntry = {
  url?: unknown
}

type RestoredNavigationHistory = {
  activeIndex?: unknown
  entries?: unknown
}

type RestoredTab = {
  url?: unknown
  navigationHistory?: RestoredNavigationHistory
}

type RestoredWindow = {
  tabs?: unknown
}

type RestoredExtensionTabsWaitOptions = {
  timeoutMs?: number
  intervalMs?: number
  delay?: (ms: number) => Promise<void>
  now?: () => number
}

export type RestoredExtensionTabsReadyResult = {
  extensionIds: string[]
  loadedExtensionIds: string[]
  missingExtensionIds: string[]
  ready: boolean
  timedOut: boolean
  waitedMs: number
  error?: string
}

const DEFAULT_RESTORED_EXTENSION_TABS_READY_TIMEOUT_MS = 5_000
const DEFAULT_RESTORED_EXTENSION_TABS_READY_INTERVAL_MS = 50
const CHROME_EXTENSION_ID_PATTERN = /^[a-p]{32}$/u

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms))
  })
}

export function extensionIdFromChromeExtensionUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'chrome-extension:') return null
    const extensionId = url.hostname.toLowerCase()
    return CHROME_EXTENSION_ID_PATTERN.test(extensionId) ? extensionId : null
  } catch {
    return null
  }
}

function activeNavigationHistoryUrl(tab: RestoredTab): string | null {
  const history = tab.navigationHistory
  if (!history || typeof history !== 'object') return null
  if (!Array.isArray(history.entries)) return null
  if (
    typeof history.activeIndex !== 'number' ||
    !Number.isInteger(history.activeIndex) ||
    history.activeIndex < 0 ||
    history.activeIndex >= history.entries.length
  ) {
    return null
  }
  const entry = history.entries[history.activeIndex] as RestoredNavigationEntry | null
  return typeof entry?.url === 'string' ? entry.url : null
}

export function extensionIdsForRestoredTabSessionWindows(windows: RestoredWindow[]): string[] {
  const extensionIds = new Set<string>()
  for (const window of windows) {
    if (!Array.isArray(window.tabs)) continue
    for (const tab of window.tabs as RestoredTab[]) {
      const tabUrlExtensionId = extensionIdFromChromeExtensionUrl(tab?.url)
      if (tabUrlExtensionId) {
        extensionIds.add(tabUrlExtensionId)
      }
      const activeHistoryExtensionId = extensionIdFromChromeExtensionUrl(activeNavigationHistoryUrl(tab))
      if (activeHistoryExtensionId) {
        extensionIds.add(activeHistoryExtensionId)
      }
    }
  }
  return Array.from(extensionIds).sort()
}

function extensionIdsFromApiResult(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const extensionIds = new Set<string>()
  for (const extension of value) {
    if (!extension || typeof extension !== 'object') continue
    const id = (extension as { id?: unknown }).id
    if (typeof id === 'string' && CHROME_EXTENSION_ID_PATTERN.test(id)) {
      extensionIds.add(id)
    }
  }
  return Array.from(extensionIds).sort()
}

export async function waitForRestoredExtensionTabsReady(
  browserSession: ExtensionListSession,
  restoredWindows: RestoredWindow[],
  options: RestoredExtensionTabsWaitOptions = {},
): Promise<RestoredExtensionTabsReadyResult> {
  const extensionIds = extensionIdsForRestoredTabSessionWindows(restoredWindows)
  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_RESTORED_EXTENSION_TABS_READY_TIMEOUT_MS)
  const intervalMs = Math.max(1, options.intervalMs ?? DEFAULT_RESTORED_EXTENSION_TABS_READY_INTERVAL_MS)
  const delay = options.delay ?? defaultDelay
  const now = options.now ?? Date.now
  const startTime = now()

  if (extensionIds.length === 0) {
    return {
      extensionIds,
      loadedExtensionIds: [],
      missingExtensionIds: [],
      ready: true,
      timedOut: false,
      waitedMs: 0,
    }
  }

  const extensions = browserSession.extensions
  if (typeof extensions?.getAllExtensions !== 'function') {
    return {
      extensionIds,
      loadedExtensionIds: [],
      missingExtensionIds: extensionIds,
      ready: false,
      timedOut: false,
      waitedMs: 0,
      error: 'session.extensions.getAllExtensions is unavailable',
    }
  }

  const deadline = startTime + timeoutMs
  let loadedExtensionIds: string[] = []
  let missingExtensionIds = extensionIds
  let lastError: string | undefined

  while (true) {
    try {
      loadedExtensionIds = extensionIdsFromApiResult(extensions.getAllExtensions())
      const loadedSet = new Set(loadedExtensionIds)
      missingExtensionIds = extensionIds.filter((extensionId) => !loadedSet.has(extensionId))
      lastError = undefined
      if (missingExtensionIds.length === 0) {
        return {
          extensionIds,
          loadedExtensionIds,
          missingExtensionIds,
          ready: true,
          timedOut: false,
          waitedMs: Math.max(0, now() - startTime),
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }

    const remainingMs = deadline - now()
    if (remainingMs <= 0) break
    await delay(Math.min(intervalMs, remainingMs))
  }

  return {
    extensionIds,
    loadedExtensionIds,
    missingExtensionIds,
    ready: false,
    timedOut: true,
    waitedMs: Math.max(0, now() - startTime),
    ...(lastError ? { error: lastError } : {}),
  }
}
