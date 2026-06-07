import * as React from 'react'
import { ChevronsRight, Globe2 } from 'lucide-react'
import {
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getRenderableFaviconSrc,
  type FaviconWebContentsSource,
} from '@renderer/shared/lib/favicon-cache'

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
  faviconSource?: FaviconWebContentsSource | null
}

const BOOKMARK_OVERFLOW_BUTTON_WIDTH = 34

function bookmarkTitle(bookmark: BookmarkBarItem): string {
  return bookmark.title.trim() || bookmark.url
}

function bookmarkTooltip(bookmark: BookmarkBarItem): string {
  const folderTitle = bookmark.folderTitle?.trim()
  return folderTitle ? `${folderTitle} - ${bookmark.url}` : bookmark.url
}

function readBookmarkFaviconSrc(bookmark: BookmarkBarItem): string | undefined {
  return (
    getRenderableFaviconSrc(bookmark.faviconUrl) ??
    getRenderableFaviconSrc(bookmark.url)
  )
}

function useBookmarkFaviconSrc(
  bookmark: BookmarkBarItem,
  faviconSource: FaviconWebContentsSource | null | undefined,
): {
  faviconSrc: string | undefined
  handleFaviconError: () => void
} {
  const pageUrl = bookmark.url
  const rawFavicon = bookmark.faviconUrl
  const faviconStateKey = `${pageUrl}\u0000${rawFavicon ?? ''}\u0000${faviconSource?.id ?? ''}`
  const [state, setState] = React.useState(() => ({
    key: faviconStateKey,
    resolvedSrc: readBookmarkFaviconSrc(bookmark),
    failedSrc: null as string | null,
  }))
  const effectiveState = state.key === faviconStateKey
    ? state
    : {
        key: faviconStateKey,
        resolvedSrc: readBookmarkFaviconSrc(bookmark),
        failedSrc: null,
      }

  if (state.key !== faviconStateKey) {
    setState(effectiveState)
  }

  const faviconSrc = effectiveState.resolvedSrc && effectiveState.failedSrc !== effectiveState.resolvedSrc
    ? effectiveState.resolvedSrc
    : undefined

  React.useEffect(() => {
    let cancelled = false

    const faviconTasks: Array<Promise<string | null>> = []
    if (faviconSource) {
      faviconTasks.push(ensureSavedPageFaviconDataUri(pageUrl, faviconSource))
    }
    if (rawFavicon) {
      faviconTasks.push(ensureFaviconDataUri(rawFavicon))
    }

    if (faviconTasks.length > 0) {
      void Promise.all(faviconTasks).then((results) => {
        if (cancelled) return
        const resolved = readBookmarkFaviconSrc(bookmark)
        const resolvedSrc =
          resolved ??
          results.find((result): result is string => Boolean(result?.startsWith('data:')))
        setState((current) => (
          current.key === faviconStateKey
            ? { ...current, resolvedSrc }
            : current
        ))
      })
    }

    return () => {
      cancelled = true
    }
  }, [bookmark, faviconSource, faviconStateKey, pageUrl, rawFavicon])

  const handleFaviconError = React.useCallback(() => {
    setState((current) => (
      current.resolvedSrc
        ? { ...current, failedSrc: current.resolvedSrc }
        : current
    ))
  }, [])

  return { faviconSrc, handleFaviconError }
}

function BookmarkIcon({
  bookmark,
  faviconSource,
}: {
  bookmark: BookmarkBarItem
  faviconSource?: FaviconWebContentsSource | null
}) {
  const { faviconSrc, handleFaviconError } = useBookmarkFaviconSrc(bookmark, faviconSource)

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
  faviconSource,
}: {
  bookmark: BookmarkBarItem
  onOpenUrl: (url: string) => void
  measureRef?: (element: HTMLButtonElement | null) => void
  faviconSource?: FaviconWebContentsSource | null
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
      <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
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
  faviconSource = null,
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
              faviconSource={faviconSource}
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
                      <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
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
            faviconSource={faviconSource}
          />
        ))}
      </div>
    </div>
  )
}
