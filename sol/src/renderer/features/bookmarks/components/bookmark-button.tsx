import React, { useCallback, useEffect, useRef } from 'react'
import { Bookmark } from 'lucide-react'

import Tooltip from '@renderer/components/native-tooltip'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import type { UseBookmarkStateResult } from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import {
  BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT,
  provideBookmarkPopoverAnchor,
} from '@renderer/features/bookmarks/lib/bookmark-popover-anchor'

type BookmarkButtonProps = UseBookmarkStateResult & {
  anchorActive?: boolean
  onPopoverActiveChange?: (active: boolean) => void
}

// Sits in the address-bar's right-side icon cluster, alongside the
// split-with-tab and site-settings buttons. Mirrors their styling so
// the icons read as one row.
//
// On click we compute the icon's bounding rect in the host renderer's
// local coords (the same coord space the permission popover anchor
// uses) and hand it to `useBookmarkState.openPopover`, which manages
// the create-or-resolve flow and the IPC round-trip to the native
// NSPopover.
export default function BookmarkButton({
  bookmarkable,
  isBookmarked,
  openPopover,
  anchorActive = true,
  onPopoverActiveChange,
}: BookmarkButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  const tooltipTitle = !bookmarkable
    ? 'Cannot bookmark this page'
    : isBookmarked
    ? 'Edit bookmark'
    : 'Bookmark this page'

  const readAnchor = useCallback(() => {
    const node = buttonRef.current
    if (!node) return null
    const rect = node.getBoundingClientRect()
    return {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    }
  }, [])

  const handleClick = useCallback(() => {
    if (!bookmarkable) return
    const anchor = readAnchor()
    if (!anchor) return
    onPopoverActiveChange?.(true)
    void openPopover(anchor).finally(() => {
      onPopoverActiveChange?.(false)
    })
  }, [bookmarkable, onPopoverActiveChange, openPopover, readAnchor])

  useEffect(() => {
    if (!anchorActive) return undefined
    const handleAnchorRequest = (event: Event) => {
      const anchor = readAnchor()
      if (anchor) {
        provideBookmarkPopoverAnchor(event, anchor, (active) => {
          onPopoverActiveChange?.(active)
        })
      }
    }
    window.addEventListener(BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT, handleAnchorRequest)
    return () => {
      window.removeEventListener(BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT, handleAnchorRequest)
    }
  }, [anchorActive, onPopoverActiveChange, readAnchor])

  // Cmd+D from anywhere in the window (including when a contentview
  // has focus) opens the bookmark popover anchored to this button.
  // No-op if the address bar isn't mounted (the click handler already
  // bails on missing ref / non-bookmarkable URLs).
  useBrowserShortcut('bookmark.toggle', handleClick)

  // Disabled-but-still-rendered button when the URL isn't bookmarkable;
  // this matches the back/forward buttons' disabled treatment elsewhere
  // in the chrome and avoids a layout shift when the user navigates
  // from a chrome:// page back to a real one.
  const baseClass =
    'flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-transparent transition-colors'
  const enabledClass =
    'text-[var(--theme-fg-muted)] hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--theme-fg-primary)]'
  const disabledClass = 'text-[var(--browser-chrome-icon-disabled)] cursor-default'
  const activeClass = isBookmarked ? 'text-[var(--theme-fg-primary)]' : ''

  return (
    <Tooltip
      title={tooltipTitle}
      shortcutId={bookmarkable ? 'bookmark.toggle' : undefined}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={tooltipTitle}
        aria-pressed={isBookmarked}
        disabled={!bookmarkable}
        className={`${baseClass} ${
          bookmarkable ? `${enabledClass} ${activeClass}` : disabledClass
        }`}
        onMouseDown={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          handleClick()
        }}
      >
        <Bookmark
          className="size-[16px]"
          // lucide's Bookmark renders an outlined icon by default; we
          // tint it via currentColor and switch to a filled appearance
          // by setting fill to currentColor when the page is bookmarked.
          fill={isBookmarked ? 'currentColor' : 'none'}
          strokeWidth={isBookmarked ? 1.5 : 1.75}
        />
      </button>
    </Tooltip>
  )
}
