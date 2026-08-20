import * as React from 'react'
import { useToolHostContext } from '@inspector/chat-ui/tools'

export function ChatLinkNavigationBoundary({ children }: { children: React.ReactNode }) {
  const { openLinkHref } = useToolHostContext()

  const handleClickCapture = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return
    }

    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest<HTMLAnchorElement>('a[href]')
    if (!anchor || anchor.hasAttribute('download')) return
    const href = anchor.getAttribute('href')?.trim()
    if (!href || !openLinkHref?.(href)) return

    event.preventDefault()
    event.stopPropagation()
  }, [openLinkHref])

  return (
    <div className="contents" data-chat-link-navigation-scope="" onClickCapture={handleClickCapture}>
      {children}
    </div>
  )
}
