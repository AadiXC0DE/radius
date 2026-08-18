import { app, BrowserWindow, ipcMain, type WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'
import {
  BROWSER_HARNESS_CURSOR_ACK_CHANNEL,
  BROWSER_HARNESS_CURSOR_HIDE_EVENT,
  BROWSER_HARNESS_CURSOR_MOVE_EVENT,
  BROWSER_HARNESS_CURSOR_NATIVE_HIDE_CHANNEL,
  BROWSER_HARNESS_CURSOR_NATIVE_MOVE_CHANNEL,
  type BrowserHarnessCursorAck,
  type BrowserHarnessCursorAction,
  type BrowserHarnessCursorHideEvent,
  type BrowserHarnessCursorMoveEvent,
  type BrowserHarnessCursorNativeHideRequest,
  type BrowserHarnessCursorNativeMoveRequest,
  type BrowserHarnessCursorPoint,
} from '@shared/browser-harness/cursor-contracts'
import { getNativeBrowserHarnessCursorBridge } from '@main/features/browser-harness/cursor/native-browser-harness-cursor-bridge'
import {
  registerBrowserHarnessTurn,
  unregisterBrowserHarnessTurn,
} from '../rpc/browser-harness-turn-registry.ts'

const CURSOR_ACK_TIMEOUT_MS = 800
const NATIVE_CURSOR_ANIMATION_MS = 260

type ActiveCursorTurn = {
  requestId: string
  turnId: string
  token: string
  webContents: WebContents
  pending: Map<number, PendingCursorMove>
}

type PendingCursorMove = {
  sequence: number
  requestId: string
  turnId: string
  targetWebContentsId: number
  rendererWebContentsId: number
  timeout: NodeJS.Timeout
  resolve: (ack: BrowserHarnessCursorAck) => void
}

export type BrowserHarnessCursorMoveInput = {
  action: BrowserHarnessCursorAction
  x: number
  y: number
  path?: BrowserHarnessCursorPoint[]
  targetWebContentsId?: number
}

let handlersRegistered = false
let nextSequence = 1
const turnsByLeaseKey = new Map<string, ActiveCursorTurn>()
const turnsByTurnId = new Map<string, ActiveCursorTurn>()

function cursorLeaseKey(lease: Pick<RadiusAgentHostBrowserHarnessControlLease, 'requestId' | 'turnId'>): string {
  return `${lease.requestId}:${lease.turnId}`
}

function getCursorTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): ActiveCursorTurn | null {
  if (!lease?.requestId || !lease.turnId || !lease.token) return null
  const turn = turnsByLeaseKey.get(cursorLeaseKey(lease))
  if (!turn || turn.token !== lease.token) return null
  if (turn.webContents.isDestroyed()) return null
  return turn
}

function makeInvisibleAck(
  move: Pick<BrowserHarnessCursorMoveEvent, 'sequence' | 'requestId' | 'turnId' | 'targetWebContentsId'>,
  reason: string,
): BrowserHarnessCursorAck {
  return {
    sequence: move.sequence,
    requestId: move.requestId,
    turnId: move.turnId,
    targetWebContentsId: move.targetWebContentsId,
    visible: false,
    animated: false,
    reason,
  }
}

function settlePending(turn: ActiveCursorTurn, sequence: number, ack: BrowserHarnessCursorAck): void {
  const pending = turn.pending.get(sequence)
  if (!pending) return
  clearTimeout(pending.timeout)
  turn.pending.delete(sequence)
  pending.resolve(ack)
}

function rejectPendingForTurn(turn: ActiveCursorTurn, reason: string): void {
  for (const pending of turn.pending.values()) {
    clearTimeout(pending.timeout)
    pending.resolve(makeInvisibleAck(pending, reason))
  }
  turn.pending.clear()
}

function sanitizePath(path: BrowserHarnessCursorPoint[] | undefined): BrowserHarnessCursorPoint[] | undefined {
  if (!Array.isArray(path)) return undefined
  const next = path
    .map((point) => ({
      x: Number(point?.x),
      y: Number(point?.y),
    }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  return next.length > 0 ? next : undefined
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, delayMs)))
}

export function registerBrowserHarnessCursorTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease,
  webContents: WebContents,
): void {
  registerBrowserHarnessTurn(lease, webContents)
  const key = cursorLeaseKey(lease)
  const existing = turnsByLeaseKey.get(key)
  if (existing) rejectPendingForTurn(existing, 'turn-replaced')
  const turn: ActiveCursorTurn = {
    requestId: lease.requestId,
    turnId: lease.turnId,
    token: lease.token,
    webContents,
    pending: new Map(),
  }
  turnsByLeaseKey.set(key, turn)
  turnsByTurnId.set(lease.turnId, turn)
}

export function unregisterBrowserHarnessCursorTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): void {
  if (!lease) return
  const key = cursorLeaseKey(lease)
  const turn = turnsByLeaseKey.get(key)
  if (!turn || turn.token !== lease.token) return
  hideBrowserHarnessCursorForLease(lease)
  rejectPendingForTurn(turn, 'turn-unregistered')
  turnsByLeaseKey.delete(key)
  turnsByTurnId.delete(lease.turnId)
  unregisterBrowserHarnessTurn(lease)
}

export function hideBrowserHarnessCursorForLease(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): void {
  const turn = getCursorTurn(lease)
  if (!turn) return
  if (turn.webContents.isDestroyed()) return
  const payload: BrowserHarnessCursorHideEvent = {
    requestId: turn.requestId,
    turnId: turn.turnId,
  }
  try {
    turn.webContents.send(BROWSER_HARNESS_CURSOR_HIDE_EVENT, payload)
  } catch {
    // Best-effort visual cleanup; browser input correctness does not depend on it.
  }
}

