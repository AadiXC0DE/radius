import {
  isPageTopBarTintEligibleUrl,
  normalizePageThemeColor,
} from './page-topbar-tint.ts'

const MAX_CACHE_ENTRIES = 256

const exactColorCache = new Map<string, string>()
const originColorCache = new Map<string, string>()

function parsedUrl(value: string | null | undefined): URL | null {
  const trimmed = value?.trim()
  if (!trimmed || !isPageTopBarTintEligibleUrl(trimmed)) return null
  try {
    return new URL(trimmed)
  } catch {
    return null
  }
}

function exactCacheKey(url: URL): string {
  url = new URL(url.href)
  url.hash = ''
  return url.href
}

function originCacheKey(url: URL): string | null {
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
}

function touchCacheEntry(cache: Map<string, string>, key: string, color: string): void {
  cache.delete(key)
  cache.set(key, color)
  while (cache.size > MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value
    if (typeof firstKey !== 'string') break
    cache.delete(firstKey)
  }
}

export function rememberPageTopBarTintColor(
  urlValue: string | null | undefined,
  colorValue: string | null | undefined,
): void {
  const url = parsedUrl(urlValue)
  const color = normalizePageThemeColor(colorValue)
  if (!url || !color) return

  touchCacheEntry(exactColorCache, exactCacheKey(url), color)
  const originKey = originCacheKey(url)
  if (originKey) {
    touchCacheEntry(originColorCache, originKey, color)
  }
}

export function getCachedPageTopBarTintColor(urlValue: string | null | undefined): string | null {
  const url = parsedUrl(urlValue)
  if (!url) return null

  const exactKey = exactCacheKey(url)
  const exactColor = exactColorCache.get(exactKey)
  if (exactColor) {
    touchCacheEntry(exactColorCache, exactKey, exactColor)
    return exactColor
  }

  const originKey = originCacheKey(url)
  if (!originKey) return null
  const originColor = originColorCache.get(originKey)
  if (!originColor) return null
  touchCacheEntry(originColorCache, originKey, originColor)
  return originColor
}

export function clearPageTopBarTintColorCacheForTest(): void {
  exactColorCache.clear()
  originColorCache.clear()
}
