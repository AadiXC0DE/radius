import { useEffect, useState } from 'react'

import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

export type BrowserWebContentsHandle = WebContentsHandle & {
  readonly loadProgress?: number
  readonly devToolsOpened?: boolean
  openDevTools?: (options?: { mode?: 'right' | 'bottom' | 'detach' | 'undocked'; activate?: boolean; title?: string }) => void
  closeDevTools?: () => void
  setDevToolsWebContents?: (devToolsWebContentsId: number) => void
  cookies?: { clear: (details: { url: string }) => Promise<void> }
  storage?: { clearAll: () => Promise<void> }
  contentSettings?: {
    get: (type: string, url: string) => Promise<string>
    set: (type: string, pattern: string, value: string) => Promise<void>
  }
}

export interface WebContentsStateSnapshot {
  url: string
  title: string
  loading: boolean
  loadProgress: number
  canGoBack: boolean
  canGoForward: boolean
  devToolsOpened: boolean
  favicons: string[]
}

export function captureWebContentsState(
  webContents: WebContentsHandle,
): WebContentsStateSnapshot {
  const typed = webContents as BrowserWebContentsHandle
  return {
    url: webContents.url,
    title: webContents.title,
    loading: webContents.loading,
    loadProgress:
      typeof typed.loadProgress === 'number'
        ? typed.loadProgress
        : webContents.loading
          ? 0.1
          : 1,
    canGoBack: webContents.canGoBack,
    canGoForward: webContents.canGoForward,
    devToolsOpened: Boolean(typed.devToolsOpened),
    favicons: Array.isArray(webContents.favicons) ? webContents.favicons : [],
  }
}

export function useWebContentsState(
  webContents: WebContentsHandle | null | undefined,
): WebContentsStateSnapshot | null {
  const [snapshot, setSnapshot] = useState<WebContentsStateSnapshot | null>(() =>
    webContents ? captureWebContentsState(webContents) : null,
  )

  useEffect(() => {
    if (!webContents) {
      setSnapshot(null)
      return
    }

    setSnapshot(captureWebContentsState(webContents))
    return webContents.observeState(() => {
      setSnapshot(captureWebContentsState(webContents))
    })
  }, [webContents])

  return snapshot
}
