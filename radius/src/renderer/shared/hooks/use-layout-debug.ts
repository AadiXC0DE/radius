import { useEffect } from 'react'

/**
 * Layout-debug overlay for diagnosing the "contentview misaligned with the
 * window" glitch.
 *
 * When enabled, every layer in the chrome -> contentview path gets a bright
 * outline + corner label (see the `body[data-debug-layout='true']` rules at
 * the bottom of `browser-shell.css`). The DOM placeholder for `<contentview>`
 * is also outlined; the native NSView's rect should perfectly overlap that
 * outline. Any drift indicates the host-side bounds are stale relative to the
 * DOM box.
 *
 * Toggle via:
 *   - ⇧⌘L on macOS (Ctrl+Shift+L on win/linux)
 *   - `window.__toggleLayoutDebug()` from the renderer devtools console
 *   - `window.__dumpLayoutRects()` to print bounding rects without toggling
 *
 * Persisted in `localStorage` so the overlay survives reloads while you're
 * comparing two machines.
 */

const STORAGE_KEY = 'browser-shell:debug-layout'

const SELECTORS = [
  '.window-frame',
  '.window-titlebar',
  '.window-content',
  '.two-pane-container',
  '.two-pane-left',
  '.two-pane-left-inset',
  '.two-pane-right',
  '.browser-frame',
  '.browser-split-cell',
  '.browser-split-content',
  'contentview',
] as const

interface RectSnapshot {
  selector: string
  index: number | null
  x: number
  y: number
  width: number
  height: number
  right: number
  bottom: number
}

function snapshotRects(): RectSnapshot[] {
  const out: RectSnapshot[] = []
  for (const selector of SELECTORS) {
    const elements = Array.from(document.querySelectorAll(selector))
    if (elements.length === 0) continue
    elements.forEach((element, i) => {
      const rect = element.getBoundingClientRect()
      out.push({
        selector,
        index: elements.length > 1 ? i : null,
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
      })
    })
  }
  return out
}

function dumpRects(): void {
  const innerW = window.innerWidth
  const innerH = window.innerHeight
  const dpr = window.devicePixelRatio

  console.groupCollapsed(
    `[layout-debug] window=${innerW}x${innerH} dpr=${dpr}`,
  )
  const snapshot = snapshotRects()
  if (snapshot.length === 0) {

    console.log('(no debug-tracked elements found)')
  } else {

    console.table(snapshot)
  }

  console.groupEnd()
}

const OVERLAY_ID = '__layout-debug-overlay'

function ensureOverlay(): HTMLDivElement | null {
  let overlay = document.getElementById(OVERLAY_ID) as HTMLDivElement | null
  if (overlay) return overlay
  overlay = document.createElement('div')
  overlay.id = OVERLAY_ID
  overlay.style.cssText = [
    'position: fixed',
    'right: 8px',
    'bottom: 8px',
    'z-index: 2147483647',
    'pointer-events: none',
    'background: rgba(20, 20, 24, 0.92)',
    'color: #f5f5f7',
    'padding: 8px 10px',
    'font-family: "DM Mono"',
    'font-size: 11px',
    'line-height: 1.45',
    'border-radius: 6px',
    'box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35)',
    'max-width: 320px',
    'white-space: pre',
  ].join(';')
  document.body.appendChild(overlay)
  return overlay
}

function removeOverlay(): void {
  const overlay = document.getElementById(OVERLAY_ID)
  overlay?.parentNode?.removeChild(overlay)
}

function fmtRect(rect: DOMRect): string {
  return [
    `xy=(${Math.round(rect.x)},${Math.round(rect.y)})`,
    `wh=(${Math.round(rect.width)},${Math.round(rect.height)})`,
    `br=(${Math.round(rect.right)},${Math.round(rect.bottom)})`,
  ].join(' ')
}

function refreshOverlay(): void {
  const overlay = document.getElementById(OVERLAY_ID)
  if (!overlay) return
  const innerW = window.innerWidth
  const innerH = window.innerHeight
  const dpr = window.devicePixelRatio
  const lines: string[] = [
    `window  ${innerW}x${innerH}  dpr=${dpr}`,
  ]
  for (const selector of [
    '.window-frame',
    '.window-content',
    '.browser-frame',
    '.browser-split-cell',
    '.browser-split-content',
    'contentview',
  ]) {
    const el = document.querySelector(selector)
    if (!el) {
      lines.push(`${selector.padEnd(22)} (none)`)
      continue
    }
    lines.push(`${selector.padEnd(22)} ${fmtRect(el.getBoundingClientRect())}`)
  }
  overlay.textContent = lines.join('\n')
}

let overlayRafId: number | null = null
let overlayResizeObserver: ResizeObserver | null = null

function startOverlayLoop(): void {
  stopOverlayLoop()
  ensureOverlay()
  refreshOverlay()
  // Re-read on every animation frame so resizes / layout shifts surface
  // immediately. Cheap (a handful of getBoundingClientRect calls) and
  // only runs while debug mode is active.
  const tick = () => {
    refreshOverlay()
    overlayRafId = requestAnimationFrame(tick)
  }
  overlayRafId = requestAnimationFrame(tick)
  if ('ResizeObserver' in window) {
    overlayResizeObserver = new ResizeObserver(() => refreshOverlay())
    overlayResizeObserver.observe(document.documentElement)
  }
}

function stopOverlayLoop(): void {
  if (overlayRafId !== null) {
    cancelAnimationFrame(overlayRafId)
    overlayRafId = null
  }
  if (overlayResizeObserver) {
    overlayResizeObserver.disconnect()
    overlayResizeObserver = null
  }
  removeOverlay()
}

function setEnabled(value: boolean): void {
  document.body.setAttribute('data-debug-layout', value ? 'true' : 'false')
  try {
    if (value) localStorage.setItem(STORAGE_KEY, '1')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // localStorage may be unavailable in some sandboxed contexts
  }
  if (value) {
    startOverlayLoop()
    requestAnimationFrame(() => dumpRects())
  } else {
    stopOverlayLoop()
  }
}

function isEnabled(): boolean {
  return document.body.getAttribute('data-debug-layout') === 'true'
}

declare global {
  interface Window {
    __toggleLayoutDebug?: () => void
    __dumpLayoutRects?: () => void
  }
}


export function useLayoutDebug(): void {
  useEffect(() => {
    let initial = false
    try {
      initial = localStorage.getItem(STORAGE_KEY) === '1'
    } catch {
      initial = false
    }
    if (initial) setEnabled(true)

    const toggle = () => {
      setEnabled(!isEnabled())
    }

    window.__toggleLayoutDebug = toggle
    window.__dumpLayoutRects = dumpRects



    const handleKeyDown = (event: KeyboardEvent) => {
      // ⇧⌘L on macOS / Ctrl+Shift+L on win/linux. Distinct from ⌘L
      // (focus address bar) since browsers fire a separate keydown when
      // Shift is held. No Option/Alt required.
      if (
        event.code === 'KeyL' &&
        event.shiftKey &&
        !event.altKey &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggle()
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true })
      delete window.__toggleLayoutDebug
      delete window.__dumpLayoutRects
    }
  }, [])
}
