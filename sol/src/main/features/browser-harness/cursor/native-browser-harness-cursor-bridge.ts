import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type { BrowserHarnessCursorNativeMoveRequest } from '@shared/browser-harness/cursor-contracts'

type NativeBrowserHarnessCursorModule = {
  moveCursor: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
  ) => boolean
  hideCursor: (promptId: string) => boolean
}

export type NativeBrowserHarnessCursorBridge = {
  isAvailable: () => boolean
  moveCursor: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: BrowserHarnessCursorNativeMoveRequest,
  ) => boolean
  hideCursor: (promptId: string) => boolean
}

let cachedBridgeModule: NativeBrowserHarnessCursorModule | null | undefined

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
    moveCursor: (promptId, sourceWindowHandle, payload) => {
      if (!moduleRef) return false
      try {
        return moduleRef.moveCursor(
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
          }),
        )
      } catch (error) {
        console.error('[browser-shell] browser harness cursor move failed', error)
        return false
      }
    },
    hideCursor: (promptId) => {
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
