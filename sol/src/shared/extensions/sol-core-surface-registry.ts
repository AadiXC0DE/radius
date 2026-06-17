export const SOL_CORE_EXTENSION_NAME = 'Sol Core'
export const SOL_CORE_EXTENSION_ID = 'ipfpagldkkhnhogkiickbhfhealnoimd'

export const SOL_CORE_SURFACE_PATHS = {
  chat: 'pages/chat/index.html',
  terminal: 'pages/terminal/index.html',
  diffs: 'pages/diffs/index.html',
} as const

export type SolCoreSurfaceName = keyof typeof SOL_CORE_SURFACE_PATHS

export type SolSurfacePlacement = 'newtab' | 'tab' | 'split' | 'dock' | 'popout'

export type SolSurfaceRestoreBehavior = 'replaceable' | 'restorable'

export interface SolExtensionSurfaceDeclaration {
  path: string
  title: string
  placements: SolSurfacePlacement[]
  restore: SolSurfaceRestoreBehavior
  requiredPermissions?: string[]
}

export interface SolExtensionSurfaceManifest {
  schemaVersion: 1
  extension: {
    kind: 'first-party-sol-core'
  }
  surfaces: Record<string, SolExtensionSurfaceDeclaration>
  permissions: string[]
}

export interface BuildSolExtensionSurfaceUrlOptions {
  query?: URLSearchParams | Record<string, string | number | boolean | null | undefined>
  hash?: string
}

export interface ParsedSolCoreExtensionSurfaceUrl {
  extensionId: string
  surfaceName: SolCoreSurfaceName
  url: URL
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => readString(entry))
    .filter(Boolean)
}

function readPlacements(value: unknown): SolSurfacePlacement[] {
  const placements = readStringArray(value)
    .filter((placement): placement is SolSurfacePlacement =>
      placement === 'newtab' ||
      placement === 'tab' ||
      placement === 'split' ||
      placement === 'dock' ||
      placement === 'popout',
    )
  return placements.length > 0 ? placements : ['tab']
}

function readRestore(value: unknown): SolSurfaceRestoreBehavior {
  return value === 'replaceable' ? 'replaceable' : 'restorable'
}

function normalizeSurfacePath(path: string): string {
  return path.replace(/^\/+/u, '')
}

export function parseSolExtensionSurfaceManifest(
  value: unknown,
): SolExtensionSurfaceManifest | null {
  if (!isRecord(value)) return null
  if (value.schemaVersion !== 1 && value.schema_version !== 1) return null

  const extension = isRecord(value.extension) ? value.extension : {}
  const kind = readString(extension.kind)
  if (kind !== 'first-party-sol-core') return null

  const rawSurfaces = isRecord(value.surfaces) ? value.surfaces : null
  if (!rawSurfaces) return null

  const surfaces: Record<string, SolExtensionSurfaceDeclaration> = {}
  for (const [surfaceName, rawSurface] of Object.entries(rawSurfaces)) {
    if (!isRecord(rawSurface)) continue
    const name = readString(surfaceName)
    const path = normalizeSurfacePath(readString(rawSurface.path))
    const title = readString(rawSurface.title)
    if (!name || !path || !title) continue
    surfaces[name] = {
      path,
      title,
      placements: readPlacements(rawSurface.placements),
      restore: readRestore(rawSurface.restore),
      requiredPermissions: readStringArray(rawSurface.requiredPermissions),
    }
  }

  if (Object.keys(surfaces).length === 0) return null

  return {
    schemaVersion: 1,
    extension: { kind: 'first-party-sol-core' },
    surfaces,
    permissions: readStringArray(value.permissions),
  }
}

export function buildSolExtensionSurfaceUrl(
  extensionId: string,
  manifest: SolExtensionSurfaceManifest,
  surfaceName: string,
  options: BuildSolExtensionSurfaceUrlOptions = {},
): string | null {
  const normalizedExtensionId = extensionId.trim()
  const surface = manifest.surfaces[surfaceName]
  if (!normalizedExtensionId || !surface) return null

  const url = new URL(
    normalizeSurfacePath(surface.path),
    `chrome-extension://${normalizedExtensionId}/`,
  )

  if (options.query instanceof URLSearchParams) {
    options.query.forEach((value, key) => url.searchParams.set(key, value))
  } else if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value === null || value === undefined) continue
      url.searchParams.set(key, String(value))
    }
  }

  const hash = options.hash?.trim()
  if (hash) {
    url.hash = hash.startsWith('#') ? hash : `#${hash}`
  }

  return url.toString()
}

export function isSolCoreSurfaceName(surfaceName: string): surfaceName is SolCoreSurfaceName {
  return Object.prototype.hasOwnProperty.call(SOL_CORE_SURFACE_PATHS, surfaceName)
}

function normalizeParsedSurfacePath(pathname: string): string {
  return normalizeSurfacePath(pathname).replace(/\/+$/u, '')
}

export function parseSolCoreExtensionSurfaceUrl(
  rawUrl: string | undefined | null,
  extensionId = SOL_CORE_EXTENSION_ID,
): ParsedSolCoreExtensionSurfaceUrl | null {
  const normalizedExtensionId = extensionId.trim()
  if (!rawUrl || !normalizedExtensionId) return null

  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'chrome-extension:' || url.hostname !== normalizedExtensionId) return null
    const requestPath = normalizeParsedSurfacePath(url.pathname)
    for (const [surfaceName, surfacePath] of Object.entries(SOL_CORE_SURFACE_PATHS)) {
      if (requestPath === normalizeParsedSurfacePath(surfacePath)) {
        return {
          extensionId: normalizedExtensionId,
          surfaceName: surfaceName as SolCoreSurfaceName,
          url,
        }
      }
    }
  } catch {
    return null
  }

  return null
}

export function isSolCoreExtensionSurfaceUrl(
  rawUrl: string | undefined | null,
  surfaceName?: SolCoreSurfaceName,
): boolean {
  const parsed = parseSolCoreExtensionSurfaceUrl(rawUrl)
  if (!parsed) return false
  return surfaceName ? parsed.surfaceName === surfaceName : true
}

export function buildSolCoreExtensionSurfaceUrl(
  surfaceName: string,
  options: BuildSolExtensionSurfaceUrlOptions = {},
  extensionId = SOL_CORE_EXTENSION_ID,
): string | null {
  if (!isSolCoreSurfaceName(surfaceName)) return null
  return buildSolExtensionSurfaceUrl(
    extensionId,
    {
      schemaVersion: 1,
      extension: { kind: 'first-party-sol-core' },
      surfaces: {
        [surfaceName]: {
          path: SOL_CORE_SURFACE_PATHS[surfaceName],
          title: surfaceName,
          placements: ['tab'],
          restore: 'restorable',
          requiredPermissions: [],
        },
      },
      permissions: [],
    },
    surfaceName,
    options,
  )
}
