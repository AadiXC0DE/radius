import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type {
  FindInPageNativeEvent,
  FindInPageShowRequest,
  FindInPageUpdateRequest,
} from '@shared/find-in-page/contracts'

type NativeFindInPageModule = {
  showFindInPage: (
    sessionId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onEvent: (eventJson: string) => void,
  ) => boolean
  updateFindInPage: (sessionId: string, payloadJson: string) => boolean
  hideFindInPage: (sessionId: string) => boolean
}

export type NativeFindInPageBridge = {
  isAvailable: () => boolean
  showFindInPage: (
    sourceWindowHandle: Buffer,
    request: FindInPageShowRequest,
    onEvent: (event: FindInPageNativeEvent) => void,
  ) => boolean
  updateFindInPage: (request: FindInPageUpdateRequest) => boolean
  hideFindInPage: (sessionId: string) => boolean
}

let cachedBridgeModule: NativeFindInPageModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-find-in-page',
    'build',
    'Release',
    'find_in_page_bridge.node',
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

function loadBridgeModule(): NativeFindInPageModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeFindInPageModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load find-in-page bridge', error)
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

function parseNativeEvent(json: string): FindInPageNativeEvent | null {
  try {
    const parsed = JSON.parse(json) as Partial<FindInPageNativeEvent>
    if (typeof parsed.sessionId !== 'string') return null
    if (
      parsed.action !== 'query-changed' &&
      parsed.action !== 'next' &&
      parsed.action !== 'previous' &&
      parsed.action !== 'close'
    ) {
      return null
    }
    return {
      sessionId: parsed.sessionId,
      action: parsed.action,
      value: typeof parsed.value === 'string' ? parsed.value : undefined,
    }
  } catch {
    return null
  }
}

export function getNativeFindInPageBridge(): NativeFindInPageBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showFindInPage: (sourceWindowHandle, request, onEvent) => {
      if (!moduleRef) return false
      return moduleRef.showFindInPage(
        request.sessionId,
        sourceWindowHandle,
        JSON.stringify(request),
        (eventJson) => {
          const event = parseNativeEvent(eventJson)
          if (event) onEvent(event)
        },
      )
    },
    updateFindInPage: (request) =>
      Boolean(moduleRef?.updateFindInPage(request.sessionId, JSON.stringify(request))),
    hideFindInPage: (sessionId) =>
      Boolean(moduleRef?.hideFindInPage(sessionId)),
  }
}
