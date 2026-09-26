import {
  buildFileViewerHistoryUrl,
  type FileViewerPageUrlPayload,
} from '@shared/internal-pages/urls'

export interface FileViewerHistoryWriter {
  pushState(data: unknown, unused: string, url?: string | URL | null): void
}

type ViewerHistory = FileViewerHistoryWriter & Pick<History, 'state' | 'replaceState' | 'go'>
type HistoryPosition = { session: string; index: number }
const POSITION_KEY = 'radiusFileViewerPosition'

function historyPosition(state: unknown): HistoryPosition | null {
  const position = state && typeof state === 'object' ? Reflect.get(state, POSITION_KEY) : null
  return position && typeof position.session === 'string' && Number.isSafeInteger(position.index)
    ? position : null
}

export function createFileViewerHistory(history: ViewerHistory, getEntryIndex: () => number | undefined = () => undefined) {
  const initialPosition = historyPosition(history.state)
  let session = initialPosition?.session ?? crypto.randomUUID()
  let acceptedIndex = getEntryIndex() ?? initialPosition?.index ?? 0
  let restoring = false
  const stamp = (state: unknown, index: number) => ({
    ...(state && typeof state === 'object' ? state : {}),
    [POSITION_KEY]: { session, index },
  })
  history.replaceState(stamp(history.state, acceptedIndex), '')

  return {
    pushState(data: unknown, unused: string, url?: string | URL | null) {
      if (restoring) throw new Error('History is still returning to the edited file. Please try again.')
      const nextIndex = acceptedIndex + 1
      history.pushState(stamp(data, nextIndex), unused, url)
      acceptedIndex = getEntryIndex() ?? nextIndex
    },
    get restoring() { return restoring },
    traverse(allowNavigation: () => boolean): { accepted: boolean; error: string | null } {
      const position = historyPosition(history.state)
      const requestedIndex = getEntryIndex() ?? (position?.session === session ? position.index : undefined)
      if (restoring && requestedIndex === acceptedIndex) {
        restoring = false
        return { accepted: false, error: null }
      }
      if (!restoring && allowNavigation()) {
        if (requestedIndex === undefined) session = crypto.randomUUID()
        acceptedIndex = requestedIndex ?? 0
        try {
          history.replaceState(stamp(history.state, acceptedIndex), '')
          return { accepted: true, error: null }
        } catch (error) {
          return { accepted: true, error: error instanceof Error ? error.message : String(error) }
        }
      }
      if (requestedIndex === undefined) {
        return { accepted: false, error: 'Your edits are preserved, but this older history entry cannot be restored automatically.' }
      }
      const delta = acceptedIndex - requestedIndex
      if (delta !== 0) {
        restoring = true
        try {
          history.go(delta)
        } catch (error) {
          restoring = false
          return { accepted: false, error: error instanceof Error ? error.message : String(error) }
        }
      }
      return { accepted: false, error: null }
    },
  }
}

export type FileViewerNavigationResult = {
  url: string
  historyUpdated: boolean
  error: string | null
}

/**
 * Commit viewer selection before touching browser history. History is useful
 * for Back/Forward and tab restoration, but it must never be allowed to make a
 * valid file selection appear inert.
 */
export function commitFileViewerNavigation({
  currentUrl,
  history,
  payload,
  setPayload,
}: {
  currentUrl: string
  history: FileViewerHistoryWriter
  payload: FileViewerPageUrlPayload
  setPayload: (payload: FileViewerPageUrlPayload) => void
}): FileViewerNavigationResult {
  const url = buildFileViewerHistoryUrl(currentUrl, payload)
  setPayload(payload)

  try {
    history.pushState(null, '', url)
    return { url, historyUpdated: true, error: null }
  } catch (error) {
    return {
      url,
      historyUpdated: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
