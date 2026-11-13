import type { WebContents } from 'electron'
import { CHROME_DOWNLOADS_URL } from '@shared/internal-pages/urls'

type DownloadPage = Pick<WebContents,
  'isDestroyed' | 'getURL' | 'navigationHistory' | 'on' | 'removeListener' | 'loadURL'>

const isEmptyPage = (url: string): boolean => url === '' || url === 'about:blank'

/** An attachment cannot commit a document into a freshly opened tab. */
export function presentInitialNavigationDownload(contents: DownloadPage, urlChain: string[]): void {
  const isInitialDownload = (): boolean => !contents.isDestroyed()
    && contents.navigationHistory.getAllEntries().every(entry => isEmptyPage(entry.url))
    && (isEmptyPage(contents.getURL()) || urlChain.includes(contents.getURL()))
  if (!isInitialDownload()) return

  let navigated = false
  const onNavigation = (_event: unknown, _url: string, _inPlace: boolean, isMainFrame: boolean): void => {
    if (isMainFrame) navigated = true
  }
  contents.on('did-start-navigation', onNavigation)
  // Let Chromium finish handing the response to its download manager before
  // navigating. Never replace a newer navigation or an existing document.
  setImmediate(() => {
    contents.removeListener('did-start-navigation', onNavigation)
    if (navigated || !isInitialDownload()) return
    void contents.loadURL(CHROME_DOWNLOADS_URL).catch(error => {
      if (!contents.isDestroyed()) console.warn('[downloads] Failed to show download page', error)
    })
  })
}
