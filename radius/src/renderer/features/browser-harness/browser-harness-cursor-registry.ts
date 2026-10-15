import type {
  BrowserHarnessCursorHideEvent,
  BrowserHarnessCursorMoveEvent,
  BrowserHarnessCursorPoint,
} from '@shared/browser-harness/cursor-contracts'

import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'
import { chatBubbleColor } from '@shared/appearance/chat-bubble'
const CURSOR_ANIMATION_MS = RADIUS_INTERACTION_DURATION_MS

type CursorTarget = {
  webContentsId: number
  element: ContentViewElement
}

type ActiveCursor = {
  promptId: string
  requestId: string
  turnId: string
  targetWebContentsId: number
}

let installed = false
const targetsByWebContentsId = new Map<number, CursorTarget>()
const activeCursorByTargetId = new Map<number, ActiveCursor>()

function promptIdFor(turnId: string, targetWebContentsId: number): string {
  return `browser-harness-cursor:${turnId}:${targetWebContentsId}`
}

function boundWebContentsId(element: ContentViewElement): number | null {
  const bound =
    element.getBoundWebContentsId?.() ??
    element.webContents?.id ??
    element.getWebContentsId?.()
  return typeof bound === 'number' && Number.isFinite(bound) ? bound : null
}

function discoverMountedTarget(expectedId: number): CursorTarget | undefined {
  const registered = targetsByWebContentsId.get(expectedId)
  if (registered && targetUnavailableReason(registered, expectedId) == null) {
    return registered
  }

  const contentViews = document.querySelectorAll<ContentViewElement>('contentview')
  for (const element of contentViews) {
    if (boundWebContentsId(element) !== expectedId) continue
    const target: CursorTarget = { webContentsId: expectedId, element }
    targetsByWebContentsId.set(expectedId, target)
    return target
  }

  return registered
}

function targetUnavailableReason(target: CursorTarget | undefined, expectedId: number): string | null {
  if (!target) return 'target-not-mounted'
  if (!target.element.isConnected) return 'target-unmounted'
  if (boundWebContentsId(target.element) !== expectedId) return 'target-rebound'
  const rect = target.element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return 'target-hidden'
  return null
}

function screenPointFor(element: Element, point: BrowserHarnessCursorPoint): BrowserHarnessCursorPoint {
  const rect = element.getBoundingClientRect()
  return {
    x: Math.round(window.screenX + rect.left + point.x),
    y: Math.round(window.screenY + rect.top + point.y),
  }
}

function sanitizePath(
  element: Element,
  path: BrowserHarnessCursorMoveEvent['path'],
): BrowserHarnessCursorPoint[] | undefined {
  if (!Array.isArray(path)) return undefined
  const converted = path
    .map((point) => screenPointFor(element, point))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  return converted.length > 0 ? converted : undefined
}

function sendAck(
  event: BrowserHarnessCursorMoveEvent,
  visible: boolean,
  animated: boolean,
  reason?: string,
): void {
  window.browserShell.browserHarnessCursor.ack({
    sequence: event.sequence,
    requestId: event.requestId,
    turnId: event.turnId,
    targetWebContentsId: event.targetWebContentsId,
    visible,
    animated,
    ...(reason ? { reason } : {}),
  })
}

async function hidePrompt(promptId: string): Promise<void> {
  try {
    await window.browserShell.browserHarnessCursor.hideNative({ promptId })
  } catch {
    // Visual cleanup is best-effort; browser input continues independently.
  }
}

async function handleCursorMove(event: BrowserHarnessCursorMoveEvent): Promise<void> {
  const target = discoverMountedTarget(event.targetWebContentsId)
  const unavailableReason = targetUnavailableReason(target, event.targetWebContentsId)
  if (unavailableReason || !target) {
    sendAck(event, false, false, unavailableReason ?? 'target-unavailable')
    return
  }

  const point = screenPointFor(target.element, { x: event.x, y: event.y })
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    sendAck(event, false, false, 'invalid-coordinate')
    return
  }

  const promptId = promptIdFor(event.turnId, event.targetWebContentsId)
  activeCursorByTargetId.set(event.targetWebContentsId, {
    promptId,
    requestId: event.requestId,
    turnId: event.turnId,
    targetWebContentsId: event.targetWebContentsId,
  })

  let ok = false
  try {
    const rect = target.element.getBoundingClientRect()
    const styles = getComputedStyle(target.element)
    const accentColor = styles.getPropertyValue('--profile-loader-color').trim()
      || styles.getPropertyValue('--profile-color').trim()
      || getComputedStyle(document.documentElement).getPropertyValue('--theme-accent').trim()
    ok = await window.browserShell.browserHarnessCursor.moveNative({
      promptId,
      screenX: point.x,
      screenY: point.y,
      action: event.action,
      path: sanitizePath(target.element, event.path),
      animationDurationMs: CURSOR_ANIMATION_MS,
      accentColor: chatBubbleColor(accentColor, document.documentElement.classList.contains('dark'),
        document.documentElement.dataset.privateBrowsing === 'true' || Boolean(target.element.closest('[data-private-browsing="true"]'))),
      viewport: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      points: [{ x: event.x, y: event.y, t: 0 }],
    })
  } catch {
    ok = false
  }

  sendAck(event, ok, ok, ok ? undefined : 'native-unavailable')
}

function handleCursorHide(event: BrowserHarnessCursorHideEvent): void {
  for (const [targetWebContentsId, active] of activeCursorByTargetId) {
    if (active.turnId !== event.turnId || active.requestId !== event.requestId) continue
    if (
      typeof event.targetWebContentsId === 'number' &&
      event.targetWebContentsId !== targetWebContentsId
    ) {
      continue
    }
    activeCursorByTargetId.delete(targetWebContentsId)
    void hidePrompt(active.promptId)
  }
}

export function installBrowserHarnessCursorBridge(): void {
  if (installed) return
  installed = true
  window.browserShell.browserHarnessCursor.onMove((event) => {
    void handleCursorMove(event)
  })
  window.browserShell.browserHarnessCursor.onHide(handleCursorHide)
}

export function registerBrowserHarnessCursorTarget(
  webContentsId: number,
  element: ContentViewElement,
): () => void {
  installBrowserHarnessCursorBridge()
  const target: CursorTarget = { webContentsId, element }
  targetsByWebContentsId.set(webContentsId, target)
  return () => {
    const current = targetsByWebContentsId.get(webContentsId)
    if (current !== target) return
    targetsByWebContentsId.delete(webContentsId)
    const active = activeCursorByTargetId.get(webContentsId)
    if (!active) return
    activeCursorByTargetId.delete(webContentsId)
    void hidePrompt(active.promptId)
  }
}
