// Native macOS tooltip wrapper.
//
// Wraps any interactive element in the browser chrome and surfaces
// the title / shortcut as a real AppKit tooltip rendered by the
// native module in `native/macos-tooltip/`. The bubble floats above
// the embedded Chromium contentview (an HTML tooltip can't) and
// matches the "Pin tab" sub-tooltip that already appears in the
// tab hover card — black pill, white 11pt Medium, 5pt radius,
// dimmed shortcut on the same line.
//
// API mirrors the legacy React Tooltip (`./tooltip.tsx`) so call
// sites only change the import path and, where useful, swap their
// `description` prop for the new `shortcut` prop.
//
// If the native bridge is unavailable (internal pages, non-darwin,
// or the .node module failed to load), we render a matching HTML
// fallback so we never ship without a tooltip.

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import { useShortcutDisplay } from '@renderer/lib/shortcuts/use-shortcut-display'

export interface NativeTooltipProps {
  title: string
  /** Use an explicit interactive element for positioning instead of the tooltip wrapper. */
  anchorRef?: React.RefObject<HTMLElement | null>
  /**
   * Keyboard shortcut (e.g. `"⌘T"`, `"⇧⌘A"`). Rendered as keycap
   * boxes on the same line to the right of the title. Use this for
   * one-off labels that aren't in the shortcut registry (e.g. `Esc`
   * for the Stop button — `nav.stop` is `register: 'never-global'`
   * so we surface the label by hand).
   *
   * For any shortcut that has a registry entry, prefer `shortcutId`
   * — it stays in sync if the accelerator changes.
   */
  shortcut?: string
  /**
   * Resolve the shortcut display from `BROWSER_SHORTCUTS` by id.
   * Wins over `shortcut` when both are provided.
   */
  shortcutId?: BrowserShortcutId
  placement?: 'below' | 'above'
  /** Milliseconds before the bubble appears. Defaults to 500ms. */
  delayMs?: number
  /** Skip showing (useful while a feature is loading or disabled). */
  disabled?: boolean
  /** Make the wrapper occupy 100% width, like the legacy tooltip. */
  fullWidth?: boolean
  /** Let unusually long titles wrap within the viewport instead of spilling outside the bubble. */
  wrapLongTitle?: boolean
  /** Keep structural wrappers out of composite widget semantics such as menus. */
  wrapperRole?: 'none' | 'presentation'
  children: React.ReactElement
}

function nativeTooltipAvailable(): boolean {
  if (typeof window === 'undefined') return false
  if (document.documentElement.dataset.page) return false
  const api = window.browserShell?.tooltip
  return Boolean(api && typeof api.show === 'function')
}

function anchorRectFor(node: HTMLElement): DOMRect {
  const rect = node.getBoundingClientRect()
  if (rect.width > 0 || rect.height > 0) return rect
  const child = node.firstElementChild
  if (child instanceof HTMLElement) return child.getBoundingClientRect()
  return rect
}

type FallbackTooltipState = {
  left: number
  maxWidth?: number
  top: number
  transform: string
}

