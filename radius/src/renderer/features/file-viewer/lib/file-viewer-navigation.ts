import {
  buildFileViewerHistoryUrl,
  type FileViewerPageUrlPayload,
} from '@shared/internal-pages/urls'

export interface FileViewerHistoryWriter {
  pushState(data: unknown, unused: string, url?: string | URL | null): void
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
