import {
  RADIUS_CORE_EXTENSION_ID,
  RADIUS_CORE_SURFACE_PATHS,
  createRadiusCoreSurfaceManifest,
  parseRadiusExtensionSurfaceManifest,
  type RadiusCoreSurfaceName,
  type RadiusExtensionSurfaceManifest,
} from './manifest'

export interface BuildRadiusExtensionSurfaceUrlOptions {
  query?: URLSearchParams | Record<string, string | number | boolean | null | undefined>
  hash?: string
}

export interface ParsedRadiusCoreExtensionSurfaceUrl {
  extensionId: string
  surfaceName: RadiusCoreSurfaceName
  url: URL
}

export interface ParsedRadiusCoreSurfaceUrl {
  kind: 'extension' | 'webui'
  extensionId: string
  surfaceName: RadiusCoreSurfaceName
  url: URL
}

// Characters the WHATWG URL parser ignores before/inside a scheme: leading C0
// controls and spaces, and ASCII tab/newline anywhere.
// eslint-disable-next-line no-control-regex -- C0 controls are what the parser strips.
const URL_PARSER_IGNORED_SCHEME_CHARS = /^[\u0000-\u0020]+|[\t\n\r]/gu

/**
 * Cheap pre-check for `new URL(rawUrl)`: false only when the parsed protocol
 * cannot be `${scheme}:`. Lets surface/chat helpers skip parsing the ordinary
 * web URLs that make up nearly every tab. `scheme` must be lowercase.
 */
export function mayHaveUrlScheme(rawUrl: string, scheme: string): boolean {
  const colon = rawUrl.indexOf(':')
  if (colon < 0) return false
  const head = rawUrl.slice(0, colon)
  if (head.length === scheme.length && head.toLowerCase() === scheme) return true
  return head.replace(URL_PARSER_IGNORED_SCHEME_CHARS, '').toLowerCase() === scheme
}

function normalizeSurfacePath(path: string): string {
  return path.replace(/^\/+/u, '')
}

function applySurfaceUrlOptions(url: URL, options: BuildRadiusExtensionSurfaceUrlOptions): void {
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
}

export function buildRadiusExtensionSurfaceUrl(
  extensionId: string,
  manifest: RadiusExtensionSurfaceManifest,
  surfaceName: string,
  options: BuildRadiusExtensionSurfaceUrlOptions = {},
): string | null {
  const normalizedExtensionId = extensionId.trim()
  const surface = manifest.surfaces[surfaceName]
  if (!normalizedExtensionId || !surface) return null

  const url = new URL(
    normalizeSurfacePath(surface.path),
    `chrome-extension://${normalizedExtensionId}/`,
  )

  applySurfaceUrlOptions(url, options)
  return url.toString()
}

export function isRadiusCoreSurfaceName(surfaceName: string): surfaceName is RadiusCoreSurfaceName {
  return Object.prototype.hasOwnProperty.call(RADIUS_CORE_SURFACE_PATHS, surfaceName)
}

function normalizeParsedSurfacePath(pathname: string): string {
  return normalizeSurfacePath(pathname).replace(/\/+$/u, '')
}

export function parseRadiusCoreExtensionSurfaceUrl(
  rawUrl: string | undefined | null,
  extensionId = RADIUS_CORE_EXTENSION_ID,
): ParsedRadiusCoreExtensionSurfaceUrl | null {
  const normalizedExtensionId = extensionId.trim()
  if (!rawUrl || !normalizedExtensionId || !mayHaveUrlScheme(rawUrl, 'chrome-extension')) return null

  try {
    return radiusCoreExtensionSurfaceForUrl(new URL(rawUrl), normalizedExtensionId)
  } catch {
    return null
  }
}

function radiusCoreExtensionSurfaceForUrl(
  url: URL,
  normalizedExtensionId: string,
): ParsedRadiusCoreExtensionSurfaceUrl | null {
  if (url.protocol !== 'chrome-extension:' || url.hostname !== normalizedExtensionId) return null
  const requestPath = normalizeParsedSurfacePath(url.pathname)
  for (const [surfaceName, surfacePath] of Object.entries(RADIUS_CORE_SURFACE_PATHS)) {
    if (requestPath === normalizeParsedSurfacePath(surfacePath)) {
      return {
        extensionId: normalizedExtensionId,
        surfaceName: surfaceName as RadiusCoreSurfaceName,
        url,
      }
    }
  }
  return null
}

