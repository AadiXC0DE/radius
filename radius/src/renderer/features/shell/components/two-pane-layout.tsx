import * as React from 'react'

import { useColResizeCursor } from '@renderer/shared/hooks/use-col-resize-cursor'
import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'

import {
  TWO_PANE_CLOSE_DURATION_MS,
  TWO_PANE_OPEN_DURATION_MS,
  getAnimatedStyle,
  type PanelAnimationState,
} from '@renderer/features/shell/lib/two-pane-animation-style'

const CHAT_WIDTH_STORAGE_KEY = 'browser-shell-two-pane-chat-width-v1'
const MIN_CHAT_WIDTH = 340
const MAX_CHAT_WIDTH = 800
const INTER_PANE_GAP = 6
const DEFAULT_CHAT_WIDTH = 420

function readPersistedChatWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_CHAT_WIDTH
  try {
    const storedWidth = window.localStorage.getItem(CHAT_WIDTH_STORAGE_KEY)
    const parsedWidth = storedWidth ? Number.parseFloat(storedWidth) : Number.NaN
    return Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : DEFAULT_CHAT_WIDTH
  } catch {
    return DEFAULT_CHAT_WIDTH
  }
}

function persistChatWidth(width: number): void {
  try {
    window.localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // Ignore persistence failures in private or locked-down sessions.
  }
}

interface TwoPaneLayoutProps {
  leftContent?: React.ReactNode
  rightContent?: React.ReactNode
  open: boolean
  openStateKey?: React.Key | null
  mode: 'closed' | 'docked' | 'fullscreen'
  onOpenChange: (open: boolean) => void
}

