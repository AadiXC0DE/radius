import surfacesConfig from './surfaces.json'

export const SOL_CORE_EXTENSION_NAME = surfacesConfig.extension.name
export const SOL_CORE_EXTENSION_ID = surfacesConfig.extension.id
export const SOL_CORE_EXTENSION_PUBLIC_KEY = surfacesConfig.extension.publicKey
export const SOL_CORE_EXTENSION_KIND = surfacesConfig.extension.kind

export type SolSurfacePlacement = 'newtab' | 'tab' | 'split' | 'dock' | 'popout'

export type SolSurfaceRestoreBehavior = 'replaceable' | 'restorable'

export interface SolCoreSurfaceDefinition {
  name: string
  sourcePage?: string
  path: string
  title: string
  placements: SolSurfacePlacement[]
  restore: SolSurfaceRestoreBehavior
  requiredPermissions: string[]
  webUiResource?: {
    enabled?: boolean
    patterns?: string[]
  }
}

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

export const SOL_CORE_SURFACES: readonly SolCoreSurfaceDefinition[] =
  surfacesConfig.surfaces.map((surface) => ({
    ...surface,
    placements: surface.placements as SolSurfacePlacement[],
    restore: surface.restore as SolSurfaceRestoreBehavior,
  }))

export const SOL_CORE_SURFACE_PATHS = Object.freeze(
  Object.fromEntries(SOL_CORE_SURFACES.map((surface) => [surface.name, surface.path])),
) as Readonly<Record<SolCoreSurfaceName, string>>

export type SolCoreSurfaceName = typeof surfacesConfig.surfaces[number]['name']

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

export function createSolCoreSurfaceManifest(): SolExtensionSurfaceManifest {
  return {
    schemaVersion: 1,
    extension: {
      kind: 'first-party-sol-core',
    },
    surfaces: Object.fromEntries(SOL_CORE_SURFACES.map((surface) => [
      surface.name,
      {
        path: surface.path,
        title: surface.title,
        placements: surface.placements,
        restore: surface.restore,
        requiredPermissions: surface.requiredPermissions,
      },
    ])),
    permissions: [...surfacesConfig.permissions],
  }
}