function parseRadiusCoreWebUiSurfaceUrl(rawUrl: string | undefined | null): ParsedRadiusCoreSurfaceUrl | null {
  if (!rawUrl || !mayHaveUrlScheme(rawUrl, 'radius')) return null

  try {
    return radiusCoreWebUiSurfaceForUrl(new URL(rawUrl))
  } catch {
    return null
  }
}

function radiusCoreWebUiSurfaceForUrl(url: URL): ParsedRadiusCoreSurfaceUrl | null {
  if (url.protocol !== 'radius:') return null
  if (!isRadiusCoreSurfaceName(url.hostname)) return null
  if (url.pathname !== '/' && url.pathname !== '') return null
  return {
    kind: 'webui',
    extensionId: RADIUS_CORE_EXTENSION_ID,
    surfaceName: url.hostname,
    url,
  }
}

export function parseRadiusCoreSurfaceUrl(
  rawUrl: string | undefined | null,
  extensionId = RADIUS_CORE_EXTENSION_ID,
): ParsedRadiusCoreSurfaceUrl | null {
  const extensionSurface = parseRadiusCoreExtensionSurfaceUrl(rawUrl, extensionId)
  if (extensionSurface) {
    return {
      kind: 'extension',
      ...extensionSurface,
    }
  }
  return parseRadiusCoreWebUiSurfaceUrl(rawUrl)
}

/**
 * {@link parseRadiusCoreSurfaceUrl} for a URL the caller already parsed, so a
 * helper that needs both the surface and its own protocol checks parses once.
 * The result's `url` is the given object.
 */
export function parseRadiusCoreSurfaceFromUrl(
  url: URL,
  extensionId = RADIUS_CORE_EXTENSION_ID,
): ParsedRadiusCoreSurfaceUrl | null {
  const normalizedExtensionId = extensionId.trim()
  const extensionSurface = normalizedExtensionId
    ? radiusCoreExtensionSurfaceForUrl(url, normalizedExtensionId)
    : null
  if (extensionSurface) {
    return {
      kind: 'extension',
      ...extensionSurface,
    }
  }
  return radiusCoreWebUiSurfaceForUrl(url)
}

export function isRadiusCoreExtensionSurfaceUrl(
  rawUrl: string | undefined | null,
  surfaceName?: RadiusCoreSurfaceName,
): boolean {
  const parsed = parseRadiusCoreExtensionSurfaceUrl(rawUrl)
  if (!parsed) return false
  return surfaceName ? parsed.surfaceName === surfaceName : true
}

export function isRadiusCoreSurfaceUrl(
  rawUrl: string | undefined | null,
  surfaceName?: RadiusCoreSurfaceName,
): boolean {
  const parsed = parseRadiusCoreSurfaceUrl(rawUrl)
  if (!parsed) return false
  return surfaceName ? parsed.surfaceName === surfaceName : true
}

export function buildRadiusCoreSurfaceUrl(
  surfaceName: string,
  options: BuildRadiusExtensionSurfaceUrlOptions = {},
): string | null {
  if (!isRadiusCoreSurfaceName(surfaceName)) return null
  const url = new URL(`radius://${surfaceName}/`)
  applySurfaceUrlOptions(url, options)
  return url.toString()
}

export function buildRadiusCoreExtensionSurfaceUrl(
  surfaceName: string,
  options: BuildRadiusExtensionSurfaceUrlOptions = {},
  extensionId = RADIUS_CORE_EXTENSION_ID,
): string | null {
  if (!isRadiusCoreSurfaceName(surfaceName)) return null
  return buildRadiusExtensionSurfaceUrl(
    extensionId,
    createRadiusCoreSurfaceManifest(),
    surfaceName,
    options,
  )
}

export {
  parseRadiusExtensionSurfaceManifest,
  type RadiusCoreSurfaceName,
  type RadiusExtensionSurfaceManifest,
}
