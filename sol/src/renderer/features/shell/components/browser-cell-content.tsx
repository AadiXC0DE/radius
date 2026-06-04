import * as React from 'react'

import ContentViewport from '@renderer/features/contentview/components/content-viewport'
import type { ContentViewRetainedPreviewHiddenDetail } from '@renderer/features/contentview/components/content-viewport'
import { registerBrowserHarnessCursorTarget } from '@renderer/features/browser-harness/browser-harness-cursor-registry'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { useBrowserCell } from '@renderer/features/shell/contexts/browser-cell-context'
import { ChatSplitSurface } from '@renderer/features/shell/components/chat-split-surface'
import { StartChatSplitSurface } from '@renderer/features/shell/components/start-chat-split-surface'
import { TerminalPopoutSurface } from '@renderer/features/terminal/terminal-popout-surface'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  getCachedTabPreviewSource,
} from '@renderer/features/tabs/lib/web-contents-preview'
import { getCachedTabThumbnail } from '@renderer/features/tabs/lib/tab-thumbnails'
import { BrowserFrameBenchmarkProfiler } from '@renderer/features/shell/components/browser-frame-benchmark-profiler'
import { isNewtabUrl, parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'

const DEFAULT_USER_AGENT = ''
const USE_RENDERER_INSTANT_TAB_PREVIEW =
  import.meta.env.VITE_DISABLE_RENDERER_INSTANT_TAB_PREVIEW !== '1'
const RENDERER_PREVIEW_FALLBACK_HIDE_MS = 220

const splitCellContentStyle: React.CSSProperties = {
  borderTopLeftRadius: '0',
  borderTopRightRadius: '0',
  borderBottomRightRadius: 'inherit',
  borderBottomLeftRadius: 'inherit',
}

function getCachedPreviewForWebContents(webContentsId: number): string | null {
  if (!USE_RENDERER_INSTANT_TAB_PREVIEW) return null
  const cachedPreviewSource = getCachedTabPreviewSource(webContentsId)
  return (
    cachedPreviewSource?.previewDataUri ??
    cachedPreviewSource?.thumbnailDataUri ??
    getCachedTabThumbnail(webContentsId) ??
    null
  )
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
  const isNewtab = isNewtabUrl(cell.cellUrl)
  const terminalPopout = parseTerminalPopoutPageUrl(cell.cellUrl)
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
        position: 'relative',
        overflow: 'hidden',
        background: 'var(--pane-bg-solid)',
      }}
    >
      {webContents && !chatId && !isNewtab && !terminalPopout ? (
        <BrowserFrameBenchmarkProfiler id="ContentViewportPane">
          <ContentViewportPane
            webContents={webContents}
            bind={bindContentView}
            onGuestFocus={requestFocus}
          />
        </BrowserFrameBenchmarkProfiler>
      ) : null}

      {terminalPopout ? (
        <div className="browser-chat-split-surface-layer">
          <TerminalPopoutSurface
            key={`${terminalPopout.scopeId}:${terminalPopout.conversationId}:${terminalPopout.projectPath ?? 'home'}:${terminalPopout.terminalInstanceId}`}
            browserTabId={leaf.tabId}
            payload={terminalPopout}
          />
        </div>
      ) : isNewtab ? (
        <div className="browser-chat-split-surface-layer">
          <StartChatSplitSurface browserTabId={leaf.tabId} />
        </div>
      ) : chatId ? (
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
  const hidePreviewTimeoutRef = React.useRef<number | null>(null)
  const previewImageRef = React.useRef<HTMLImageElement | null>(null)
  const previewHiddenRef = React.useRef(false)
  const previewSrc = React.useMemo(
    () => getCachedPreviewForWebContents(webContents.id),
    [webContents.id],
  )

  const clearPendingPreviewHide = React.useCallback(() => {
    if (hidePreviewTimeoutRef.current !== null) {
      window.clearTimeout(hidePreviewTimeoutRef.current)
      hidePreviewTimeoutRef.current = null
    }
  }, [])

  const hidePreviewImage = React.useCallback((reason: string) => {
    clearPendingPreviewHide()
    if (!previewSrc || previewHiddenRef.current) return
    previewHiddenRef.current = true
    const image = previewImageRef.current
    if (image) {
      image.style.opacity = '0'
      image.style.visibility = 'hidden'
      image.style.pointerEvents = 'none'
    }
    recordBenchmarkEvent('instantTabPreview.hide', { webContentsId: webContents.id, reason })
  }, [clearPendingPreviewHide, previewSrc, webContents.id])

  const scheduleFallbackPreviewHide = React.useCallback(() => {
    clearPendingPreviewHide()
    if (!previewSrc) return
    hidePreviewTimeoutRef.current = window.setTimeout(() => {
      hidePreviewTimeoutRef.current = null
      hidePreviewImage('fallback-after-bind')
    }, RENDERER_PREVIEW_FALLBACK_HIDE_MS)
  }, [clearPendingPreviewHide, hidePreviewImage, previewSrc])

  const handleNativeRetainedPreviewHidden = React.useCallback((
    detail: ContentViewRetainedPreviewHiddenDetail,
  ) => {
    hidePreviewImage(detail.freshFrame ? 'native-fresh-frame' : 'native-preview-hidden')
  }, [hidePreviewImage])

  React.useLayoutEffect(() => {
    recordBenchmarkEvent('contentViewportPane.commit', { webContentsId: webContents.id })
  }, [webContents.id])

  React.useLayoutEffect(() => {
    previewHiddenRef.current = false
    const image = previewImageRef.current
    if (image) {
      image.style.opacity = ''
      image.style.visibility = ''
      image.style.pointerEvents = 'none'
    }
    recordBenchmarkEvent(previewSrc ? 'instantTabPreview.show' : 'instantTabPreview.miss', {
      webContentsId: webContents.id,
    })
  }, [previewSrc, webContents.id])

  React.useEffect(() => () => {
    clearPendingPreviewHide()
    cursorTargetCleanupRef.current?.()
    cursorTargetCleanupRef.current = null
    bindRef.current(null)
  }, [bindRef, clearPendingPreviewHide])

  return (
    <>
      <ContentViewport
        webContents={webContents}
        onBound={(element) => {
          cursorTargetCleanupRef.current?.()
          bind(element)
          cursorTargetCleanupRef.current = registerBrowserHarnessCursorTarget(webContents.id, element)
          scheduleFallbackPreviewHide()
        }}
        onNativeRetainedPreviewHidden={handleNativeRetainedPreviewHidden}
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
      {previewSrc ? (
        <img
          ref={previewImageRef}
          aria-hidden="true"
          alt=""
          src={previewSrc}
          draggable={false}
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          style={{
            ...splitCellContentStyle,
            background: 'var(--pane-bg-solid)',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />
      ) : null}
    </>
  )
}
