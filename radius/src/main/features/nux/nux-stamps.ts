import {
  type BrowserShellNuxPersonalizedStamp,
  type BrowserShellNuxPersonalizedStampFailureReason,
  type BrowserShellNuxPersonalizedStampResult,
  type BrowserShellNuxStampAsset,
  type BrowserShellNuxStampRarity,
} from '@shared/nux/contracts'

const STAMP_LOOKUP_TIMEOUT_MS = 3_000
const STAMP_WIDTH = 738
const STAMP_HEIGHT = 992

interface BundledStampDefinition {
  id: string
  displayName: string
  rarity: BrowserShellNuxStampRarity
  dropRatePercent: number
}

export const BUNDLED_NUX_STAMP_CATALOG: readonly BundledStampDefinition[] = Object.freeze([
  { id: 'home', displayName: 'Home', rarity: 'common', dropRatePercent: 16 },
  { id: 'geometry', displayName: 'Geometry', rarity: 'common', dropRatePercent: 14 },
  { id: 'science-rules', displayName: 'Science Rules', rarity: 'common', dropRatePercent: 12 },
  { id: 'mrr', displayName: 'MRR', rarity: 'common', dropRatePercent: 11 },
  { id: 'takeoff', displayName: 'Takeoff', rarity: 'uncommon', dropRatePercent: 10 },
  { id: 'saturn', displayName: 'Saturn', rarity: 'uncommon', dropRatePercent: 9 },
  { id: 'andromeda', displayName: 'Andromeda', rarity: 'uncommon', dropRatePercent: 8 },
  { id: 'milky', displayName: 'Milky Way', rarity: 'uncommon', dropRatePercent: 7 },
  { id: 'einstein', displayName: 'Einstein', rarity: 'rare', dropRatePercent: 6 },
  { id: 'blackhole', displayName: 'Black Hole', rarity: 'rare', dropRatePercent: 4 },
  { id: 'pee-stream', displayName: 'Pee Stream', rarity: 'rare', dropRatePercent: 2 },
  { id: 'wormhole', displayName: 'Wormhole', rarity: 'legendary', dropRatePercent: 1 },
])

export const BUNDLED_NUX_STAMP_OWNER_TAGS: readonly string[] = Object.freeze([
  'Worktree Slinger',
  'Contextmaxxer',
  'Likes Pretty Apps',
  'Diff Enjoyer',
  'Patch Whisperer',
  'Tab Wrangler',
  'Pixel Pusher',
  'Terminal Gremlin',
  'Prompt Gardener',
  'Agent Orchestrator',
])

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
    rarity?: unknown
    dropRatePercent?: unknown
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

export function getBundledFallbackStamp(
  resolveAssetPath: (stampId: string, variant: BrowserShellNuxStampAsset['variant']) => string,
  options: { excludeId?: string } = {},
): BrowserShellNuxPersonalizedStamp {
  const excludedId = options.excludeId?.trim().toLowerCase()
  const candidates = BUNDLED_NUX_STAMP_CATALOG.filter((stamp) => stamp.id !== excludedId)
  const totalWeight = candidates.reduce((total, stamp) => total + stamp.dropRatePercent, 0)
  let target = Math.random() * totalWeight
  const definition = candidates.find((stamp) => {
    if (target < stamp.dropRatePercent) return true
    target -= stamp.dropRatePercent
    return false
  }) ?? candidates[candidates.length - 1]

  const colorAsset: BrowserShellNuxStampAsset = {
    variant: 'color',
    url: resolveAssetPath(definition.id, 'color'),
    width: STAMP_WIDTH,
    height: STAMP_HEIGHT,
  }
  const grayAsset: BrowserShellNuxStampAsset = {
    variant: 'gray',
    url: resolveAssetPath(definition.id, 'gray'),
    width: STAMP_WIDTH,
    height: STAMP_HEIGHT,
  }

  return {
    id: definition.id,
    displayName: definition.displayName,
    city: 'Radius',
    country: 'Radius',
    continent: 'Cosmos',
    rarity: definition.rarity,
    dropRatePercent: definition.dropRatePercent,
    asset: colorAsset,
    colorAsset,
    grayAsset,
  }
}

export function getRandomBundledStampOwnerTag(excludeTag?: string): string {
  const normalizedExcludedTag = excludeTag?.trim().toLowerCase()
  const candidates = BUNDLED_NUX_STAMP_OWNER_TAGS.filter(
    (tag) => tag.toLowerCase() !== normalizedExcludedTag,
  )
  return candidates[Math.floor(Math.random() * candidates.length)] ?? BUNDLED_NUX_STAMP_OWNER_TAGS[0] ?? ''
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
    ...(isStampRarity(stamp.rarity) ? { rarity: stamp.rarity } : {}),
    ...(typeof stamp.dropRatePercent === 'number' ? { dropRatePercent: stamp.dropRatePercent } : {}),
    asset,
    ...(grayAsset ? { grayAsset } : {}),
    ...(colorAsset ? { colorAsset } : {}),
  }
}

function isStampRarity(value: unknown): value is BrowserShellNuxStampRarity {
  return value === 'common' || value === 'uncommon' || value === 'rare' || value === 'legendary'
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
