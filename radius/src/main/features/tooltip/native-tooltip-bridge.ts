// macOS NSPanel bridge for the generic chrome tooltip.
//
// The renderer's `<NativeTooltip>` component calls into this bridge
// via IPC whenever a chrome button is hovered. We forward the
// anchor rect + text + optional shortcut to the native module,
// which owns the singleton NSPanel and the show-delay timer. An
// HTML tooltip can't float over the embedded Chromium contentview
// (which is its own NSView and paints above the renderer), but a
// borderless NSPanel child window can.

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type {
  NativeTooltipPlacement,
  NativeTooltipShowRequest,
} from '@shared/tooltip/contracts'

type NativeTooltipPayload = {
  anchorRect: { x: number; y: number; width: number; height: number }
  title: string
  shortcut?: string | null
  placement?: NativeTooltipPlacement
  delayMs?: number
}

type NativeTooltipModule = {
  showTooltip: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
  ) => boolean
  hideTooltip: (promptId: string) => boolean
}

export type NativeTooltipBridge = {
  isAvailable: () => boolean
  showTooltip: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: NativeTooltipPayload,
  ) => boolean
  hideTooltip: (promptId: string) => boolean
}

let cachedBridgeModule: NativeTooltipModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-tooltip',
    'build',
    'Release',
    'tooltip_bridge.node',
  )

  const packagedCandidate = app?.isPackaged
    ? join(process.resourcesPath, moduleRelativePath)
    : null

  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter(
    (value): value is string => Boolean(value),
  )
}

function loadBridgeModule(): NativeTooltipModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeTooltipModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load tooltip bridge', error)
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

export function getNativeTooltipBridge(): NativeTooltipBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showTooltip: (promptId, sourceWindowHandle, payload) => {
      if (!moduleRef) return false
      try {
        return moduleRef.showTooltip(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
        )
      } catch (error) {
        console.error('[browser-shell] tooltip show failed', error)
        return false
      }
    },
    hideTooltip: (promptId) => {
      if (!moduleRef) return false
      try {
        return moduleRef.hideTooltip(promptId)
      } catch (error) {
        console.error('[browser-shell] tooltip hide failed', error)
        return false
      }
    },
  }
}

export function sanitizeShowRequest(
  request: NativeTooltipShowRequest,
): NativeTooltipPayload {
  return {
    anchorRect: {
      x: Number(request?.anchorRect?.x) || 0,
      y: Number(request?.anchorRect?.y) || 0,
      width: Math.max(0, Number(request?.anchorRect?.width) || 0),
      height: Math.max(0, Number(request?.anchorRect?.height) || 0),
    },
    title: String(request?.title ?? ''),
    shortcut:
      typeof request?.shortcut === 'string' && request.shortcut.length > 0
        ? request.shortcut
        : null,
    placement: request?.placement === 'above' ? 'above' : 'below',
    delayMs:
      typeof request?.delayMs === 'number' && Number.isFinite(request.delayMs)
        ? Math.max(0, Math.floor(request.delayMs))
        : undefined,
  }
}
