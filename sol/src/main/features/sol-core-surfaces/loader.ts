import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  app,
  session,
  type Extension,
  type Session,
} from 'electron'

import {
  SOL_CORE_EXTENSION_ID,
  buildSolExtensionSurfaceUrl,
  parseSolExtensionSurfaceManifest,
  type BuildSolExtensionSurfaceUrlOptions,
  type SolExtensionSurfaceManifest,
} from '@shared/sol-core-surfaces'
import { resolveSolCoreExtensionPathFromAppPath } from '@shared/sol-core-surfaces/paths'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'

type SolCoreExtensionSession = Session & {
  extensions?: {
    getAllExtensions?: () => Extension[]
    loadExtension?: (
      extensionPath: string,
      options?: { allowFileAccess?: boolean; allowTemporarySession?: boolean },
    ) => Promise<Extension>
  }
  getPreloadScripts?: () => Array<{ id: string }>
  registerPreloadScript?: (script: {
    id?: string
    type: 'frame' | 'service-worker'
    code: string
    allowedSchemes?: string[]
  }) => string
}

export type SolCoreExtensionLoadStatus =
  | 'loaded'
  | 'already-loaded'
  | 'skipped'
  | 'failed'

export interface SolCoreExtensionLoadResult {
  profileId: string
  path: string
  status: SolCoreExtensionLoadStatus
  extensionId?: string
  extensionName?: string
  error?: string
}

interface LoadSolCoreExtensionOptions {
  extensionPath?: string
  sessionFactory?: (partition: string) => SolCoreExtensionSession
  log?: Pick<Console, 'info' | 'warn'>
}

const SOL_CORE_EXTENSION_SURFACES_FILE = 'sol.json'
const SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID = 'sol-core-extension-contentview-bridge'
const loadPromises = new WeakMap<SolCoreExtensionSession, Promise<SolCoreExtensionLoadResult>>()
const bridgePreloadSessions = new WeakSet<SolCoreExtensionSession>()

const SOL_CORE_EXTENSION_BRIDGE_PRELOAD_FILE = 'sol-core-contentview-preload.js'
const SOL_CORE_EXTENSION_ID_PLACEHOLDER = '__SOL_CORE_EXTENSION_ID__'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveSolCoreExtensionPath(appPath = app.getAppPath()): string {
  return resolveSolCoreExtensionPathFromAppPath(appPath)
}

export function readSolCoreExtensionSurfaceManifest(
  extensionPath = resolveSolCoreExtensionPath(),
): SolExtensionSurfaceManifest | null {
  try {
    const raw = readFileSync(resolve(extensionPath, SOL_CORE_EXTENSION_SURFACES_FILE), 'utf8')
    return parseSolExtensionSurfaceManifest(JSON.parse(raw))
  } catch {
    return null
  }
}

export function resolveSolCoreExtensionSurfaceUrl(
  extensionId: string,
  surfaceName: string,
  options: BuildSolExtensionSurfaceUrlOptions = {},
  extensionPath = resolveSolCoreExtensionPath(),
): string | null {
  const manifest = readSolCoreExtensionSurfaceManifest(extensionPath)
  if (!manifest) return null
  return buildSolExtensionSurfaceUrl(extensionId, manifest, surfaceName, options)
}

function readSolCoreExtensionBridgePreloadSource(extensionPath: string): string {
  return readFileSync(
    resolve(extensionPath, SOL_CORE_EXTENSION_BRIDGE_PRELOAD_FILE),
    'utf8',
  ).replaceAll(SOL_CORE_EXTENSION_ID_PLACEHOLDER, SOL_CORE_EXTENSION_ID)
}

function registerSolCoreExtensionContentViewBridge(
  browserSession: SolCoreExtensionSession,
  extensionPath: string,
): { success: true } | { success: false; error: string } {
  if (bridgePreloadSessions.has(browserSession)) return { success: true }
  if (typeof browserSession.registerPreloadScript !== 'function') {
    return {
      success: false,
      error: 'session.registerPreloadScript is unavailable',
    }
  }

  let preloadSource: string
  try {
    preloadSource = readSolCoreExtensionBridgePreloadSource(extensionPath)
  } catch (error) {
    return {
      success: false,
      error: `built-in Radius core extension bridge preload is missing: ${errorMessage(error)}`,
    }
  }

  const existing = browserSession.getPreloadScripts?.().some((script) =>
    script.id === SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID
  )
  if (!existing) {
    browserSession.registerPreloadScript({
      id: SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID,
      type: 'frame',
      code: preloadSource,
      allowedSchemes: ['chrome-extension'],
    })
  }
  bridgePreloadSessions.add(browserSession)
  return { success: true }
}

