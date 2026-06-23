import {
  type BrowserShellNuxPersonalizedStamp,
  type BrowserShellNuxPersonalizedStampFailureReason,
  type BrowserShellNuxPersonalizedStampResult,
  type BrowserShellNuxStampAsset,
} from '@shared/nux/contracts'

const STAMP_LOOKUP_TIMEOUT_MS = 8_000

interface StampLookupAsset {
  url?: unknown
  width?: unknown
  height?: unknown
  variant?: unknown
}

interface StampLookupResponse {
  stamp?: {
    id?: unknown
    displayName?: unknown
    city?: unknown
    country?: unknown
    continent?: unknown
    pair?: {
      color?: StampLookupAsset
      gray?: StampLookupAsset
    }
  }
  error?: unknown
}

export async function getRandomStamp(options: { excludeId?: string } = {}): Promise<BrowserShellNuxPersonalizedStampResult> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) {
    return failure('missing-config', 'Missing MAIN_VITE_INSPECTOR_API_BASE_URL')
  }

  try {
    const response = await fetch(getStampLookupUrl(backendBaseUrl, options), {
      signal: AbortSignal.timeout(STAMP_LOOKUP_TIMEOUT_MS),
    })
    const body = await readLookupResponse(response)

    if (response.status === 404) {
      return failure('not-found', stringFromUnknown(body.error) || 'Stamp not found')
    }

    if (!response.ok) {
      return failure('network-error', `Stamp lookup failed with status ${response.status}`)
    }

    const stamp = normalizeStamp(body)
    if (!stamp) {
      return failure('invalid-response', 'Stamp lookup response was missing a usable stamp')
    }

    return {
      success: true,
      stamp,
    }
  } catch (error) {
    return failure('network-error', error instanceof Error ? error.message : String(error))
  }
}

function getBackendBaseUrl(): string | null {
  const value = import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim()
  return value ? value.replace(/\/$/, '') : null
}

function getStampLookupUrl(backendBaseUrl: string, options: { excludeId?: string }): string {
  const url = new URL('/api/stamps/random', `${backendBaseUrl}/`)
  url.searchParams.set('variant', 'both')
  if (options.excludeId) url.searchParams.set('excludeId', options.excludeId)

  return url.toString()
}

async function readLookupResponse(response: Response): Promise<StampLookupResponse> {
  try {
    return await response.json() as StampLookupResponse
  } catch {
    return {}
  }
}

function normalizeStamp(response: StampLookupResponse): BrowserShellNuxPersonalizedStamp | null {
  const stamp = response.stamp
  if (!stamp) return null

  const colorAsset = isStampAsset(stamp.pair?.color) ? stamp.pair.color : undefined
  const grayAsset = isStampAsset(stamp.pair?.gray) ? stamp.pair.gray : undefined
  const asset = colorAsset ?? grayAsset
  if (!asset) return null
  if (
    typeof stamp.id !== 'string'
    || typeof stamp.displayName !== 'string'
    || typeof stamp.city !== 'string'
    || typeof stamp.country !== 'string'
    || typeof stamp.continent !== 'string'
  ) {
    return null
  }

  return {
    id: stamp.id,
    displayName: stamp.displayName,
    city: stamp.city,
    country: stamp.country,
    continent: stamp.continent,
    asset,
    ...(grayAsset ? { grayAsset } : {}),
    ...(colorAsset ? { colorAsset } : {}),
  }
}

function isStampAsset(asset: StampLookupAsset | undefined): asset is BrowserShellNuxStampAsset {
  return Boolean(
    asset
      && (asset.variant === 'color' || asset.variant === 'gray')
      && typeof asset.url === 'string'
      && typeof asset.width === 'number'
      && typeof asset.height === 'number',
  )
}

function failure(
  reason: BrowserShellNuxPersonalizedStampFailureReason,
  error: string,
): BrowserShellNuxPersonalizedStampResult {
  return {
    success: false,
    reason,
    error,
  }
}

function stringFromUnknown(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
