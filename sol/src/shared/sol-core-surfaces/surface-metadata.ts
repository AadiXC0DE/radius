import {
  SOL_CORE_EXTENSION_ID,
  type SolCoreSurfaceName,
} from './manifest'
import { parseSolCoreExtensionSurfaceUrl } from './urls'

export const SOL_CORE_SURFACE_METADATA_KEY = 'coreSurface'

export interface SolCoreSurfaceInstance {
  schemaVersion: 1
  extensionId: string
  surfaceName: SolCoreSurfaceName
  url: string
}

export type SolCoreSurfaceIdentity = SolCoreSurfaceInstance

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

export function createSolCoreSurfaceInstanceFromUrl(
  rawUrl: string | undefined | null,
): SolCoreSurfaceInstance | null {
  const parsed = parseSolCoreExtensionSurfaceUrl(rawUrl)
  if (!parsed) return null
  return {
    schemaVersion: 1,
    extensionId: parsed.extensionId,
    surfaceName: parsed.surfaceName,
    url: parsed.url.toString(),
  }
}

export function readSolCoreSurfaceInstanceFromMetadata(metadata: unknown): SolCoreSurfaceInstance | null {
  const sol = recordValue(recordValue(metadata)?.sol)
  const coreSurface = sol?.[SOL_CORE_SURFACE_METADATA_KEY]
  const record = recordValue(coreSurface)
  if (!record) return null
  if (record.schemaVersion !== 1) return null
  if (record.extensionId !== SOL_CORE_EXTENSION_ID) return null
  const urlInstance = createSolCoreSurfaceInstanceFromUrl(typeof record.url === 'string' ? record.url : null)
  if (!urlInstance) return null
  if (urlInstance.surfaceName !== record.surfaceName) return null
  return urlInstance
}

export function metadataWithSolCoreSurfaceInstance(
  metadata: unknown,
  rawUrl: string | undefined | null,
): unknown | undefined {
  const instance = createSolCoreSurfaceInstanceFromUrl(rawUrl)
  const solRecord = recordValue(recordValue(metadata)?.sol)
  const existingCoreSurface = solRecord?.[SOL_CORE_SURFACE_METADATA_KEY]
  if (!instance && !existingCoreSurface) return metadata === undefined ? undefined : metadata

  const cloned = cloneJsonValue(metadata)
  const clonedRecord = recordValue(cloned)
  const base = clonedRecord ? { ...clonedRecord } : {}
  const existingSol = recordValue(base.sol)
  const sol = existingSol ? { ...existingSol } : {}

  if (instance) {
    sol[SOL_CORE_SURFACE_METADATA_KEY] = instance
  } else {
    delete sol[SOL_CORE_SURFACE_METADATA_KEY]
  }

  if (Object.keys(sol).length > 0) {
    base.sol = sol
  } else {
    delete base.sol
  }

  return Object.keys(base).length > 0 ? base : undefined
}

export const solCoreSurfaceIdentityFromUrl = createSolCoreSurfaceInstanceFromUrl
export const readSolCoreSurfaceIdentityFromMetadata = readSolCoreSurfaceInstanceFromMetadata
export const metadataWithSolCoreSurfaceIdentity = metadataWithSolCoreSurfaceInstance
