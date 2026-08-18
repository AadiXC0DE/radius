import {
  RADIUS_CORE_EXTENSION_ID,
  type RadiusCoreSurfaceName,
} from './manifest'
import { parseRadiusCoreSurfaceUrl } from './urls'

export const RADIUS_CORE_SURFACE_METADATA_KEY = 'coreSurface'

export interface RadiusCoreSurfaceInstance {
  schemaVersion: 1
  extensionId: string
  surfaceName: RadiusCoreSurfaceName
  url: string
}

export type RadiusCoreSurfaceIdentity = RadiusCoreSurfaceInstance

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function cloneJsonValue(value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as unknown
  } catch {
    return undefined
  }
}

export function createRadiusCoreSurfaceInstanceFromUrl(
  rawUrl: string | undefined | null,
): RadiusCoreSurfaceInstance | null {
  const parsed = parseRadiusCoreSurfaceUrl(rawUrl)
  if (!parsed) return null
  return {
    schemaVersion: 1,
    extensionId: parsed.extensionId,
    surfaceName: parsed.surfaceName,
    url: parsed.url.toString(),
  }
}

export function readRadiusCoreSurfaceInstanceFromMetadata(metadata: unknown): RadiusCoreSurfaceInstance | null {
  const radius = recordValue(recordValue(metadata)?.radius)
  const coreSurface = radius?.[RADIUS_CORE_SURFACE_METADATA_KEY]
  const record = recordValue(coreSurface)
  if (!record) return null
  if (record.schemaVersion !== 1) return null
  if (record.extensionId !== RADIUS_CORE_EXTENSION_ID) return null
  const urlInstance = createRadiusCoreSurfaceInstanceFromUrl(typeof record.url === 'string' ? record.url : null)
  if (!urlInstance) return null
  if (urlInstance.surfaceName !== record.surfaceName) return null
  return urlInstance
}

export function metadataWithRadiusCoreSurfaceInstance(
  metadata: unknown,
  rawUrl: string | undefined | null,
): unknown | undefined {
  const instance = createRadiusCoreSurfaceInstanceFromUrl(rawUrl)
  const radiusRecord = recordValue(recordValue(metadata)?.radius)
  const existingCoreSurface = radiusRecord?.[RADIUS_CORE_SURFACE_METADATA_KEY]
  if (!instance && !existingCoreSurface) return metadata === undefined ? undefined : metadata

  const cloned = cloneJsonValue(metadata)
  const clonedRecord = recordValue(cloned)
  const base = clonedRecord ? { ...clonedRecord } : {}
  const existingRadius = recordValue(base.radius)
  const radius = existingRadius ? { ...existingRadius } : {}

  if (instance) {
    radius[RADIUS_CORE_SURFACE_METADATA_KEY] = instance
  } else {
    delete radius[RADIUS_CORE_SURFACE_METADATA_KEY]
  }

  if (Object.keys(radius).length > 0) {
    base.radius = radius
  } else {
    delete base.radius
  }

  return Object.keys(base).length > 0 ? base : undefined
}

export const radiusCoreSurfaceIdentityFromUrl = createRadiusCoreSurfaceInstanceFromUrl
export const readRadiusCoreSurfaceIdentityFromMetadata = readRadiusCoreSurfaceInstanceFromMetadata
export const metadataWithRadiusCoreSurfaceIdentity = metadataWithRadiusCoreSurfaceInstance
