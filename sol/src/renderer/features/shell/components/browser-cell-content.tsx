import * as React from 'react'

import ContentViewport from '@renderer/features/contentview/components/content-viewport'
import { registerBrowserHarnessCursorTarget } from '@renderer/features/browser-harness/browser-harness-cursor-registry'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { useBrowserCell } from '@renderer/features/shell/contexts/browser-cell-context'
import { ChatSplitSurface } from '@renderer/features/shell/components/chat-split-surface'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'

const DEFAULT_USER_AGENT = ''

const splitCellContentStyle: React.CSSProperties = {
  borderTopLeftRadius: '0',
  borderTopRightRadius: '0',
  borderBottomRightRadius: 'inherit',
  borderBottomLeftRadius: 'inherit',
}

/**
 * Renders the body of a split cell: chat surface when the cell URL is
 * a chat-page URL, the live `<contentview>` when a webContents is
 * bound, otherwise a small loading placeholder.
 *
 * Sole owner of the bound `<contentview>` element handoff: the
 * `onBound` callback forwards into the active-contentview registry
 * via `cell.bindContentView`. Cell-level state for "the bound
 * element" was retired in the derive-not-sync pass.
 */
export function BrowserCellContent() {
  const cell = useBrowserCell()
  const { tab, webContents, chatId, leaf, requestFocus, bindContentView } = cell
  const requestFocusRef = useLatestRef(requestFocus)

  // Forward the WebContents focus event up to the cell focus dispatch
  // so a focus from inside the guest still promotes this cell to the
  // active slot. Replaces the focus half of the old cell-level
  // reconciliation effect.
  React.useEffect(() => {
    if (!webContents) return
    const handleFocus = () => {
      requestFocusRef.current()
    }
    webContents.addEventListener('focus', handleFocus)
    return () => {
      webContents.removeEventListener('focus', handleFocus)
    }
  }, [requestFocusRef, webContents])

  return (
    <div
      ref={cell.contentContainerRef}
      className="browser-split-content"
      style={{
        ...splitCellContentStyle,
        background: 'var(--pane-bg-solid)',
      }}
    >
      {webContents && !chatId ? (
        <ContentViewportPane
          webContents={webContents}
          bind={bindContentView}
          onGuestFocus={requestFocus}
        />
      ) : null}

      {chatId ? (
        <div className="browser-chat-split-surface-layer">
          <ChatSplitSurface
            browserTabId={leaf.tabId}
            chatId={chatId}
            label={getBrowserTabChromeTitle(tab, 'New Chat')}
          />
        </div>
      ) : !webContents ? (
        <div className="flex h-full items-center justify-center text-sm text-(--browser-chrome-icon-disabled)">
          Loading tab&hellip;
        </div>
      ) : (
        null
      )}
    </div>
  )
}

interface ContentViewportPaneProps {
  webContents: WebContentsHandle
  bind: (element: ContentViewElement | null) => void
  onGuestFocus: () => void
}

/**
 * Mounts a `<ContentViewport>` and forwards the bound element to the
 * active-contentview registry. Calls `bind(null)` on unmount so the
 * registry never holds a stale reference when the cell switches to a
 * chat surface or the bound webContents disappears.
 */
function ContentViewportPane({
  webContents,
  bind,
  onGuestFocus,
}: ContentViewportPaneProps) {
  const bindRef = useLatestRef(bind)
  const cursorTargetCleanupRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => () => {
    cursorTargetCleanupRef.current?.()
    cursorTargetCleanupRef.current = null
    bindRef.current(null)
  }, [bindRef])

  return (
    <ContentViewport
      key={webContents.id}
      webContents={webContents}
      onBound={(element) => {
        cursorTargetCleanupRef.current?.()
        bind(element)
        cursorTargetCleanupRef.current = registerBrowserHarnessCursorTarget(webContents.id, element)
      }}
      onGuestFocus={onGuestFocus}
      onBindError={(error) => {
        console.error('[browser-shell] content viewport bind failed', error)
      }}
      allowchromehistory="true"
      allowchromesettings="true"
      allowchromewebui="true"
      useragent={DEFAULT_USER_AGENT || undefined}
      style={{
        ...splitCellContentStyle,
      }}
      inputMode="browse"
    />
  )
}
