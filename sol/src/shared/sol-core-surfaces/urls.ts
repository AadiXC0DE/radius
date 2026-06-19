import {
  SOL_CORE_EXTENSION_ID,
  SOL_CORE_SURFACE_PATHS,
  createSolCoreSurfaceManifest,
  parseSolExtensionSurfaceManifest,
  type SolCoreSurfaceName,
  type SolExtensionSurfaceManifest,
} from './manifest'

export interface BuildSolExtensionSurfaceUrlOptions {
  query?: URLSearchParams | Record<string, string | number | boolean | null | undefined>
  hash?: string
}

export interface ParsedSolCoreExtensionSurfaceUrl {
  extensionId: string
  surfaceName: SolCoreSurfaceName
  url: URL
}

function normalizeSurfacePath(path: string): string {
  return path.replace(/^\/+/u, '')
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
    createSolCoreSurfaceManifest(),
    surfaceName,
    options,
  )
}

export {
  parseSolExtensionSurfaceManifest,
  type SolCoreSurfaceName,
  type SolExtensionSurfaceManifest,
}
