import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type {
  OmnibarOverlayInputEvent,
  OmnibarOverlayScope,
  OmnibarOverlaySelection,
  OmnibarOverlaySelectedSuggestion,
  OmnibarOverlayShowRequest,
  OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'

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

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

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

function parseSelectedSuggestion(value: unknown): OmnibarOverlaySelectedSuggestion | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const id = optionalString(candidate.id)
  const rawIndex = candidate.index
  if (!id || typeof rawIndex !== 'number' || !Number.isInteger(rawIndex) || rawIndex < 0) {
    return null
  }
  const requestId = optionalString(candidate.requestId)
  const type = optionalString(candidate.type)
  const nativeLineIndex =
    typeof candidate.nativeLineIndex === 'number' &&
    Number.isInteger(candidate.nativeLineIndex) &&
    candidate.nativeLineIndex >= 0
      ? candidate.nativeLineIndex
      : undefined
  const actionIndex =
    typeof candidate.actionIndex === 'number' &&
    Number.isInteger(candidate.actionIndex) &&
    candidate.actionIndex >= 0
      ? candidate.actionIndex
      : undefined
  const tabSwitchConfirmed = candidate.tabSwitchConfirmed === true
  return {
    id,
    index: rawIndex,
    ...(actionIndex !== undefined ? { actionIndex } : {}),
    ...(tabSwitchConfirmed ? { tabSwitchConfirmed } : {}),
    ...(requestId ? { requestId } : {}),
    ...(typeof candidate.url === 'string' ? { url: candidate.url } : {}),
    ...(typeof candidate.fillIntoEdit === 'string' ? { fillIntoEdit: candidate.fillIntoEdit } : {}),
    ...(type ? { type } : {}),
    ...(nativeLineIndex !== undefined ? { nativeLineIndex } : {}),
  }
}

export function parseNativeOmnibarOverlayResponse(json: string): OmnibarOverlayShowResponse {
  try {
    const parsed = JSON.parse(json) as Partial<OmnibarOverlayShowResponse>
    const rawAction = parsed.action as string | undefined
    const action =
      rawAction === 'submit' ||
      rawAction === 'chat' ||
      rawAction === 'dismiss' ||
      rawAction === 'fallback'
        ? rawAction
        : 'dismiss'
    const selectedSuggestion = parseSelectedSuggestion(parsed.selectedSuggestion)
    return {
      action,
      value: typeof parsed.value === 'string' ? parsed.value : null,
      selectedSuggestion,
    }
  } catch {
    return {
      action: 'dismiss',
      value: null,
      selectedSuggestion: null,
    }
  }
}

export function parseNativeOmnibarOverlayInputEvent(
  json: string,
  fallbackPromptId: string,
): OmnibarOverlayInputEvent {
  try {
    const parsed = JSON.parse(json) as {
      promptId?: unknown
      value?: unknown
      type?: unknown
      keywordHintActivated?: unknown
      preventInlineAutocomplete?: unknown
      selectedSuggestion?: unknown
    }
    const rawType = parsed.type
    const type =
      rawType === 'delete-suggestion' || rawType === 'selection' || rawType === 'input'
        ? rawType
        : 'input'
    const selectedSuggestion = parseSelectedSuggestion(parsed.selectedSuggestion)
    return {
      promptId: typeof parsed.promptId === 'string' ? parsed.promptId : fallbackPromptId,
      value: typeof parsed.value === 'string' ? parsed.value : '',
      type,
      keywordHintActivated: parsed.keywordHintActivated === true,
      preventInlineAutocomplete: parsed.preventInlineAutocomplete === true,
      ...(selectedSuggestion ? { selectedSuggestion } : {}),
    }
  } catch {
    return { promptId: fallbackPromptId, value: '', type: 'input' }
  }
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
            (resultJson: string) => resolve(parseNativeOmnibarOverlayResponse(resultJson)),
            (eventJson: string) => {
              onInput(parseNativeOmnibarOverlayInputEvent(eventJson, promptId))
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
