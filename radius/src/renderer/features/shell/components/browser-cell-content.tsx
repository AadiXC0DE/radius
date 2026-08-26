import * as React from 'react'

import ContentViewport from '@renderer/features/contentview/components/content-viewport'
import type { ContentViewRetainedPreviewHiddenDetail } from '@renderer/features/contentview/components/content-viewport'
import { registerBrowserHarnessCursorTarget } from '@renderer/features/browser-harness/browser-harness-cursor-registry'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { useBrowserCell } from '@renderer/features/shell/contexts/browser-cell-context'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import { focusTerminalContentViewWhenReady } from '@renderer/features/tabs/lib/terminal-contentview-focus'
import {
  getCachedTabPreviewPaneSource,
} from '@renderer/features/tabs/lib/web-contents-preview'
import { getCachedTabThumbnail } from '@renderer/features/tabs/lib/tab-thumbnails'
import { BrowserFrameBenchmarkProfiler } from '@renderer/features/shell/components/browser-frame-benchmark-profiler'
import { isRadiusCoreSurfaceUrl } from '@shared/radius-core-surfaces'
import { requestContentViewHtmlFullscreenSync } from '@renderer/features/contentview/lib/html-fullscreen-events'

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

function rectForDebug(element: Element | null | undefined) {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function logBrowserCellDebug(_event: string, _data: Record<string, unknown> = {}) {}

function rendererPreviewDecisionForUrl(rawUrl: string | undefined): {
  use: boolean
  reason: string
} {
  if (!USE_RENDERER_INSTANT_TAB_PREVIEW) {
    return { use: false, reason: 'disabled-by-env' }
  }
  if (!rawUrl) return { use: true, reason: 'missing-url' }
  if (isRadiusCoreSurfaceUrl(rawUrl)) {
    return { use: false, reason: 'radius-core-surface' }
  }

  try {
    const url = new URL(rawUrl)
    if (url.protocol === 'radius:') {
      return { use: false, reason: `internal-protocol:${url.protocol}` }
    }
  } catch {
    return { use: true, reason: 'parse-error' }
  }

  return { use: true, reason: 'allowed' }
}

function getCachedPreviewForWebContents(webContentsId: number, rawUrl: string | undefined): string | null {
  const decision = rendererPreviewDecisionForUrl(rawUrl)
  if (!decision.use) {
    logBrowserCellDebug('renderer-preview:skip', {
      webContentsId,
      rawUrl: rawUrl ?? null,
      reason: decision.reason,
    })
    return null
  }
  const preview = (
    getCachedTabPreviewPaneSource(webContentsId) ??
    getCachedTabThumbnail(webContentsId) ??
    null
  )
  logBrowserCellDebug('renderer-preview:lookup', {
    webContentsId,
    rawUrl: rawUrl ?? null,
    reason: decision.reason,
    hasPreview: Boolean(preview),
  })
  return preview
}

/**
 * Renders the body of a split cell: the live `<contentview>` when a
 * webContents is bound, otherwise an empty pane-background surface.
 *
 * Sole owner of the bound `<contentview>` element handoff. `onBound`
 * publishes the element as soon as the native bind has selected its new
 * webContents identity; focus routing gates on that bound identity.
 * `onBoundReady` is only a diagnostic acknowledgement and may be cancelled
 * by an intervening layout commit, so registry correctness must not depend
 * on it. Cell-level state for "the bound element" was retired in the
 * derive-not-sync pass.
 */
export function BrowserCellContent() {
  const cell = useBrowserCell()
  const frame = useBrowserShellFrame()
  const { webContents, requestFocus, bindContentView, cellUrl, isFocused } = cell
  const requestFocusRef = useLatestRef(requestFocus)

  // Forward the WebContents focus event up to the cell focus dispatch
  // so a focus from inside the guest still promotes this cell to the
  // active slot. Replaces the focus half of the old cell-level
  // reconciliation effect.
  React.useEffect(() => {
    if (!webContents) return
    const handleFocus = () => {
      recordBenchmarkEvent('[CV][H3] browserCellContent.webContentsFocus', {
        webContentsId: webContents.id,
        webContentsUrl: webContents.url ?? null,
      })
      requestFocusRef.current()
    }
    webContents.addEventListener('focus', handleFocus)
    return () => {
      webContents.removeEventListener('focus', handleFocus)
    }
  }, [requestFocusRef, webContents])

  React.useLayoutEffect(() => {
    logBrowserCellDebug('cell-commit', {
      webContentsId: webContents?.id ?? null,
      webContentsUrl: webContents?.url ?? null,
      cellUrl: cellUrl ?? null,
      containerRect: rectForDebug(cell.contentContainerRef.current),
    })
    return () => {
      logBrowserCellDebug('cell-unmount', {
        webContentsId: webContents?.id ?? null,
        webContentsUrl: webContents?.url ?? null,
        cellUrl: cellUrl ?? null,
      })
    }
  }, [cell.contentContainerRef, cellUrl, webContents])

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
      {webContents ? (
        <BrowserFrameBenchmarkProfiler id="ContentViewportPane">
          <ContentViewportPane
            webContents={webContents}
            cellUrl={cellUrl}
            isFocused={isFocused}
            bind={bindContentView}
            onGuestFocus={requestFocus}
            autoCloseWindowOnEmpty={frame.closeWindowOnLastTab}
          />
        </BrowserFrameBenchmarkProfiler>
      ) : null}

      {/* No "Loading tab…" placeholder: tabs are at their real URL from
          birth (newtab included) and the container already paints the pane
          background, so an empty pane is the correct interim for the rare
          not-yet-adopted handle. */}
    </div>
  )
}

