import * as React from 'react'

import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { RendererFindInPageService } from '@renderer/features/find-in-page/renderer-find-in-page-service'
import { getViewportRect } from '@renderer/features/shell/lib/find-in-page-result'

export interface UseFindInPageSessionOptions {
  webContents: WebContentsHandle | null
  contentViewElement: ContentViewElement | null
  getContentContainer: () => HTMLElement | null
  url: string | undefined
}

/** Legacy renderer-shell adapter. Native viewport hosting binds the same
 * window-scoped service from NativeBrowserShellApplicationController instead. */
export function useFindInPageSession({
  webContents,
  contentViewElement,
  getContentContainer,
  url,
}: UseFindInPageSessionOptions): void {
  const serviceRef = React.useRef<RendererFindInPageService | null>(null)
  if (!serviceRef.current) serviceRef.current = new RendererFindInPageService()
  const service = serviceRef.current

  React.useEffect(() => {
    service.updateTarget({
      webContents,
      contentViewElement,
      getViewportRect: () => getViewportRect(getContentContainer()),
      targetWebContentsId: webContents?.id ?? null,
      url,
    })
  }, [contentViewElement, getContentContainer, service, url, webContents])

  React.useEffect(() => {
    service.start()
    return () => service.stop()
  }, [service])
}
