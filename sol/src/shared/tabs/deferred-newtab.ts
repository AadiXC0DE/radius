import {
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '../internal-pages/urls.ts'

/**
 * Cmd+T tabs are created natively at about:blank with a
 * `sol.deferredNewtab` metadata stamp naming the newtab URL the tab should
 * eventually load (see the main-process new-tab shortcut path and the
 * renderer burst creates). Projections render the stamped target while the
 * tab is still blank so the sidebar/window chrome show "New Chat" without
 * waiting for the real load.
 *
 * The stamp lives in NATIVE tab metadata, and current-window events echo the
 * browser-side metadata back into renderer handle state on every fold — so a
 * stale stamp must be cleared natively (setMetadata) or it resurrects.
 */
export const DEFERRED_NEWTAB_PLACEHOLDER_URL = 'about:blank'
export const DEFERRED_NEWTAB_METADATA_KEY = 'deferredNewtab'

export type DeferredNewtabMetadata = {
  schemaVersion: 1
  targetUrl: string
  createdAtMs: number
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function cloneMetadataValue(value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as unknown
  } catch {
    return undefined
  }
}

export function readDeferredNewtabMetadata(metadata: unknown): DeferredNewtabMetadata | null {
  const sol = metadataRecord(metadataRecord(metadata)?.sol)
  const record = metadataRecord(sol?.[DEFERRED_NEWTAB_METADATA_KEY])
  if (!record || record.schemaVersion !== 1) return null
  const targetUrl = typeof record.targetUrl === 'string' ? record.targetUrl.trim() : ''
  if (!targetUrl || targetUrl === DEFERRED_NEWTAB_PLACEHOLDER_URL) return null
  return {
    schemaVersion: 1,
    targetUrl,
    createdAtMs: typeof record.createdAtMs === 'number' ? record.createdAtMs : 0,
  }
}

export function metadataWithDeferredNewtab(
  metadata: unknown,
  targetUrl: string,
  createdAtMs: number,
): unknown | undefined {
  const cloned = cloneMetadataValue(metadata)
  const clonedRecord = metadataRecord(cloned)
  const base = clonedRecord ? { ...clonedRecord } : {}
  const existingSol = metadataRecord(base.sol)
  const sol = existingSol ? { ...existingSol } : {}
  sol[DEFERRED_NEWTAB_METADATA_KEY] = {
    schemaVersion: 1,
    targetUrl,
    createdAtMs,
  } satisfies DeferredNewtabMetadata
  base.sol = sol
  return Object.keys(base).length > 0 ? base : undefined
}

export function metadataWithoutDeferredNewtab(metadata: unknown): unknown | undefined {
  const cloned = cloneMetadataValue(metadata)
  const clonedRecord = metadataRecord(cloned)
  if (!clonedRecord) return undefined
  const base = { ...clonedRecord }
  const existingSol = metadataRecord(base.sol)
  if (!existingSol) return Object.keys(base).length > 0 ? base : undefined
  const sol = { ...existingSol }
  delete sol[DEFERRED_NEWTAB_METADATA_KEY]
  if (Object.keys(sol).length > 0) {
    base.sol = sol
  } else {
    delete base.sol
  }
  return Object.keys(base).length > 0 ? base : undefined
}

/**
 * True while the tab has not committed any real document: no URL yet, the
 * about:blank create placeholder, or a srcdoc placeholder.
 */
export function isDeferredNewtabPlaceholderUrl(rawUrl: string | undefined | null): boolean {
  const normalized = (rawUrl ?? '').trim()
  return normalized === '' ||
    normalized === DEFERRED_NEWTAB_PLACEHOLDER_URL ||
    normalized === 'about:srcdoc'
}

/**
 * Normalizes both alias forms (sol://chat/) and resolved sol-core surface
 * URLs (chrome-extension://…) of the same internal page to one comparable
 * string so target checks hold regardless of which form a reader observed.
 */
function comparableDeferredNewtabUrl(rawUrl: string): string {
  const normalized = rawUrl.trim()
  if (!normalized) return normalized
  return toUserFacingInternalPageUrl(resolveInternalPageAlias(normalized)) || normalized
}

export function deferredNewtabTargetMatchesUrl(
  deferredNewtab: DeferredNewtabMetadata,
  rawUrl: string | undefined | null,
): boolean {
  const normalized = (rawUrl ?? '').trim()
  if (!normalized) return false
  return comparableDeferredNewtabUrl(normalized) ===
    comparableDeferredNewtabUrl(deferredNewtab.targetUrl)
}

/**
 * Guarded read for projections and materialize decisions: the stamp only
 * applies while the tab is still at the create placeholder or already at the
 * stamped target. Once the tab commits any other document (omnibox search,
 * link click, SPA entry, in-place chat route) the stamp is stale and must not
 * mask the live url/title — the projection self-heals even if the native
 * metadata clear has not landed yet.
 */
export function readActiveDeferredNewtabMetadata(
  metadata: unknown,
  rawUrl: string | undefined | null,
): DeferredNewtabMetadata | null {
  const deferredNewtab = readDeferredNewtabMetadata(metadata)
  if (!deferredNewtab) return null
  if (isDeferredNewtabPlaceholderUrl(rawUrl)) return deferredNewtab
  return deferredNewtabTargetMatchesUrl(deferredNewtab, rawUrl) ? deferredNewtab : null
}