interface ContentViewportPaneProps {
  webContents: WebContentsHandle
  cellUrl: string | undefined
  isFocused: boolean
  bind: (element: ContentViewElement | null) => void
  onGuestFocus: () => void
  autoCloseWindowOnEmpty?: boolean
}

/**
 * Mounts a `<ContentViewport>` and forwards the bound element to the
 * active-contentview registry. Rebinds the current element when cell
 * ownership changes, and clears that cell's binding on unmount.
 */
function ContentViewportPane({
  webContents,
  cellUrl,
  isFocused,
  bind,
  onGuestFocus,
  autoCloseWindowOnEmpty = false,
}: ContentViewportPaneProps) {
  const boundContentViewRef = React.useRef<ContentViewElement | null>(null)
  const boundContentViewReadyRef = React.useRef(false)
  const cursorTargetCleanupRef = React.useRef<(() => void) | null>(null)
  const hidePreviewTimeoutRef = React.useRef<number | null>(null)
  const previewImageRef = React.useRef<HTMLImageElement | null>(null)
  const previewHiddenRef = React.useRef(false)
  const latestDebugStateRef = React.useRef({
    cellUrl: cellUrl ?? null,
    webContentsId: webContents.id,
    webContentsUrl: webContents.url,
  })
  const latestTerminalFocusStateRef = React.useRef({
    cellUrl: cellUrl ?? null,
    isFocused,
    webContentsId: webContents.id,
    webContentsUrl: webContents.url,
  })
  latestDebugStateRef.current = {
    cellUrl: cellUrl ?? null,
    webContentsId: webContents.id,
    webContentsUrl: webContents.url,
  }
  latestTerminalFocusStateRef.current = {
    cellUrl: cellUrl ?? null,
    isFocused,
    webContentsId: webContents.id,
    webContentsUrl: webContents.url,
  }
  const previewSrc = React.useMemo(
    () => getCachedPreviewForWebContents(webContents.id, webContents.url || cellUrl),
    [cellUrl, webContents.id, webContents.url],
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

  const focusBoundTerminalContentView = React.useCallback((element: ContentViewElement) => {
    const state = latestTerminalFocusStateRef.current
    if (!state.isFocused) return

    const expectedWebContentsId = state.webContentsId
    const targetUrl = state.cellUrl || state.webContentsUrl
    void focusTerminalContentViewWhenReady(element, targetUrl, {
      expectedWebContentsId,
      isCurrent: () => {
        const latest = latestTerminalFocusStateRef.current
        const latestTargetUrl = latest.cellUrl || latest.webContentsUrl
        return boundContentViewRef.current === element &&
          latest.isFocused &&
          latest.webContentsId === expectedWebContentsId &&
          latestTargetUrl === targetUrl
      },
    })
  }, [])

  const handleNativeRetainedPreviewHidden = React.useCallback((
    detail: ContentViewRetainedPreviewHiddenDetail,
  ) => {
    logBrowserCellDebug('native-retained-preview-hidden', {
      webContentsId: webContents.id,
      detail,
    })
    hidePreviewImage(detail.freshFrame ? 'native-fresh-frame' : 'native-preview-hidden')
  }, [hidePreviewImage, webContents.id])

  React.useLayoutEffect(() => {
    logBrowserCellDebug('pane-commit', {
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
      cellUrl: cellUrl ?? null,
      hasRendererPreview: Boolean(previewSrc),
    })
    recordBenchmarkEvent('contentViewportPane.commit', { webContentsId: webContents.id })
  }, [cellUrl, previewSrc, webContents.id, webContents.url])

  React.useEffect(() => {
    const element = boundContentViewRef.current
    if (element && boundContentViewReadyRef.current) bind(element)
    return () => bind(null)
  }, [bind])

  React.useEffect(() => {
    const element = boundContentViewRef.current
    if (!element) return
    focusBoundTerminalContentView(element)
  }, [cellUrl, focusBoundTerminalContentView, isFocused, webContents.id, webContents.url])

  React.useLayoutEffect(() => {
    previewHiddenRef.current = false
    const image = previewImageRef.current
    if (image) {
      image.style.opacity = ''
      image.style.visibility = ''
      image.style.pointerEvents = 'none'
    }
    logBrowserCellDebug(previewSrc ? 'renderer-preview:show' : 'renderer-preview:miss', {
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
      cellUrl: cellUrl ?? null,
    })
    recordBenchmarkEvent(previewSrc ? 'instantTabPreview.show' : 'instantTabPreview.miss', {
      webContentsId: webContents.id,
    })
  }, [cellUrl, previewSrc, webContents.id, webContents.url])

  React.useEffect(() => () => {
    clearPendingPreviewHide()
    const latestDebugState = latestDebugStateRef.current
    boundContentViewRef.current = null
    boundContentViewReadyRef.current = false
    cursorTargetCleanupRef.current?.()
    cursorTargetCleanupRef.current = null
    logBrowserCellDebug('pane-unmount', {
      webContentsId: latestDebugState.webContentsId,
      webContentsUrl: latestDebugState.webContentsUrl,
      cellUrl: latestDebugState.cellUrl,
    })
  }, [clearPendingPreviewHide])

  return (
    <>
      <ContentViewport
        webContents={webContents}
        onBound={(element) => {
          cursorTargetCleanupRef.current?.()
          boundContentViewRef.current = element
          boundContentViewReadyRef.current = true
          // bindWebContents has synchronously selected the new native guest by
          // this callback. Publish the element now so the active-focus runtime
          // can perform the native ownership handoff. onBoundReady is a
          // diagnostic promise acknowledgement and is intentionally not the
          // ownership boundary: React may cancel it during a group/layout
          // transaction even though the native bind remains valid.
          bind(element)
          cursorTargetCleanupRef.current = registerBrowserHarnessCursorTarget(webContents.id, element)
          logBrowserCellDebug('content-viewport:on-bound', {
            webContentsId: webContents.id,
            webContentsUrl: webContents.url,
            cellUrl: cellUrl ?? null,
            elementRect: rectForDebug(element),
            boundWebContentsId: element.getBoundWebContentsId?.() ?? null,
          })
          scheduleFallbackPreviewHide()
        }}
        onBoundReady={(element) => {
          if (boundContentViewRef.current !== element) return
          boundContentViewReadyRef.current = true
          bind(element)
          focusBoundTerminalContentView(element)
        }}
        onNativeRetainedPreviewHidden={handleNativeRetainedPreviewHidden}
        onHtmlFullscreenChange={(fullscreen) => {
          logBrowserCellDebug('[H18][H19] content-viewport html fullscreen callback', {
            webContentsId: webContents.id,
            fullscreen,
            webContentsUrl: webContents.url,
            cellUrl: cellUrl ?? null,
          })
          void requestContentViewHtmlFullscreenSync({
            webContentsId: webContents.id,
            fullscreen,
            source: 'contentview-element',
            url: webContents.url || cellUrl,
          }).catch((error) => {
            console.warn('[browser-shell] contentview HTML fullscreen sync failed', error)
          })
        }}
        onGuestFocus={onGuestFocus}
        onBindError={(error) => {
          console.error('[browser-shell] content viewport bind failed', error)
        }}
        bindDelayMs={0}
        allowchromehistory="true"
        allowchromesettings="true"
        allowchromewebui="true"
        auto-close-window-on-empty={autoCloseWindowOnEmpty ? '' : undefined}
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