function serializeResult(
  profileId: string,
  path: string,
  status: SolCoreExtensionLoadStatus,
  extension?: Extension,
  error?: unknown,
): SolCoreExtensionLoadResult {
  return {
    profileId,
    path,
    status,
    ...(extension?.id ? { extensionId: extension.id } : {}),
    ...(extension?.name ? { extensionName: extension.name } : {}),
    ...(error ? { error: errorMessage(error) } : {}),
  }
}

function findLoadedSolCoreExtension(
  extensions: SolCoreExtensionSession['extensions'],
  extensionPath: string,
): Extension | null {
  const allExtensions = extensions?.getAllExtensions?.() ?? []
  return allExtensions.find((extension) =>
    extension.id === SOL_CORE_EXTENSION_ID ||
    resolve(extension.path) === extensionPath,
  ) ?? null
}

async function loadSolCoreExtension(
  profile: BrowserShellProfileRecord,
  browserSession: SolCoreExtensionSession,
  extensionPath: string,
): Promise<SolCoreExtensionLoadResult> {
  if (!profileAllowsExtensionAccess(profile)) {
    return serializeResult(profile.id, extensionPath, 'skipped')
  }

  if (!existsSync(extensionPath)) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      'built-in Radius core extension is missing; run `pnpm build:sol-core-extension`',
    )
  }

  const extensions = browserSession.extensions
  if (!extensions?.loadExtension) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      'session.extensions.loadExtension is unavailable',
    )
  }

  const bridgeResult = registerSolCoreExtensionContentViewBridge(browserSession, extensionPath)
  if (!bridgeResult.success) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      bridgeResult.error,
    )
  }

  const existing = findLoadedSolCoreExtension(extensions, extensionPath)
  if (existing) {
    return serializeResult(profile.id, extensionPath, 'already-loaded', existing)
  }

  try {
    const extension = await extensions.loadExtension(extensionPath, {
      allowFileAccess: true,
      allowTemporarySession: true,
    })
    return serializeResult(profile.id, extensionPath, 'loaded', extension)
  } catch (error) {
    return serializeResult(profile.id, extensionPath, 'failed', undefined, error)
  }
}

export async function loadSolCoreExtensionForProfile(
  profile: BrowserShellProfileRecord,
  options: LoadSolCoreExtensionOptions = {},
): Promise<SolCoreExtensionLoadResult> {
  const extensionPath = resolve(options.extensionPath ?? resolveSolCoreExtensionPath())
  const browserSession = options.sessionFactory?.(profile.partition) ??
    (session.fromPartition(profile.partition) as SolCoreExtensionSession)

  const existingPromise = loadPromises.get(browserSession)
  if (existingPromise) return existingPromise

  const promise = loadSolCoreExtension(profile, browserSession, extensionPath)
  loadPromises.set(browserSession, promise)
  const result = await promise
  if (result.status === 'failed' || result.status === 'skipped') {
    loadPromises.delete(browserSession)
  }
  const log = options.log ?? console
  if (result.status === 'loaded' || result.status === 'already-loaded') {
    log.info('[browser-shell:sol-core-extension] loaded built-in extension', {
      profileId: result.profileId,
      path: result.path,
      extensionId: result.extensionId,
      extensionName: result.extensionName,
      status: result.status,
    })
  } else if (result.status === 'failed') {
    log.warn('[browser-shell:sol-core-extension] failed to load built-in extension', {
      profileId: result.profileId,
      path: result.path,
      error: result.error,
    })
  }
  return result
}

export async function loadSolCoreExtensionForProfiles(
  profiles: readonly BrowserShellProfileRecord[],
  options: LoadSolCoreExtensionOptions = {},
): Promise<SolCoreExtensionLoadResult[]> {
  const results: SolCoreExtensionLoadResult[] = []
  for (const profile of profiles) {
    results.push(await loadSolCoreExtensionForProfile(profile, options))
  }
  return results
}
