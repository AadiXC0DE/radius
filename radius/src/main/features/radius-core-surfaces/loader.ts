import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  app,
  session,
  type Extension,
  type Session,
} from 'electron'

import {
  RADIUS_CORE_EXTENSION_ID,
  buildRadiusExtensionSurfaceUrl,
  parseRadiusExtensionSurfaceManifest,
  type BuildRadiusExtensionSurfaceUrlOptions,
  type RadiusExtensionSurfaceManifest,
} from '@shared/radius-core-surfaces'
import { resolveRadiusCoreExtensionPathFromAppPath } from '@shared/radius-core-surfaces/paths'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'

type RadiusCoreExtensionSession = Session & {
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

export type RadiusCoreExtensionLoadStatus =
  | 'loaded'
  | 'already-loaded'
  | 'skipped'
  | 'failed'

export interface RadiusCoreExtensionLoadResult {
  profileId: string
  path: string
  status: RadiusCoreExtensionLoadStatus
  extensionId?: string
  extensionName?: string
  error?: string
}

interface LoadRadiusCoreExtensionOptions {
  extensionPath?: string
  sessionFactory?: (partition: string) => RadiusCoreExtensionSession
  log?: Pick<Console, 'info' | 'warn'>
}

const RADIUS_CORE_EXTENSION_SURFACES_FILE = 'radius.json'
const RADIUS_CORE_EXTENSION_BRIDGE_PRELOAD_ID = 'radius-core-extension-contentview-bridge'
const loadPromises = new WeakMap<RadiusCoreExtensionSession, Promise<RadiusCoreExtensionLoadResult>>()
const bridgePreloadSessions = new WeakSet<RadiusCoreExtensionSession>()

const RADIUS_CORE_EXTENSION_BRIDGE_PRELOAD_FILE = 'radius-core-contentview-preload.js'
const RADIUS_CORE_EXTENSION_ID_PLACEHOLDER = '__RADIUS_CORE_EXTENSION_ID__'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveRadiusCoreExtensionPath(appPath = app.getAppPath()): string {
  return resolveRadiusCoreExtensionPathFromAppPath(appPath)
}

export function readRadiusCoreExtensionSurfaceManifest(
  extensionPath = resolveRadiusCoreExtensionPath(),
): RadiusExtensionSurfaceManifest | null {
  try {
    const raw = readFileSync(resolve(extensionPath, RADIUS_CORE_EXTENSION_SURFACES_FILE), 'utf8')
    return parseRadiusExtensionSurfaceManifest(JSON.parse(raw))
  } catch {
    return null
  }
}

export function resolveRadiusCoreExtensionSurfaceUrl(
  extensionId: string,
  surfaceName: string,
  options: BuildRadiusExtensionSurfaceUrlOptions = {},
  extensionPath = resolveRadiusCoreExtensionPath(),
): string | null {
  const manifest = readRadiusCoreExtensionSurfaceManifest(extensionPath)
  if (!manifest) return null
  return buildRadiusExtensionSurfaceUrl(extensionId, manifest, surfaceName, options)
}

function readRadiusCoreExtensionBridgePreloadSource(extensionPath: string): string {
  return readFileSync(
    resolve(extensionPath, RADIUS_CORE_EXTENSION_BRIDGE_PRELOAD_FILE),
    'utf8',
  ).replaceAll(RADIUS_CORE_EXTENSION_ID_PLACEHOLDER, RADIUS_CORE_EXTENSION_ID)
}

function registerRadiusCoreExtensionContentViewBridge(
  browserSession: RadiusCoreExtensionSession,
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
    preloadSource = readRadiusCoreExtensionBridgePreloadSource(extensionPath)
  } catch (error) {
    return {
      success: false,
      error: `built-in Radius core extension bridge preload is missing: ${errorMessage(error)}`,
    }
  }

  const existing = browserSession.getPreloadScripts?.().some((script) =>
    script.id === RADIUS_CORE_EXTENSION_BRIDGE_PRELOAD_ID
  )
  if (!existing) {
    browserSession.registerPreloadScript({
      id: RADIUS_CORE_EXTENSION_BRIDGE_PRELOAD_ID,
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
  status: RadiusCoreExtensionLoadStatus,
  extension?: Extension,
  error?: unknown,
): RadiusCoreExtensionLoadResult {
  return {
    profileId,
    path,
    status,
    ...(extension?.id ? { extensionId: extension.id } : {}),
    ...(extension?.name ? { extensionName: extension.name } : {}),
    ...(error ? { error: errorMessage(error) } : {}),
  }
}

function findLoadedRadiusCoreExtension(
  extensions: RadiusCoreExtensionSession['extensions'],
  extensionPath: string,
): Extension | null {
  const allExtensions = extensions?.getAllExtensions?.() ?? []
  return allExtensions.find((extension) =>
    extension.id === RADIUS_CORE_EXTENSION_ID ||
    resolve(extension.path) === extensionPath,
  ) ?? null
}

async function loadRadiusCoreExtension(
  profile: BrowserShellProfileRecord,
  browserSession: RadiusCoreExtensionSession,
  extensionPath: string,
): Promise<RadiusCoreExtensionLoadResult> {
  if (!profileAllowsExtensionAccess(profile)) {
    return serializeResult(profile.id, extensionPath, 'skipped')
  }

  if (!existsSync(extensionPath)) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      'built-in Radius core extension is missing; run `pnpm build:radius-core-extension`',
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

  const bridgeResult = registerRadiusCoreExtensionContentViewBridge(browserSession, extensionPath)
  if (!bridgeResult.success) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      bridgeResult.error,
    )
  }

  const existing = findLoadedRadiusCoreExtension(extensions, extensionPath)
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

export async function loadRadiusCoreExtensionForProfile(
  profile: BrowserShellProfileRecord,
  options: LoadRadiusCoreExtensionOptions = {},
): Promise<RadiusCoreExtensionLoadResult> {
  const extensionPath = resolve(options.extensionPath ?? resolveRadiusCoreExtensionPath())
  const browserSession = options.sessionFactory?.(profile.partition) ??
    (session.fromPartition(profile.partition) as RadiusCoreExtensionSession)

  const existingPromise = loadPromises.get(browserSession)
  if (existingPromise) return existingPromise

  const promise = loadRadiusCoreExtension(profile, browserSession, extensionPath)
  loadPromises.set(browserSession, promise)
  const result = await promise
  if (result.status === 'failed' || result.status === 'skipped') {
    loadPromises.delete(browserSession)
  }
  const log = options.log ?? console
  if (result.status === 'loaded' || result.status === 'already-loaded') {
    log.info('[browser-shell:radius-core-extension] loaded built-in extension', {
      profileId: result.profileId,
      path: result.path,
      extensionId: result.extensionId,
      extensionName: result.extensionName,
      status: result.status,
    })
  } else if (result.status === 'failed') {
    log.warn('[browser-shell:radius-core-extension] failed to load built-in extension', {
      profileId: result.profileId,
      path: result.path,
      error: result.error,
    })
  }
  return result
}

export async function loadRadiusCoreExtensionForProfiles(
  profiles: readonly BrowserShellProfileRecord[],
  options: LoadRadiusCoreExtensionOptions = {},
): Promise<RadiusCoreExtensionLoadResult[]> {
  const results: RadiusCoreExtensionLoadResult[] = []
  for (const profile of profiles) {
    results.push(await loadRadiusCoreExtensionForProfile(profile, options))
  }
  return results
}