export async function moveBrowserHarnessCursor(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
  targetWebContents: WebContents,
  input: BrowserHarnessCursorMoveInput,
): Promise<BrowserHarnessCursorAck> {
  const turn = getCursorTurn(lease)
  const sequence = nextSequence++
  const requestedTargetWebContentsId = Number(input.targetWebContentsId)
  const targetWebContentsId =
    Number.isSafeInteger(requestedTargetWebContentsId) && requestedTargetWebContentsId > 0
      ? requestedTargetWebContentsId
      : targetWebContents.id
  const move: BrowserHarnessCursorMoveEvent = {
    sequence,
    requestId: lease?.requestId ?? '',
    turnId: lease?.turnId ?? '',
    targetWebContentsId,
    x: Number(input.x),
    y: Number(input.y),
    action: input.action,
    path: sanitizePath(input.path),
  }

  if (!turn) return makeInvisibleAck(move, 'no-visible-chat-turn')
  if (!Number.isFinite(move.x) || !Number.isFinite(move.y)) {
    return makeInvisibleAck(move, 'invalid-coordinate')
  }
  if (targetWebContents.isDestroyed()) return makeInvisibleAck(move, 'target-destroyed')
  if (turn.webContents.isDestroyed()) return makeInvisibleAck(move, 'renderer-destroyed')

  return new Promise<BrowserHarnessCursorAck>((resolve) => {
    const timeout = setTimeout(() => {
      turn.pending.delete(sequence)
      resolve(makeInvisibleAck(move, 'ack-timeout'))
    }, CURSOR_ACK_TIMEOUT_MS)
    timeout.unref?.()
    turn.pending.set(sequence, {
      sequence,
      requestId: turn.requestId,
      turnId: turn.turnId,
      targetWebContentsId,
      rendererWebContentsId: turn.webContents.id,
      timeout,
      resolve,
    })
    try {
      turn.webContents.send(BROWSER_HARNESS_CURSOR_MOVE_EVENT, {
        ...move,
        requestId: turn.requestId,
        turnId: turn.turnId,
      })
    } catch {
      settlePending(turn, sequence, makeInvisibleAck(move, 'send-failed'))
    }
  })
}

export function registerBrowserHarnessCursorHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true
  const bridge = getNativeBrowserHarnessCursorBridge()

  ipcMain.on(BROWSER_HARNESS_CURSOR_ACK_CHANNEL, (event, ack: BrowserHarnessCursorAck) => {
    const turnId = typeof ack?.turnId === 'string' ? ack.turnId : ''
    const turn = turnsByTurnId.get(turnId)
    if (!turn || turn.webContents.id !== event.sender.id) return
    const pending = turn.pending.get(Number(ack?.sequence))
    if (!pending) return
    if (
      pending.requestId !== ack.requestId ||
      pending.turnId !== ack.turnId ||
      pending.targetWebContentsId !== ack.targetWebContentsId ||
      pending.rendererWebContentsId !== event.sender.id
    ) {
      return
    }
    settlePending(turn, pending.sequence, {
      sequence: pending.sequence,
      requestId: pending.requestId,
      turnId: pending.turnId,
      targetWebContentsId: pending.targetWebContentsId,
      visible: ack.visible === true,
      animated: ack.animated === true,
      ...(typeof ack.reason === 'string' && ack.reason ? { reason: ack.reason } : {}),
    })
  })

  ipcMain.handle(
    BROWSER_HARNESS_CURSOR_NATIVE_MOVE_CHANNEL,
    async (event, request: BrowserHarnessCursorNativeMoveRequest): Promise<boolean> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return false
      if (!bridge.isAvailable()) return false
      const promptId = String(request?.promptId ?? '')
      if (!promptId) return false
      const durationMs =
        typeof request?.animationDurationMs === 'number' && Number.isFinite(request.animationDurationMs)
          ? Math.max(0, Math.min(Math.floor(request.animationDurationMs), CURSOR_ACK_TIMEOUT_MS))
          : NATIVE_CURSOR_ANIMATION_MS
      const ok = bridge.moveCursor(promptId, sourceWindow.getNativeWindowHandle(), {
        ...request,
        promptId,
        animationDurationMs: durationMs,
      })
      if (ok && durationMs > 0) await sleep(durationMs)
      return ok
    },
  )

  ipcMain.handle(
    BROWSER_HARNESS_CURSOR_NATIVE_HIDE_CHANNEL,
    (_event, request: BrowserHarnessCursorNativeHideRequest): boolean => {
      const promptId = String(request?.promptId ?? '')
      if (!promptId || !bridge.isAvailable()) return false
      return bridge.hideCursor(promptId)
    },
  )

  const cleanupWindow = (window: BrowserWindow): void => {
    for (const turn of turnsByTurnId.values()) {
      // The window 'closed' event can fire during app quit after the turn's
      // webContents has already been destroyed. Calling BrowserWindow.fromWebContents
      // on a destroyed webContents throws "Object has been destroyed", which surfaces
      // as an uncaught exception dialog on shutdown. Guard like every other access here.
      if (turn.webContents.isDestroyed()) continue
      if (BrowserWindow.fromWebContents(turn.webContents)?.id !== window.id) continue
      rejectPendingForTurn(turn, 'window-closed')
    }
  }

  for (const window of BrowserWindow.getAllWindows()) {
    window.once('closed', () => cleanupWindow(window))
  }
  app.on('browser-window-created', (_event, window) => {
    window.once('closed', () => cleanupWindow(window))
  })
}
