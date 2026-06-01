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
// If the native bridge is unavailable (non-darwin, or the .node
// module failed to load), we fall back to the HTML `title`
// attribute on the wrapper so we never ship without a tooltip.

import React, { useCallback, useEffect, useId, useRef } from 'react'

import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import { useShortcutDisplay } from '@renderer/lib/shortcuts/keybindings-state'

export interface NativeTooltipProps {
  title: string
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
  children: React.ReactElement
}

function nativeTooltipAvailable(): boolean {
  if (typeof window === 'undefined') return false
  const api = window.browserShell?.tooltip
  return Boolean(api && typeof api.show === 'function')
}

export default function NativeTooltip({
  title,
  shortcut,
  shortcutId,
  placement,
  delayMs,
  disabled,
  fullWidth,
  children,
}: NativeTooltipProps) {
  const reactId = useId()
  const promptId = `tooltip:${reactId}`
  const wrapperRef = useRef<HTMLDivElement>(null)
  const hoveringRef = useRef(false)
  const nativeReady = nativeTooltipAvailable()

  // `shortcutId` resolves to the registry's accelerator and beats
  // the explicit `shortcut` literal when both are present. Memoised
  // so we don't recompute on every render and don't trigger the
  // sendShow `useCallback` re-creation chain unnecessarily.
  const shortcutDisplay = useShortcutDisplay(shortcutId)
  const resolvedShortcut = shortcutId ? shortcutDisplay : shortcut ?? null

  const sendShow = useCallback(() => {
    if (disabled || !nativeReady) return
    const node = wrapperRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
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
  }, [disabled, nativeReady, promptId, title, resolvedShortcut, placement, delayMs])

  const sendHide = useCallback(() => {
    if (!nativeReady) return
    void window.browserShell.tooltip
      .hide({ promptId })
      .catch(() => {})
  }, [nativeReady, promptId])

  const handleMouseEnter = useCallback(() => {
    hoveringRef.current = true
    sendShow()
  }, [sendShow])

  const handleMouseLeave = useCallback(() => {
    hoveringRef.current = false
    sendHide()
  }, [sendHide])

  // Clicks and mousedowns should dismiss the tooltip immediately —
  // leaving it up while the user is interacting feels stale (same
  // behaviour as BSHoverCardActionButton's own press handling).
  const handleMouseDown = useCallback(() => {
    hoveringRef.current = false
    sendHide()
  }, [sendHide])

  // Re-send show when the title / shortcut / placement change
  // while the pointer is still inside, so dynamic labels (e.g.
  // "Bookmark this page" → "Edit bookmark") update in place
  // without re-arming the 500ms delay.
  useEffect(() => {
    if (hoveringRef.current) sendShow()
  }, [sendShow])

  // Hide on unmount so a tooltip never outlives its anchor.
  useEffect(() => {
    return () => {
      sendHide()
    }
  }, [sendHide])

  const fallbackTitle = nativeReady || disabled ? undefined : title

  const wrapperStyle: React.CSSProperties = fullWidth
    ? { width: '100%' }
    : { display: 'inline-flex' }

  return (
    <div
      ref={wrapperRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseDown={handleMouseDown}
      onBlur={sendHide}
      style={wrapperStyle}
      title={fallbackTitle}
    >
      {children}
    </div>
  )
}
