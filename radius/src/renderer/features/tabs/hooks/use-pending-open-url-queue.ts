import * as React from 'react'

import type { OpenUrlInTabRequest } from '@shared/tabs/open-url-in-tab'

export function usePendingOpenUrlQueue({
  ready,
  createTab,
}: {
  ready: boolean
  createTab: (url?: string, activate?: boolean) => Promise<number | null>
}) {
  const pendingOpenUrlsRef = React.useRef<OpenUrlInTabRequest[]>([])

  React.useEffect(() => {
    const unsubscribe = window.browserShell.onOpenUrlInTab((request) => {
      if (!request?.url) return
      if (ready) {
        void createTab(request.url, request.active !== false)
      } else {
        pendingOpenUrlsRef.current.push(request)
      }
    })
    return unsubscribe
  }, [ready, createTab])

  React.useEffect(() => {
    if (!ready) return
    if (pendingOpenUrlsRef.current.length === 0) return
    const queued = pendingOpenUrlsRef.current
    pendingOpenUrlsRef.current = []
    for (const request of queued) {
      void createTab(request.url, request.active !== false)
    }
  }, [ready, createTab])
}
