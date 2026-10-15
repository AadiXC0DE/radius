import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type { BrowserHarnessCursorNativeMoveRequest } from '@shared/browser-harness/cursor-contracts'
import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'

type NativeBrowserHarnessCursorModule = {
  prefersReducedMotion?: () => boolean
  setArrivalCallback?: (callback: (promptId: string, motionId: number, visible: boolean) => void) => void
  moveCursor: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
  ) => boolean
  hideCursor: (promptId: string) => boolean
}

export type NativeBrowserHarnessCursorBridge = {
  isAvailable: () => boolean
  prefersReducedMotion?: () => boolean | undefined
  moveCursor: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: BrowserHarnessCursorNativeMoveRequest,
    onArrived?: (motionId: number, visible?: boolean) => void,
  ) => boolean
  hideCursor: (promptId: string) => boolean
}

let cachedBridgeModule: NativeBrowserHarnessCursorModule | null | undefined
const arrivals = new Map<string, { motionId: number; callback: (motionId: number, visible?: boolean) => void }>()

function getCandidatePaths(): string[] {
  const electronProcess = process as NodeJS.Process & { resourcesPath?: string }
  const moduleRelativePath = join(
    'native',
    'macos-browser-harness-cursor',
    'build',
    'Release',
    'browser_harness_cursor_bridge.node',
  )

  const packagedCandidate = app?.isPackaged
    ? join(electronProcess.resourcesPath ?? process.cwd(), moduleRelativePath)
    : null

  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter(
    (value): value is string => Boolean(value),
  )
}

function loadBridgeModule(): NativeBrowserHarnessCursorModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeBrowserHarnessCursorModule
      cachedBridgeModule.setArrivalCallback?.((promptId, motionId, visible) => {
        const pending = arrivals.get(promptId)
        if (pending?.motionId !== motionId) return
        arrivals.delete(promptId)
        pending.callback(motionId, visible)
      })
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load browser harness cursor bridge', error)
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

export function getNativeBrowserHarnessCursorBridge(): NativeBrowserHarnessCursorBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    prefersReducedMotion: () => moduleRef?.prefersReducedMotion?.(),
    moveCursor: (promptId, sourceWindowHandle, payload, onArrived) => {
      if (!moduleRef) return false
      try {
        if (onArrived && payload.motionId !== undefined) arrivals.set(promptId, { motionId: payload.motionId, callback: onArrived })
        const shown = moduleRef.moveCursor(
          promptId,
          sourceWindowHandle,
          JSON.stringify({
            screenX: Number(payload.screenX) || 0,
            screenY: Number(payload.screenY) || 0,
            action: payload.action,
            path: Array.isArray(payload.path) ? payload.path : undefined,
            animationDurationMs:
              typeof payload.animationDurationMs === 'number' && Number.isFinite(payload.animationDurationMs)
                ? Math.max(0, Math.floor(payload.animationDurationMs))
                : undefined,
            viewport: payload.viewport,
            points: payload.points,
            motionId: payload.motionId,
            accentColor: payload.accentColor,
            textColor: payload.textColor,
            label: payload.label,
            pressed: payload.pressed,
            interactionDurationMs: RADIUS_INTERACTION_DURATION_MS,
          }),
        )
        if (!shown) arrivals.delete(promptId)
        // A stale native addon still paints; don't impose repeated timeouts
        // until the app is relaunched with acknowledgment support.
        if (shown && !moduleRef.setArrivalCallback && payload.motionId !== undefined) {
          arrivals.delete(promptId)
          onArrived?.(payload.motionId)
        }
        return shown
      } catch (error) {
        arrivals.delete(promptId)
        console.error('[browser-shell] browser harness cursor move failed', error)
        return false
      }
    },
    hideCursor: (promptId) => {
      arrivals.delete(promptId)
      if (!moduleRef) return false
      try {
        return moduleRef.hideCursor(promptId)
      } catch (error) {
        console.error('[browser-shell] browser harness cursor hide failed', error)
        return false
      }
    },
  }
}
