import * as React from 'react'
import { ChevronsRight, Globe2 } from 'lucide-react'
import type { BookmarkContextMenuAction, BookmarkOverflowMenuItem } from '@shared/bookmarks/contracts'
import type { BookmarkBarVisibilityPreference } from '@shared/settings/contracts'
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
  host?: unknown
  faviconSource?: FaviconWebContentsSource | null
  visibility: BookmarkBarVisibilityPreference
}

const BOOKMARK_OVERFLOW_BUTTON_WIDTH = 34

type BookmarkNode = {
  id: string
  parentId?: string
  url?: string
  title: string
  children?: BookmarkNode[]
}

type BookmarksNamespaceLike = {
  update: (id: string, changes: { title?: string; url?: string }) => Promise<BookmarkNode>
  remove: (id: string) => Promise<void>
}

type BookmarkEditState = {
  bookmark: BookmarkBarItem
  value: string
}

function getBookmarksNamespace(host: unknown): BookmarksNamespaceLike | null {
  if (!host || typeof host !== 'object') return null
  const bookmarks = (host as { bookmarks?: unknown }).bookmarks
  if (!bookmarks || typeof bookmarks !== 'object') return null
  const namespace = bookmarks as Partial<BookmarksNamespaceLike>
  if (
    typeof namespace.update !== 'function' ||
    typeof namespace.remove !== 'function'
  ) {
    return null
  }
  return namespace as BookmarksNamespaceLike
}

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

function canUseNativeOverflowMenu(): boolean {
  if (typeof window === 'undefined') return false
  return (
    typeof window.browserShell?.showBookmarkOverflowMenu === 'function' &&
    typeof window.browserShell?.hideBookmarkOverflowMenu === 'function'
  )
}

function buildOverflowMenuItems(items: readonly BookmarkBarItem[]): BookmarkOverflowMenuItem[] {
  return items.map((bookmark) => {
    return {
      id: bookmark.id,
      title: bookmarkTitle(bookmark),
      url: bookmark.url,
      faviconUrl: readBookmarkFaviconSrc(bookmark) ?? null,
    }
  })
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
  onShowContextMenu,
  editing,
  editValue,
  onEditValueChange,
  onCommitEdit,
  onCancelEdit,
  measureRef,
  faviconSource,
}: {
  bookmark: BookmarkBarItem
  onOpenUrl: (url: string) => void
  onShowContextMenu?: (event: React.MouseEvent<HTMLElement>, bookmark: BookmarkBarItem) => void
  editing?: boolean
  editValue?: string
  onEditValueChange?: (value: string) => void
  onCommitEdit?: () => void
  onCancelEdit?: () => void
  measureRef?: (element: HTMLElement | null) => void
  faviconSource?: FaviconWebContentsSource | null
}) {
  const title = bookmarkTitle(bookmark)
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (!editing) return
    const input = inputRef.current
    input?.focus()
    input?.select()
  }, [editing])

  if (editing) {
    return (
      <div
        ref={measureRef}
        className="browser-bookmarks-bar__item browser-bookmarks-bar__item--editing"
        title={bookmarkTooltip(bookmark)}
        onContextMenu={(event) => onShowContextMenu?.(event, bookmark)}
      >
        <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
        <input
          ref={inputRef}
          className="browser-bookmarks-bar__rename-input"
          aria-label="Bookmark name"
          value={editValue ?? title}
          onChange={(event) => onEditValueChange?.(event.target.value)}
          onBlur={onCommitEdit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onCommitEdit?.()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              onCancelEdit?.()
            }
          }}
          spellCheck={false}
          style={{
            width: `${Math.min(160, Math.max(54, (editValue ?? title).length * 7 + 22))}px`,
          }}
        />
      </div>
    )
  }

  return (
    <button
      ref={measureRef}
      type="button"
      className="browser-bookmarks-bar__item"
      title={bookmarkTooltip(bookmark)}
      onClick={() => onOpenUrl(bookmark.url)}
      onContextMenu={(event) => onShowContextMenu?.(event, bookmark)}
    >
      <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
      <span className="browser-bookmarks-bar__label">
        {title}
      </span>
    </button>
  )
}

