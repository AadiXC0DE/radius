import {
  type BrowserShellNuxPersonalizedStamp,
  type BrowserShellNuxPersonalizedStampFailureReason,
  type BrowserShellNuxPersonalizedStampLocation,
  type BrowserShellNuxPersonalizedStampResult,
  type BrowserShellNuxStampAsset,
} from '@shared/nux/contracts'

const STAMP_LOOKUP_TIMEOUT_MS = 8_000
const DEFAULT_LOCAL_STAMP_LOCATION: BrowserShellNuxPersonalizedStampLocation = {
  city: 'San Francisco',
  country: 'United States',
  continent: 'North America',
}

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
  location?: BrowserShellNuxPersonalizedStampLocation
  error?: unknown
}

export async function getPersonalizedStamp(): Promise<BrowserShellNuxPersonalizedStampResult> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) {
    return failure('missing-config', 'Missing MAIN_VITE_INSPECTOR_API_BASE_URL')
  }

  try {
    const response = await fetch(getStampLookupUrl(backendBaseUrl), {
      signal: AbortSignal.timeout(STAMP_LOOKUP_TIMEOUT_MS),
    })
    const body = await readLookupResponse(response)

    if (response.status === 404) {
      return failure('not-found', stringFromUnknown(body.error) || 'Stamp not found', body.location)
    }

    if (!response.ok) {
      return failure('network-error', `Stamp lookup failed with status ${response.status}`, body.location)
    }

    const stamp = normalizeStamp(body)
    if (!stamp) {
      return failure('invalid-response', 'Stamp lookup response was missing a usable stamp', body.location)
    }

    return {
      success: true,
      stamp,
      location: body.location,
    }
  } catch (error) {
    return failure('network-error', error instanceof Error ? error.message : String(error))
  }
}

function getBackendBaseUrl(): string | null {
  const value = import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim()
  return value ? value.replace(/\/$/, '') : null
}

function getStampLookupUrl(backendBaseUrl: string): string {
  const url = new URL('/api/stamps/lookup/current', `${backendBaseUrl}/`)
  url.searchParams.set('variant', 'color')

  const location = getConfiguredStampLocation() ?? (isLocalBackendUrl(backendBaseUrl) ? DEFAULT_LOCAL_STAMP_LOCATION : null)
  if (location?.city) url.searchParams.set('city', location.city)
  if (location?.country) url.searchParams.set('country', location.country)
  if (location?.continent) url.searchParams.set('continent', location.continent)

  return url.toString()
}

function getConfiguredStampLocation(): BrowserShellNuxPersonalizedStampLocation | null {
  const city = readMainEnv('MAIN_VITE_NUX_STAMP_CITY')
  const country = readMainEnv('MAIN_VITE_NUX_STAMP_COUNTRY')
  const continent = readMainEnv('MAIN_VITE_NUX_STAMP_CONTINENT')
  if (!city && !country && !continent) return null
  return {
    city,
    country,
    continent,
  }
}

function isLocalBackendUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0' || hostname === '[::1]'
  } catch {
    return false
  }
}

function readMainEnv(name: string): string | undefined {
  const importMetaEnv = import.meta.env as Record<string, string | undefined>
  return (importMetaEnv[name] ?? process.env[name])?.trim() || undefined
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

  const asset = stamp.pair?.color ?? stamp.pair?.gray
  if (!isStampAsset(asset)) return null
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
  location?: BrowserShellNuxPersonalizedStampLocation,
): BrowserShellNuxPersonalizedStampResult {
  return {
    success: false,
    reason,
    error,
    location,
  }
}

function stringFromUnknown(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
