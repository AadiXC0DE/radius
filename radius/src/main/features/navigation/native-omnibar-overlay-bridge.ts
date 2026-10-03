import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type {
  OmnibarOverlayInputEvent,
  OmnibarOverlayScope,
  OmnibarOverlaySelection,
  OmnibarOverlayShowRequest,
  OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'
import {
  parseNativeOmnibarInputEvent,
  parseNativeOmnibarResponse,
} from '@main/features/navigation/omnibar-native-payload'

type NativeOmnibarOverlayModule = {
  showOmnibarOverlay: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
    onInput: (eventJson: string) => void,
  ) => boolean
  updateOmnibarOverlay: (promptId: string, payloadJson: string) => boolean
  hideOmnibarOverlay: (promptId: string) => boolean
}

export type NativeOmnibarOverlayBridge = {
  isAvailable: () => boolean
  showOmnibarOverlay: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: OmnibarOverlayShowRequest,
    onInput: (event: OmnibarOverlayInputEvent) => void,
  ) => Promise<OmnibarOverlayShowResponse>
  updateOmnibarOverlay: (
    promptId: string,
    payload: {
      appearance?: 'light' | 'dark'
      suggestions: unknown[]
      scope?: OmnibarOverlayScope | null
      selection?: OmnibarOverlaySelection | null
      defaultIndex?: number | null
      defaultMatchChanged?: boolean
      resultSeq?: number
      sessionId?: string
      done?: boolean
    },
  ) => boolean
  hideOmnibarOverlay: (promptId: string) => boolean
}

const FALLBACK_RESPONSE: OmnibarOverlayShowResponse = {
  action: 'fallback',
  value: null,
}

let cachedBridgeModule: NativeOmnibarOverlayModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-omnibar-overlay',
    'build',
    'Release',
    'omnibar_overlay_bridge.node',
  )
  const resourcesPath = (process as typeof process & { resourcesPath?: string }).resourcesPath
  const packagedCandidate = app?.isPackaged && resourcesPath
    ? join(resourcesPath, moduleRelativePath)
    : null
  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidates = [
    join(appPath, moduleRelativePath),
    join(appPath, '..', '..', moduleRelativePath),
    join(process.cwd(), moduleRelativePath),
    join(process.cwd(), 'radius', moduleRelativePath),
  ]
  return Array.from(new Set([packagedCandidate, ...devCandidates].filter(
    (value): value is string => Boolean(value),
  )))
}

function loadBridgeModule(): NativeOmnibarOverlayModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule
  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeOmnibarOverlayModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load omnibar overlay bridge', error)
    }
  }
  cachedBridgeModule = null
  return cachedBridgeModule
}

export function getNativeOmnibarOverlayBridge(): NativeOmnibarOverlayBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showOmnibarOverlay: (promptId, sourceWindowHandle, payload, onInput) => {
      if (!moduleRef) return Promise.resolve(FALLBACK_RESPONSE)
      return new Promise((resolve) => {
        try {
          const shown = moduleRef.showOmnibarOverlay(
            promptId,
            sourceWindowHandle,
            JSON.stringify(payload),
            (resultJson: string) => resolve(parseNativeOmnibarResponse(resultJson)),
            (eventJson: string) => {
              onInput(parseNativeOmnibarInputEvent(eventJson, promptId))
            },
          )
          if (!shown) resolve(FALLBACK_RESPONSE)
        } catch (error) {
          console.error('[browser-shell] omnibar overlay show failed', error)
          resolve(FALLBACK_RESPONSE)
        }
      })
    },
    updateOmnibarOverlay: (promptId, payload) => {
      if (!moduleRef) return false
      try {
        return moduleRef.updateOmnibarOverlay(promptId, JSON.stringify(payload))
      } catch (error) {
        console.error('[browser-shell] omnibar overlay update failed', error)
        return false
      }
    },
    hideOmnibarOverlay: (promptId) => {
      if (!moduleRef) return false
      try {
        return moduleRef.hideOmnibarOverlay(promptId)
      } catch (error) {
        console.error('[browser-shell] omnibar overlay hide failed', error)
        return false
      }
    },
  }
}
