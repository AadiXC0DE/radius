import * as React from 'react'

export function usePendingOpenUrlQueue({
  ready,
  createTab,
}: {
  ready: boolean
  createTab: (url?: string, activate?: boolean) => Promise<number | null>
}) {
  const pendingOpenUrlsRef = React.useRef<string[]>([])

  React.useEffect(() => {
    const unsubscribe = window.browserShell.onOpenUrlInTab((request) => {
      if (!request?.url) return
      if (ready) {
        void createTab(request.url)
      } else {
        pendingOpenUrlsRef.current.push(request.url)
      }
    })
    return unsubscribe
  }, [ready, createTab])

  React.useEffect(() => {
    if (!ready) return
    if (pendingOpenUrlsRef.current.length === 0) return
    const queued = pendingOpenUrlsRef.current
    pendingOpenUrlsRef.current = []
    for (const url of queued) {
      void createTab(url)
    }
  }, [ready, createTab])
}
