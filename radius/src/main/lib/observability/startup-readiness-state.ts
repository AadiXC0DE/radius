import { createHash } from 'node:crypto'

const numericFields = new Set(['windowId', 'webContentsId', 'hostWindowId', 'sourceWindowId', 'targetWindowId',
  'windowCount', 'tabCount', 'initialTabCount', 'nativeTabCount', 'requestedTabCount', 'restoredWindowCount',
  'elapsedMs', 'durationMs', 'waitMs', 'eventLoopLagMs', 'rssMb', 'webContentsCount', 'pendingCount', 'pid', 'exitCode'])
const booleanFields = new Set(['requestedShow', 'show', 'isVisible', 'isFocused', 'isLoading', 'isMainFrame',
  'appReady', 'documentReady', 'paintReady', 'nativeReady', 'collectionReady', 'destroyed', 'success'])
const identityFields = new Set(['profileId', 'spaceId', 'tabSessionWindowId'])
const textFields = new Set(['reason', 'phase', 'outcome', 'errorName', 'targetVersion', 'restartId', 'previousRunId'])

/** Never serialize tab URLs, titles, snapshots, paths, arbitrary errors or
 * callback payloads. Session keys correlate boots without exposing identity. */
export function startupReadinessAttributes(input: Record<string, unknown>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(input)) {
    if (numericFields.has(key) && typeof value === 'number' && Number.isFinite(value)) result[key] = value
    else if (booleanFields.has(key) && typeof value === 'boolean') result[key] = value
    else if (identityFields.has(key) && typeof value === 'string') {
      result[`${key}Hash`] = createHash('sha256').update(value).digest('hex').slice(0, 16)
    } else if (textFields.has(key) && typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value)) result[key] = value
  }
  return result
}

type WindowReadiness = {
  windowId: number; requestedShow: boolean; documentReady: boolean; paintReady: boolean
  nativeReady: boolean; collectionReady: boolean; isVisible: boolean; destroyed: boolean
  phase: string; elapsedMs: number
}

/** Bounded startup state retained independently of Sentry's breadcrumb ring. */
export class StartupReadinessState {
  private readonly windows = new Map<number, WindowReadiness>()
  private events = 0
  constructor(private readonly emit: (event: string, attributes: Record<string, string | number | boolean>) => void) {}

  record(event: string, input: Record<string, unknown>, elapsedMs: number): void {
    const attributes = startupReadinessAttributes(input)
    const id = typeof attributes.windowId === 'number' ? attributes.windowId : null
    if (id !== null) {
      let state = this.windows.get(id)
      if (!state && this.windows.size < 64) {
        state = { windowId: id, requestedShow: false, documentReady: false, paintReady: false,
          nativeReady: false, collectionReady: false, isVisible: false, destroyed: false, phase: event, elapsedMs }
        this.windows.set(id, state)
      }
      if (state) {
        if (typeof attributes.requestedShow === 'boolean') state.requestedShow = attributes.requestedShow
        if (typeof attributes.isVisible === 'boolean') state.isVisible = attributes.isVisible
        if (event === 'webcontents:did-finish-load') state.documentReady = true
        if (event === 'browser-window:ready-to-show') state.paintReady = true
        if (event === 'native-shell:attached') state.nativeReady = true
        if (event === 'native-shell:detached') state.nativeReady = false
        if (event === 'space-collection:ready') state.collectionReady = true
        if (event === 'browser-window:show') state.isVisible = true
        if (event === 'browser-window:hide') state.isVisible = false
        if (event === 'browser-window:closed') state.destroyed = true
        state.phase = event; state.elapsedMs = elapsedMs
      }
    }
    if (this.events < 1024) {
      this.events++
      this.emit(event, { ...attributes, elapsedMs })
    }
  }

  pending(): WindowReadiness[] {
    return [...this.windows.values()].filter(window => !window.destroyed && !window.isVisible).map(window => ({ ...window }))
  }
}