export default function NativeTooltip({
  title,
  anchorRef,
  shortcut,
  shortcutId,
  placement,
  delayMs,
  disabled,
  fullWidth,
  wrapLongTitle,
  wrapperRole,
  children,
}: NativeTooltipProps) {
  const reactId = useId()
  const promptId = `tooltip:${reactId}`
  const wrapperRef = useRef<HTMLDivElement>(null)
  const hoveringRef = useRef(false)
  const fallbackTimerRef = useRef<number | null>(null)
  const [fallbackTooltip, setFallbackTooltip] = useState<FallbackTooltipState | null>(null)
  const nativeReady = nativeTooltipAvailable()

  // `shortcutId` resolves to the registry's accelerator and beats
  // the explicit `shortcut` literal when both are present. Memoised
  // so we don't recompute on every render and don't trigger the
  // sendShow `useCallback` re-creation chain unnecessarily.
  const shortcutDisplay = useShortcutDisplay(shortcutId)
  const resolvedShortcut = shortcutId ? shortcutDisplay : shortcut ?? null

  const sendShow = useCallback(() => {
    if (disabled || !nativeReady) return
    const node = anchorRef?.current ?? wrapperRef.current
    if (!node) return
    const rect = anchorRectFor(node)
    void window.browserShell.tooltip
      .show({
        promptId,
        anchorRect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        title,
        shortcut: resolvedShortcut,
        placement,
        delayMs,
      })
      .catch(() => {
        // Best-effort: tooltips are advisory, never let a failure
        // bubble up into the render loop.
      })
  }, [anchorRef, disabled, nativeReady, promptId, title, resolvedShortcut, placement, delayMs])

  const sendHide = useCallback(() => {
    if (!nativeReady) return
    void window.browserShell.tooltip
      .hide({ promptId })
      .catch(() => {})
  }, [nativeReady, promptId])

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current === null) return
    window.clearTimeout(fallbackTimerRef.current)
    fallbackTimerRef.current = null
  }, [])

  const showFallback = useCallback(() => {
    if (disabled || nativeReady) return
    const node = anchorRef?.current ?? wrapperRef.current
    if (!node) return
    const rect = anchorRectFor(node)
    const resolvedPlacement = placement ?? 'below'
    const gap = 7
    const centerX = rect.left + rect.width / 2
    const viewportPadding = 8
    const centeredMaxWidth = Math.max(
      120,
      Math.floor(2 * Math.min(
        centerX - viewportPadding,
        window.innerWidth - centerX - viewportPadding,
      )),
    )
    setFallbackTooltip({
      left: centerX,
      maxWidth: wrapLongTitle ? centeredMaxWidth : undefined,
      top: resolvedPlacement === 'above' ? rect.top - gap : rect.bottom + gap,
      transform: resolvedPlacement === 'above' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
    })
  }, [anchorRef, disabled, nativeReady, placement, wrapLongTitle])

  const scheduleFallbackShow = useCallback(() => {
    clearFallbackTimer()
    const delay = delayMs ?? 500
    if (delay <= 0) {
      showFallback()
      return
    }
    fallbackTimerRef.current = window.setTimeout(() => {
      fallbackTimerRef.current = null
      showFallback()
    }, delay)
  }, [clearFallbackTimer, delayMs, showFallback])

  const hideFallback = useCallback(() => {
    clearFallbackTimer()
    setFallbackTooltip(null)
  }, [clearFallbackTimer])

  const handleMouseEnter = useCallback(() => {
    hoveringRef.current = true
    if (nativeReady) {
      sendShow()
    } else {
      scheduleFallbackShow()
    }
  }, [nativeReady, scheduleFallbackShow, sendShow])

  const handleMouseLeave = useCallback(() => {
    hoveringRef.current = false
    sendHide()
    hideFallback()
  }, [hideFallback, sendHide])

  // Clicks and mousedowns should dismiss the tooltip immediately —
  // leaving it up while the user is interacting feels stale (same
  // behaviour as BSHoverCardActionButton's own press handling).
  const handleMouseDown = useCallback(() => {
    hoveringRef.current = false
    sendHide()
    hideFallback()
  }, [hideFallback, sendHide])

  // Re-send show when the title / shortcut / placement change
  // while the pointer is still inside, so dynamic labels (e.g.
  // "Bookmark this page" → "Edit bookmark") update in place
  // without re-arming the 500ms delay.
  useEffect(() => {
    if (!hoveringRef.current) return
    if (nativeReady) {
      sendShow()
    }
  }, [nativeReady, sendShow])

  // Hide on unmount so a tooltip never outlives its anchor.
  useEffect(() => {
    return () => {
      hideFallback()
      sendHide()
    }
  }, [hideFallback, sendHide])

  const wrapperStyle: React.CSSProperties = fullWidth
    ? { width: '100%' }
    : { display: 'inline-flex' }

  const fallbackNode =
    fallbackTooltip && !nativeReady && !disabled && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              left: fallbackTooltip.left,
              top: fallbackTooltip.top,
              transform: fallbackTooltip.transform,
              zIndex: 2147483647,
              pointerEvents: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              maxWidth: wrapLongTitle ? fallbackTooltip.maxWidth : 280,
              padding: '4px 7px',
              borderRadius: 5,
              background: 'rgba(0, 0, 0, 0.88)',
              color: '#fff',
              fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
              fontSize: 11,
              fontWeight: 500,
              lineHeight: '14px',
              whiteSpace: wrapLongTitle ? 'normal' : 'nowrap',
              overflowWrap: wrapLongTitle ? 'anywhere' : undefined,
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
            }}
          >
            <span>{title}</span>
            {resolvedShortcut ? (
              <span style={{ color: 'rgba(255, 255, 255, 0.62)' }}>{resolvedShortcut}</span>
            ) : null}
          </div>,
          document.body,
        )
      : null

  return (
    <div
      ref={wrapperRef}
      role={wrapperRole}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseDown={handleMouseDown}
      onBlur={() => {
        sendHide()
        hideFallback()
      }}
      style={wrapperStyle}
    >
      {children}
      {fallbackNode}
    </div>
  )
}