export function TwoPaneLayout({
  leftContent,
  rightContent,
  open,
  openStateKey = null,
  mode,
  onOpenChange,
}: TwoPaneLayoutProps) {
  const [animState, setAnimState] = React.useState<PanelAnimationState>(open ? 'open' : 'closed')
  const animStateRef = React.useRef<PanelAnimationState>(open ? 'open' : 'closed')
  const previousOpenStateKeyRef = React.useRef<React.Key | null>(openStateKey)
  const [isResizeHandleHovered, setIsResizeHandleHovered] = React.useState(false)
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const browserPaneRef = React.useRef<HTMLDivElement | null>(null)
  const panelOverlayRef = React.useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)
  // Persist the user's *preferred* (un-clamped) width so a temporary
  // window shrink that would clamp it doesn't lose the preference when
  // the window grows again. The clamped value is derived at render.
  const [rawChatWidthPx, setRawChatWidthPx] = React.useState(readPersistedChatWidth)
  const onOpenChangeRef = useLatestRef(onOpenChange)

  const setAnimStateSynced = React.useCallback((state: PanelAnimationState) => {
    animStateRef.current = state
    setAnimState(state)
  }, [])

  const activeMaxWidthPx = React.useMemo(() => {
    if (containerWidth <= 0) return MAX_CHAT_WIDTH
    return Math.max(MIN_CHAT_WIDTH, Math.min(MAX_CHAT_WIDTH, containerWidth - 280))
  }, [containerWidth])

  const clampWidth = React.useCallback(
    (width: number) => Math.min(Math.max(width, MIN_CHAT_WIDTH), activeMaxWidthPx),
    [activeMaxWidthPx],
  )

  // Derived: always the rendered/effective width. The raw value is the
  // source of truth for persistence and pointer-drag arithmetic.
  const chatWidthPx = clampWidth(rawChatWidthPx)

  const persistChatWidthPx = React.useCallback((nextRaw: number) => {
    setRawChatWidthPx(nextRaw)
    persistChatWidth(nextRaw)
  }, [])

  const isFullscreen = mode === 'fullscreen'
  const showBackground = animState !== 'closed'
  const showVisualInset = !isFullscreen && (animState === 'open' || animState === 'opening')
  const shellReservedRightWidthPx = showVisualInset ? chatWidthPx + INTER_PANE_GAP : 0

  // `<contentview>` is backed by a compositor-native view, so changing an
  // ancestor's CSS visibility does not itself guarantee that Chromium gets a
  // visibility update. Flush the browser pane's current DOM visibility once
  // after the fullscreen mutation commits. Newly mounted split cells perform
  // the same sync as part of their bind path.
  React.useLayoutEffect(() => {
    const browserPane = browserPaneRef.current
    if (!browserPane) return
    for (const element of browserPane.querySelectorAll<ContentViewElement>('contentview')) {
      element.syncViewportRect?.()
    }
  }, [isFullscreen])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const updateSize = () => setContainerWidth(container.clientWidth)
    updateSize()
    const resizeObserver = new ResizeObserver(updateSize)
    resizeObserver.observe(container)
    return () => resizeObserver.disconnect()
  }, [])

  React.useEffect(() => {
    const state = animStateRef.current
    const openStateKeyChanged = openStateKey !== previousOpenStateKeyRef.current
    previousOpenStateKeyRef.current = openStateKey

    if (openStateKeyChanged) {
      const restoredState = open ? 'open' : 'closed'
      if (state !== restoredState) {
        setAnimStateSynced(restoredState)
      }
      return
    }

    if (open) {
      if (state === 'open' || state === 'opening') return
      setAnimStateSynced('opening')
      return
    }

    if (state === 'closed' || state === 'closing') return
    setAnimStateSynced('closing')
  }, [open, openStateKey, setAnimStateSynced])

  const finishTransition = React.useCallback((next: 'open' | 'closed') => {
    setAnimStateSynced(next)
    onOpenChangeRef.current(next === 'open')
  }, [onOpenChangeRef, setAnimStateSynced])

  React.useEffect(() => {
    if (animState !== 'opening' && animState !== 'closing') return undefined

    const timeout = window.setTimeout(
      () => {
        if (animStateRef.current === 'opening') finishTransition('open')
        else if (animStateRef.current === 'closing') finishTransition('closed')
      },
      (animState === 'opening' ? TWO_PANE_OPEN_DURATION_MS : TWO_PANE_CLOSE_DURATION_MS) + 50,
    )

    return () => window.clearTimeout(timeout)
  }, [animState, finishTransition])

  // Drag handle for the chat-pane resize affordance.
  // Inverted: dragging left grows the chat pane (positive width delta).
  const getCurrentWidth = React.useCallback(() => chatWidthPx, [chatWidthPx])
  const handleDragChange = React.useCallback((nextWidth: number) => {
    persistChatWidthPx(nextWidth)
    if (animStateRef.current !== 'open') {
      setAnimStateSynced('open')
      onOpenChangeRef.current(true)
    }
  }, [onOpenChangeRef, persistChatWidthPx, setAnimStateSynced])
  const { isDragging, onPointerDown: onResizePointerDown } = useDragHandle({
    axis: 'x',
    direction: 'inverted',
    getCurrentValue: getCurrentWidth,
    onChange: handleDragChange,
    clamp: clampWidth,
    disabled: isFullscreen,
  })

  useColResizeCursor(isDragging || isResizeHandleHovered)

  return (
    <div
      ref={containerRef}
      className="relative h-full overflow-hidden two-pane-container"
      data-two-pane-overlay-root=""
      data-chat-open={showBackground}
      data-anim-state={animState}
    >
      <div className="two-pane-background" />
      <div
        ref={browserPaneRef}
        data-two-pane-browser-pane=""
        className="relative z-10 h-full overflow-visible"
        style={{
          width: `calc(100% - ${shellReservedRightWidthPx}px)`,
          visibility: isFullscreen ? 'hidden' : 'visible',
          ...getAnimatedStyle(animState, 'width'),
        }}
      >
        <div
          className={`h-full w-full two-pane-left ${showVisualInset ? 'two-pane-left-inset' : ''}`}
          style={getAnimatedStyle(animState, 'margin, border-radius, box-shadow, height')}
        >
          {leftContent}
        </div>
      </div>

      <div
        ref={panelOverlayRef}
        data-two-pane-chat-pane=""
        onTransitionEnd={(event) => {
          if (event.target !== panelOverlayRef.current || event.propertyName !== 'transform') return
          if (animStateRef.current === 'opening') finishTransition('open')
          else if (animStateRef.current === 'closing') finishTransition('closed')
        }}
        className="absolute right-0 top-0 z-30 h-full overflow-hidden two-pane-right"
        style={{
          width: isFullscreen ? '100%' : `${chatWidthPx}px`,
          transform: animState === 'closed' || animState === 'closing' ? 'translateX(100%)' : 'translateX(0)',
          ...getAnimatedStyle(animState, 'transform'),
          pointerEvents: animState === 'closed' ? 'none' : 'auto',
        }}
      >
        <div className="h-full w-full overflow-hidden">{rightContent}</div>
      </div>

      {!isFullscreen ? (
        <div
          data-two-pane-resize-handle=""
          onPointerDown={(event) => {
            if (animStateRef.current === 'closed' || animStateRef.current === 'closing') return
            onResizePointerDown(event)
          }}
          onPointerEnter={() => setIsResizeHandleHovered(true)}
          onPointerLeave={() => setIsResizeHandleHovered(false)}
          className="group absolute top-0 z-50 cursor-col-resize"
          style={{
            height: '100%',
            width: '14px',
            left: `calc(100% - ${chatWidthPx}px - 10px)`,
            transform: animState === 'closed' || animState === 'closing' ? `translateX(${chatWidthPx}px)` : 'translateX(0)',
            ...getAnimatedStyle(animState, 'transform'),
            pointerEvents: animState === 'open' ? 'auto' : 'none',
          }}
        >
          <div className="pointer-events-none absolute two-pane-resize-affordance" />
        </div>
      ) : null}
    </div>
  )
}
