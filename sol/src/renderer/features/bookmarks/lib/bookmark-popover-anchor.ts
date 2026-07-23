export const BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT =
  'browser-shell:bookmark-popover-anchor-request'

export type BookmarkPopoverAnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

type BookmarkPopoverAnchorRequestDetail = {
  provideAnchor: (handle: BookmarkPopoverAnchorHandle) => void
}

type BookmarkPopoverAnchorHandle = {
  anchor: BookmarkPopoverAnchorRect
  setPopoverActive: (active: boolean) => void
}

export function provideBookmarkPopoverAnchor(
  event: Event,
  anchor: BookmarkPopoverAnchorRect,
  setPopoverActive: (active: boolean) => void,
): void {
  const detail = (event as CustomEvent<BookmarkPopoverAnchorRequestDetail>).detail
  detail?.provideAnchor({ anchor, setPopoverActive })
}

function readBookmarkPopoverAnchorHandle(): BookmarkPopoverAnchorHandle | null {
  let handle: BookmarkPopoverAnchorHandle | null = null
  window.dispatchEvent(new CustomEvent<BookmarkPopoverAnchorRequestDetail>(
    BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT,
    {
      detail: {
        provideAnchor: (candidate) => {
          handle ??= candidate
        },
      },
    },
  ))
  return handle
}

export async function runWithBookmarkPopoverAnchor(
  fallbackAnchor: BookmarkPopoverAnchorRect,
  showPopover: (anchor: BookmarkPopoverAnchorRect) => Promise<void>,
): Promise<void> {
  const handle = readBookmarkPopoverAnchorHandle()
  if (!handle) {
    await showPopover(fallbackAnchor)
    return
  }

  handle.setPopoverActive(true)
  try {
    await showPopover(handle.anchor)
  } finally {
    handle.setPopoverActive(false)
  }
}