function OverflowRenameItem({
  bookmark,
  value,
  onShowContextMenu,
  onValueChange,
  onCommit,
  onCancel,
  faviconSource,
}: {
  bookmark: BookmarkBarItem
  value: string
  onShowContextMenu: (event: React.MouseEvent<HTMLElement>, bookmark: BookmarkBarItem) => void
  onValueChange: (value: string) => void
  onCommit: () => void
  onCancel: () => void
  faviconSource?: FaviconWebContentsSource | null
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    const input = inputRef.current
    input?.focus()
    input?.select()
  }, [])

  return (
    <div
      className="browser-bookmarks-bar__overflow-item browser-bookmarks-bar__overflow-item--editing"
      role="none"
      title={bookmarkTooltip(bookmark)}
      onContextMenu={(event) => onShowContextMenu(event, bookmark)}
    >
      <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
      <input
        ref={inputRef}
        className="browser-bookmarks-bar__overflow-rename-input"
        aria-label="Bookmark name"
        value={value}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => onValueChange(event.target.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onCommit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
        spellCheck={false}
      />
    </div>
  )
}

function useVisibleBookmarkCount(items: readonly BookmarkBarItem[]) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const measureRefs = React.useRef<Array<HTMLElement | null>>([])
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
  host = null,
  faviconSource = null,
  visibility,
}: BookmarksBarProps) {
  const { containerRef, measureRefs, visibleCount } = useVisibleBookmarkCount(items)
  const overflowButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const overflowMenuRef = React.useRef<HTMLDivElement | null>(null)
  const nativeOverflowRequestRef = React.useRef(0)
  const [overflowOpen, setOverflowOpen] = React.useState(false)
  const [renaming, setRenaming] = React.useState<BookmarkEditState | null>(null)
  const [addressDialog, setAddressDialog] = React.useState<BookmarkEditState | null>(null)
  const visibleItems = items.slice(0, visibleCount)
  const overflowItems = items.slice(visibleCount)
  const effectiveOverflowOpen = overflowOpen && overflowItems.length > 0
  const nativeOverflowMenu = canUseNativeOverflowMenu()
  const inlineOverflowOpen = effectiveOverflowOpen && !nativeOverflowMenu
  const bookmarksNamespace = getBookmarksNamespace(host)

  React.useEffect(() => {
    if (!effectiveOverflowOpen) return

    const dismissOverflowMenu = () => {
      setOverflowOpen(false)
      if (!nativeOverflowMenu) return
      nativeOverflowRequestRef.current += 1
      void window.browserShell.hideBookmarkOverflowMenu().catch((error) => {
        console.error('[browser-shell] bookmark overflow menu hide failed', error)
      })
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (overflowButtonRef.current?.contains(target)) return
      if (!nativeOverflowMenu && overflowMenuRef.current?.contains(target)) return
      dismissOverflowMenu()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissOverflowMenu()
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('keydown', handleKeyDown, true)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [effectiveOverflowOpen, nativeOverflowMenu])

  const handleOpenOverflowBookmark = React.useCallback((url: string) => {
    setOverflowOpen(false)
    onOpenUrl(url)
  }, [onOpenUrl])

  const handleRenameValueChange = React.useCallback((value: string) => {
    setRenaming((current) => current ? { ...current, value } : current)
  }, [])

  const handleCancelRename = React.useCallback(() => {
    setRenaming(null)
  }, [])

  const handleCommitRename = React.useCallback(() => {
    const edit = renaming
    if (!edit) return
    setRenaming(null)
    const title = edit.value.trim()
    if (!title || title === bookmarkTitle(edit.bookmark)) return
    void bookmarksNamespace?.update(edit.bookmark.id, { title }).catch((error) => {
      console.error('[browser-shell] cv.bookmarks.update title failed', error)
    })
  }, [bookmarksNamespace, renaming])

  const handleAddressValueChange = React.useCallback((value: string) => {
    setAddressDialog((current) => current ? { ...current, value } : current)
  }, [])

  const handleCancelAddressDialog = React.useCallback(() => {
    setAddressDialog(null)
  }, [])

  const handleCommitAddressDialog = React.useCallback(() => {
    const edit = addressDialog
    if (!edit) return
    const url = edit.value.trim()
    if (!url) return
    setAddressDialog(null)
    if (url === edit.bookmark.url) return
    void bookmarksNamespace?.update(edit.bookmark.id, { url }).catch((error) => {
      console.error('[browser-shell] cv.bookmarks.update url failed', error)
    })
  }, [addressDialog, bookmarksNamespace])

  const applyContextMenuAction = React.useCallback((
    action: BookmarkContextMenuAction | null,
    bookmark: BookmarkBarItem,
  ) => {
    if (!action) return
    if (action === 'rename') {
      setAddressDialog(null)
      setRenaming({ bookmark, value: bookmarkTitle(bookmark) })
      return
    }
    if (action === 'edit-address') {
      setRenaming(null)
      setAddressDialog({ bookmark, value: bookmark.url })
      return
    }
    void bookmarksNamespace?.remove(bookmark.id).catch((error) => {
      console.error('[browser-shell] cv.bookmarks.remove failed', error)
    })
  }, [bookmarksNamespace])

  const handleShowContextMenu = React.useCallback(async (
    event: React.MouseEvent<HTMLElement>,
    bookmark: BookmarkBarItem,
  ) => {
    event.preventDefault()
    event.stopPropagation()
    if (!bookmarksNamespace) return
    try {
      const result = await window.browserShell.showBookmarkContextMenu({
        screenX: event.screenX,
        screenY: event.screenY,
      })
      applyContextMenuAction(result.action, bookmark)
    } catch (error) {
      console.error('[browser-shell] bookmark context menu failed', error)
    }
  }, [applyContextMenuAction, bookmarksNamespace])

  const handleShowBarContextMenu = React.useCallback(async (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    try {
      const result = await window.browserShell.showBookmarkBarContextMenu({
        screenX: event.screenX,
        screenY: event.screenY,
        visibility,
      })
      if (!result.visibility || result.visibility === visibility) return
      await window.browserShell.updateSettingsPreferences({
        bookmarkBarVisibility: result.visibility,
      })
    } catch (error) {
      console.error('[browser-shell] bookmark bar context menu failed', error)
    }
  }, [visibility])

  const handleToggleOverflowMenu = React.useCallback(() => {
    if (overflowItems.length === 0) return
    if (!nativeOverflowMenu) {
      setOverflowOpen((open) => !open)
      return
    }

    if (effectiveOverflowOpen) {
      nativeOverflowRequestRef.current += 1
      setOverflowOpen(false)
      void window.browserShell.hideBookmarkOverflowMenu().catch((error) => {
        console.error('[browser-shell] bookmark overflow menu hide failed', error)
      })
      return
    }

    const button = overflowButtonRef.current
    if (!button) return
    const requestId = nativeOverflowRequestRef.current + 1
    nativeOverflowRequestRef.current = requestId
    const rect = button.getBoundingClientRect()
    const resolvedItems = buildOverflowMenuItems(overflowItems)
    setOverflowOpen(true)

    void window.browserShell
      .showBookmarkOverflowMenu({
        anchorRect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        items: resolvedItems,
      })
      .then((result) => {
        if (nativeOverflowRequestRef.current !== requestId) return
        setOverflowOpen(false)
        const id = result.id?.trim()
        const action = result.action
        if (!id || !action) return
        const bookmark = overflowItems.find((candidate) => candidate.id === id)
        if (!bookmark) return
        if (action === 'open') {
          onOpenUrl(bookmark.url)
          return
        }
        applyContextMenuAction(action, bookmark)
      })
      .catch((error) => {
        if (nativeOverflowRequestRef.current === requestId) {
          setOverflowOpen(false)
        }
        console.error('[browser-shell] bookmark overflow menu failed', error)
      })
  }, [
    applyContextMenuAction,
    effectiveOverflowOpen,
    nativeOverflowMenu,
    onOpenUrl,
    overflowItems,
  ])

  return (
    <div
      className="browser-bookmarks-bar"
      aria-label="Bookmarks"
      onContextMenu={handleShowBarContextMenu}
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
              onShowContextMenu={handleShowContextMenu}
              editing={renaming?.bookmark.id === bookmark.id}
              editValue={renaming?.bookmark.id === bookmark.id ? renaming.value : undefined}
              onEditValueChange={handleRenameValueChange}
              onCommitEdit={handleCommitRename}
              onCancelEdit={handleCancelRename}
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
              {inlineOverflowOpen ? (
                <div
                  ref={overflowMenuRef}
                  className="browser-bookmarks-bar__overflow-menu"
                  role="menu"
                >
                  {overflowItems.map((bookmark) => (
                    renaming?.bookmark.id === bookmark.id ? (
                      <OverflowRenameItem
                        key={bookmark.id}
                        bookmark={bookmark}
                        value={renaming.value}
                        onShowContextMenu={handleShowContextMenu}
                        onValueChange={handleRenameValueChange}
                        onCommit={handleCommitRename}
                        onCancel={handleCancelRename}
                        faviconSource={faviconSource}
                      />
                    ) : (
                      <button
                        key={bookmark.id}
                        type="button"
                        className="browser-bookmarks-bar__overflow-item"
                        role="menuitem"
                        title={bookmarkTooltip(bookmark)}
                        onClick={() => handleOpenOverflowBookmark(bookmark.url)}
                        onContextMenu={(event) => handleShowContextMenu(event, bookmark)}
                      >
                        <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
                        <span className="browser-bookmarks-bar__overflow-label">
                          {bookmarkTitle(bookmark)}
                        </span>
                      </button>
                    )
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
      {addressDialog ? (
        <BookmarkAddressDialog
          bookmark={addressDialog.bookmark}
          value={addressDialog.value}
          faviconSource={faviconSource}
          onValueChange={handleAddressValueChange}
          onCancel={handleCancelAddressDialog}
          onSubmit={handleCommitAddressDialog}
        />
      ) : null}
    </div>
  )
}

function BookmarkAddressDialog({
  bookmark,
  value,
  faviconSource,
  onValueChange,
  onCancel,
  onSubmit,
}: {
  bookmark: BookmarkBarItem
  value: string
  faviconSource?: FaviconWebContentsSource | null
  onValueChange: (value: string) => void
  onCancel: () => void
  onSubmit: () => void
}) {
  const dialogRef = React.useRef<HTMLDialogElement | null>(null)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const canSubmit = value.trim().length > 0

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const input = inputRef.current
    input?.focus()
    input?.select()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="browser-bookmark-address-modal"
      aria-labelledby="browser-bookmark-address-modal-title"
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      <div className="browser-bookmark-address-modal-icon" aria-hidden="true">
        <BookmarkIcon bookmark={bookmark} faviconSource={faviconSource} />
      </div>
      <h2 id="browser-bookmark-address-modal-title">Edit Bookmark Address</h2>
      <input
        ref={inputRef}
        className="browser-bookmark-address-modal-input"
        aria-label="Bookmark address"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && canSubmit) {
            event.preventDefault()
            onSubmit()
          }
        }}
        spellCheck={false}
      />
      <div className="browser-bookmark-address-modal-actions">
        <button
          type="button"
          className="browser-bookmark-address-modal-secondary"
          onClick={onCancel}
        >
          <span>Cancel</span>
          <kbd>Esc</kbd>
        </button>
        <button
          type="button"
          className="browser-bookmark-address-modal-primary"
          disabled={!canSubmit}
          onClick={onSubmit}
        >
          <span>Okay</span>
          <span className="browser-bookmark-address-modal-return-glyph" aria-hidden="true">
            ⏎
          </span>
        </button>
      </div>
    </dialog>
  )
}
