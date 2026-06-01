import * as React from 'react'
import { ChevronsRight, Globe2 } from 'lucide-react'
import { useRenderableFavicon } from '@renderer/shared/hooks/use-renderable-favicon'

export interface BookmarkBarItem {
  id: string
  title: string
  url: string
  faviconUrl?: string
  folderTitle?: string
}

interface BookmarksBarProps {
  items: readonly BookmarkBarItem[]
  onOpenUrl: (url: string) => void
}

const BOOKMARK_OVERFLOW_BUTTON_WIDTH = 34

function bookmarkTitle(bookmark: BookmarkBarItem): string {
  return bookmark.title.trim() || bookmark.url
}

function bookmarkTooltip(bookmark: BookmarkBarItem): string {
  const folderTitle = bookmark.folderTitle?.trim()
  return folderTitle ? `${folderTitle} - ${bookmark.url}` : bookmark.url
}

function BookmarkIcon({
  bookmark,
}: {
  bookmark: BookmarkBarItem
}) {
  const { faviconSrc, handleFaviconError } = useRenderableFavicon(bookmark.faviconUrl)

  if (faviconSrc) {
    return (
      <img
        className="browser-bookmarks-bar__icon"
        src={faviconSrc}
        alt=""
        aria-hidden="true"
        decoding="async"
        draggable={false}
        onError={handleFaviconError}
      />
    )
  }

  return (
    <Globe2
      className="browser-bookmarks-bar__icon"
      aria-hidden="true"
    />
  )
}

function BookmarkButton({
  bookmark,
  onOpenUrl,
  measureRef,
}: {
  bookmark: BookmarkBarItem
  onOpenUrl: (url: string) => void
  measureRef?: (element: HTMLButtonElement | null) => void
}) {
  const title = bookmarkTitle(bookmark)
  return (
    <button
      ref={measureRef}
      type="button"
      className="browser-bookmarks-bar__item"
      title={bookmarkTooltip(bookmark)}
      onClick={() => onOpenUrl(bookmark.url)}
    >
      <BookmarkIcon bookmark={bookmark} />
      <span className="browser-bookmarks-bar__label">
        {title}
      </span>
    </button>
  )
}

function useVisibleBookmarkCount(items: readonly BookmarkBarItem[]) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const measureRefs = React.useRef<Array<HTMLButtonElement | null>>([])
  const [visibleCount, setVisibleCount] = React.useState(items.length)

  const measure = React.useCallback(() => {
    const container = containerRef.current
    if (!container) return

    const widths = items.map((_, index) => measureRefs.current[index]?.offsetWidth ?? 0)
    let used = 0
    let nextVisibleCount = items.length
    for (let index = 0; index < widths.length; index += 1) {
      const remainingAfterItem = items.length - index - 1
      const reserveOverflow = remainingAfterItem > 0 ? BOOKMARK_OVERFLOW_BUTTON_WIDTH : 0
      if (used + widths[index] + reserveOverflow > container.clientWidth) {
        nextVisibleCount = index
        break
      }
      used += widths[index]
    }

    setVisibleCount(nextVisibleCount)
  }, [items])

  React.useLayoutEffect(() => {
    measureRefs.current = measureRefs.current.slice(0, items.length)
    const frame = window.requestAnimationFrame(measure)
    return () => window.cancelAnimationFrame(frame)
  }, [items, measure])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      window.requestAnimationFrame(measure)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [measure])

  return { containerRef, measureRefs, visibleCount }
}

export default function BookmarksBar({
  items,
  onOpenUrl,
}: BookmarksBarProps) {
  const { containerRef, measureRefs, visibleCount } = useVisibleBookmarkCount(items)
  const overflowButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const overflowMenuRef = React.useRef<HTMLDivElement | null>(null)
  const [overflowOpen, setOverflowOpen] = React.useState(false)
  const visibleItems = items.slice(0, visibleCount)
  const overflowItems = items.slice(visibleCount)
  const effectiveOverflowOpen = overflowOpen && overflowItems.length > 0

  React.useEffect(() => {
    if (!effectiveOverflowOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (overflowButtonRef.current?.contains(target)) return
      if (overflowMenuRef.current?.contains(target)) return
      setOverflowOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverflowOpen(false)
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('keydown', handleKeyDown, true)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [effectiveOverflowOpen])

  const handleToggleOverflowMenu = React.useCallback(() => {
    if (overflowItems.length === 0) return
    setOverflowOpen((open) => !open)
  }, [overflowItems.length])

  const handleOpenOverflowBookmark = React.useCallback((url: string) => {
    setOverflowOpen(false)
    onOpenUrl(url)
  }, [onOpenUrl])

  return (
    <div
      className="browser-bookmarks-bar"
      aria-label="Bookmarks"
    >
      <div
        className="browser-bookmarks-bar__track"
      >
        <div ref={containerRef} className="browser-bookmarks-bar__items">
          {visibleItems.map((bookmark) => (
            <BookmarkButton
              key={bookmark.id}
              bookmark={bookmark}
              onOpenUrl={onOpenUrl}
            />
          ))}
          {overflowItems.length > 0 ? (
            <div className="browser-bookmarks-bar__overflow">
              <button
                ref={overflowButtonRef}
                type="button"
                className="browser-bookmarks-bar__more"
                aria-label="Show overflow bookmarks"
                aria-expanded={effectiveOverflowOpen}
                aria-haspopup="menu"
                onClick={handleToggleOverflowMenu}
              >
                <ChevronsRight className="browser-bookmarks-bar__more-icon" aria-hidden="true" />
              </button>
              {effectiveOverflowOpen ? (
                <div
                  ref={overflowMenuRef}
                  className="browser-bookmarks-bar__overflow-menu"
                  role="menu"
                >
                  {overflowItems.map((bookmark) => (
                    <button
                      key={bookmark.id}
                      type="button"
                      className="browser-bookmarks-bar__overflow-item"
                      role="menuitem"
                      title={bookmarkTooltip(bookmark)}
                      onClick={() => handleOpenOverflowBookmark(bookmark.url)}
                    >
                      <BookmarkIcon bookmark={bookmark} />
                      <span className="browser-bookmarks-bar__overflow-label">
                        {bookmarkTitle(bookmark)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="browser-bookmarks-bar__measure" aria-hidden="true">
        {items.map((bookmark, index) => (
          <BookmarkButton
            key={bookmark.id}
            bookmark={bookmark}
            onOpenUrl={onOpenUrl}
            measureRef={(element) => {
              measureRefs.current[index] = element
            }}
          />
        ))}
      </div>
    </div>
  )
}
