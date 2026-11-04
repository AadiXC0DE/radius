import { mayHaveUrlScheme } from '@shared/radius-core-surfaces/urls'

// Favicons returned by the contentview can be plain http/https URLs (e.g.
// `https://example.com/favicon.ico`). The native tab-switcher overlay only
// renders data URIs. Remote favicon URLs must not be fetched from Radius chrome,
// so URL metadata is resolved through WebContents-scoped cached Chromium
// favicon state when available. Omnibox page rows can also ask Chromium's
// saved favicon database by page URL. The main-process resolver is retained
// only for data URI passthrough and negative-caching remote URLs.

type FaviconCacheEntry = {
  dataUri: string
  pixelWidth: number
  pixelHeight: number
}

const cache = new Map<string, FaviconCacheEntry>()
const inflight = new Map<string, Promise<string | null>>()
const pageInflight = new Map<string, Promise<string | null>>()
const faviconSources = new Map<string, FaviconWebContentsSource>()
const listeners = new Set<() => void>()
let cacheVersion = 0

const DEFAULT_FAVICON_CSS_SIZE = 18
const DEFAULT_DEVICE_PIXEL_RATIO = 2
const MIN_FAVICON_PIXEL_SIZE = 16
const MAX_FAVICON_PIXEL_SIZE = 64
const FAVICON_PIXEL_SIZE_BUCKETS = [16, 32, 48, 64] as const

type NativeFaviconImageResult = {
  faviconUrl?: string | null
  pngData?: Uint8Array | null
  pixelWidth?: number | null
  pixelHeight?: number | null
}

export type FaviconWebContentsSource = {
  readonly id: number
  readonly isDestroyed?: boolean
  getFaviconImage?: (size?: number) => Promise<NativeFaviconImageResult | null>
  getFaviconImageForPageUrl?: (
    pageUrl: string,
    size?: number,
  ) => Promise<NativeFaviconImageResult | null>
  omnibox?: {
    getFaviconForPageUrl?: (
      pageUrl: string,
      size?: number,
    ) => Promise<NativeFaviconImageResult | null>
  }
}

function isImageDataUri(value: string): boolean {
  return /^data:image\/[^;,]+[;,]/i.test(value)
}

// Only http(s) URLs can pass; skip parsing data:/radius:/chrome: favicons.
function mayBeHttpUrl(value: string): boolean {
  return mayHaveUrlScheme(value, 'https') || mayHaveUrlScheme(value, 'http')
}

function isRemoteUrl(value: string): boolean {
  if (!mayBeHttpUrl(value)) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function faviconDataUriDimensions(dataUri: string): {
  pixelWidth: number
  pixelHeight: number
} | null {
  if (/^data:image\/svg\+xml(?:[;,])/i.test(dataUri)) {
    return {
      pixelWidth: MAX_FAVICON_PIXEL_SIZE,
      pixelHeight: MAX_FAVICON_PIXEL_SIZE,
    }
  }

  const pngPrefix = /^data:image\/png;base64,/i.exec(dataUri)
  if (!pngPrefix) return null
  try {
    const payload = dataUri.slice(pngPrefix[0].length)
    const header = atob(payload.slice(0, 64))
    if (header.length < 24) return null
    const signature = [137, 80, 78, 71, 13, 10, 26, 10]
    if (!signature.every((byte, index) => header.charCodeAt(index) === byte)) return null
    if (header.slice(12, 16) !== 'IHDR') return null
    const readUint32 = (offset: number) => (
      (header.charCodeAt(offset) * 0x1000000)
      + (header.charCodeAt(offset + 1) << 16)
      + (header.charCodeAt(offset + 2) << 8)
      + header.charCodeAt(offset + 3)
    )
    const pixelWidth = readUint32(16)
    const pixelHeight = readUint32(20)
    if (pixelWidth <= 0 || pixelHeight <= 0) return null
    return { pixelWidth, pixelHeight }
  } catch {
    return null
  }
}

function pngDataToDataUri(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return null
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return `data:image/png;base64,${btoa(binary)}`
}

function normalizePngData(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) {
    return value.byteLength > 0 ? value : null
  }
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return view.byteLength > 0
      ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
      : null
  }
  return null
}

function normalizePixelDimension(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback
}

function cacheEntryPixelSize(entry: FaviconCacheEntry | undefined): number {
  return entry ? Math.min(entry.pixelWidth, entry.pixelHeight) : 0
}

function normalizeRequestedPixelSize(size: number): number {
  if (!Number.isFinite(size)) return MAX_FAVICON_PIXEL_SIZE
  return Math.min(
    MAX_FAVICON_PIXEL_SIZE,
    Math.max(MIN_FAVICON_PIXEL_SIZE, Math.ceil(size)),
  )
}

export function getPreferredFaviconPixelSize(
  cssSize = DEFAULT_FAVICON_CSS_SIZE,
  devicePixelRatio?: number,
): number {
  const runtimeDevicePixelRatio =
    typeof devicePixelRatio === 'number'
      ? devicePixelRatio
      : typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
        ? window.devicePixelRatio
        : DEFAULT_DEVICE_PIXEL_RATIO
  const requiredSize = normalizeRequestedPixelSize(
    Math.max(1, cssSize) * Math.max(1, runtimeDevicePixelRatio),
  )
  return FAVICON_PIXEL_SIZE_BUCKETS.find((size) => size >= requiredSize) ?? MAX_FAVICON_PIXEL_SIZE
}

function emitCacheChanged(): void {
  cacheVersion += 1
  for (const listener of listeners) {
    listener()
  }
}

function cacheFaviconDataUriForKeys(
  keys: ReadonlyArray<string | undefined | null>,
  dataUri: string,
  pixelWidth: number,
  pixelHeight: number,
): void {
  if (!isImageDataUri(dataUri)) return
  const entry: FaviconCacheEntry = {
    dataUri,
    pixelWidth: normalizePixelDimension(pixelWidth, MIN_FAVICON_PIXEL_SIZE),
    pixelHeight: normalizePixelDimension(pixelHeight, MIN_FAVICON_PIXEL_SIZE),
  }
  const entryPixelSize = cacheEntryPixelSize(entry)
  let changed = false
  for (const key of keys) {
    if (!key) continue
    const existing = cache.get(key)
    const existingPixelSize = cacheEntryPixelSize(existing)
    if (existingPixelSize > entryPixelSize) continue
    if (
      existingPixelSize === entryPixelSize &&
      existing?.dataUri === entry.dataUri
    ) {
      continue
    }
    cache.set(key, entry)
    changed = true
  }
  if (changed) emitCacheChanged()
}

async function resolveFromWebContentsSource(
  rawFavicon: string,
  source: FaviconWebContentsSource,
  size: number,
): Promise<string | null> {
  if (source.isDestroyed) {
    faviconSources.delete(rawFavicon)
    return null
  }

  try {
    const result = typeof source.getFaviconImage === 'function'
      ? await source.getFaviconImage(size)
      : await window.webContents?.getFaviconImageForWebContents?.(
        source.id,
        size,
      )
    const pngData = normalizePngData(result?.pngData)
    if (!pngData) return null
    const dataUri = pngDataToDataUri(pngData)
    if (!dataUri) return null

    cacheFaviconDataUriForKeys(
      [rawFavicon, result?.faviconUrl],
      dataUri,
      normalizePixelDimension(result?.pixelWidth, size),
      normalizePixelDimension(result?.pixelHeight, size),
    )
    return dataUri
  } catch {
    return null
  }
}

async function resolveSavedPageFaviconFromWebContents(
  pageUrl: string,
  source: FaviconWebContentsSource,
  size: number,
  aliases: ReadonlyArray<string | undefined | null>,
): Promise<string | null> {
  if (source.isDestroyed) return null

  try {
    let result: NativeFaviconImageResult | null | undefined
    if (typeof source.getFaviconImageForPageUrl === 'function') {
      result = await source.getFaviconImageForPageUrl(pageUrl, size)
    } else if (typeof source.omnibox?.getFaviconForPageUrl === 'function') {
      result = await source.omnibox.getFaviconForPageUrl(pageUrl, size)
    } else {
      result = await window.webContents?.getFaviconImageForPageUrlForWebContents?.(
        source.id,
        pageUrl,
        size,
      )
    }
    const pngData = normalizePngData(result?.pngData)
    if (!pngData) return null
    const dataUri = pngDataToDataUri(pngData)
    if (!dataUri) return null

    cacheFaviconDataUriForKeys(
      [pageUrl, result?.faviconUrl, ...aliases],
      dataUri,
      normalizePixelDimension(result?.pixelWidth, size),
      normalizePixelDimension(result?.pixelHeight, size),
    )
    return dataUri
  } catch {
    return null
  }
}

export function registerFaviconSourceForWebContents(
  rawFavicon: string | undefined | null,
  webContents: FaviconWebContentsSource | undefined | null,
): void {
  if (!rawFavicon || isImageDataUri(rawFavicon) || !isRemoteUrl(rawFavicon) || !webContents) {
    return
  }
  faviconSources.set(rawFavicon, webContents)
  const preferredPixelSize = getPreferredFaviconPixelSize()
  if (cacheEntryPixelSize(cache.get(rawFavicon)) >= preferredPixelSize) return

  const inflightKey = `${rawFavicon}\u0000${preferredPixelSize}`
  const pending = inflight.get(inflightKey)
  if (pending) {
    void pending.then(() => {
      if (faviconSources.get(rawFavicon) !== webContents) return
      if (cacheEntryPixelSize(cache.get(rawFavicon)) >= preferredPixelSize) return
      void ensureFaviconDataUriInternal(rawFavicon, preferredPixelSize, false)
    })
    return
  }
  void ensureFaviconDataUriInternal(rawFavicon, preferredPixelSize, false)
}

export function getCachedFaviconDataUri(rawFavicon: string | undefined | null): string | undefined {
  if (!rawFavicon) return undefined
  // Page URLs can themselves be data:text/html; saved pixels take precedence
  // over a raw image URL (including SVGs already converted to native PNGs).
  return cache.get(rawFavicon)?.dataUri
    ?? (isImageDataUri(rawFavicon) ? rawFavicon : undefined)
}

/** True when the host preload exposes the favicon resolver (host window only; internal pages lack it). */
export function hasFaviconResolverBridge(): boolean {
  return typeof window.browserShell?.resolveTabSwitcherFavicon === 'function'
}

export function isDirectlyLoadableFavicon(rawFavicon: string | undefined | null): boolean {
  if (!rawFavicon || !mayBeHttpUrl(rawFavicon)) return false
  try {
    const protocol = new URL(rawFavicon).protocol
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

export function getRenderableFaviconSrc(rawFavicon: string | undefined | null): string | undefined {
  const cached = getCachedFaviconDataUri(rawFavicon)
  return cached && isImageDataUri(cached) ? cached : undefined
}

export function getFaviconCacheSnapshot(): number {
  return cacheVersion
}

export function subscribeFaviconCache(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function ensureFaviconDataUriInternal(
  rawFavicon: string | undefined | null,
  requestedSize: number,
  forceRefresh: boolean,
): Promise<string | null> {
  if (!rawFavicon) return Promise.resolve(null)
  const size = normalizeRequestedPixelSize(requestedSize)
  if (isImageDataUri(rawFavicon)) {
    const saved = cache.get(rawFavicon)
    if (saved) return Promise.resolve(saved.dataUri)
    const dimensions = faviconDataUriDimensions(rawFavicon)
    cacheFaviconDataUriForKeys(
      [rawFavicon],
      rawFavicon,
      dimensions?.pixelWidth ?? MIN_FAVICON_PIXEL_SIZE,
      dimensions?.pixelHeight ?? MIN_FAVICON_PIXEL_SIZE,
    )
    return Promise.resolve(rawFavicon)
  }
  const cached = cache.get(rawFavicon)
  if (!forceRefresh && cacheEntryPixelSize(cached) >= size) {
    return Promise.resolve(cached?.dataUri ?? null)
  }

  const inflightKey = `${rawFavicon}\u0000${size}`
  const existing = inflight.get(inflightKey)
  if (existing) {
    // An image-ready notification may overtake an empty native lookup. Wait
    // for that lookup to settle, then read again instead of consuming its
    // stale result as the refresh. Ordinary ensures still share the request.
    return forceRefresh
      ? existing.then(() => ensureFaviconDataUriInternal(rawFavicon, size, true))
      : existing
  }

  const task = (async (): Promise<string | null> => {
    const source = faviconSources.get(rawFavicon)
    if (source) {
      const dataUri = await resolveFromWebContentsSource(rawFavicon, source, size)
      if (dataUri) return dataUri
    }
    if (!hasFaviconResolverBridge()) return null
    return window.browserShell.resolveTabSwitcherFavicon(rawFavicon)
  })()
    .then((dataUri) => {
      const safeDataUri = dataUri && isImageDataUri(dataUri) ? dataUri : null
      if (safeDataUri && cache.get(rawFavicon)?.dataUri !== safeDataUri) {
        const dimensions = faviconDataUriDimensions(safeDataUri)
        cacheFaviconDataUriForKeys(
          [rawFavicon],
          safeDataUri,
          dimensions?.pixelWidth ?? MIN_FAVICON_PIXEL_SIZE,
          dimensions?.pixelHeight ?? MIN_FAVICON_PIXEL_SIZE,
        )
      }
      inflight.delete(inflightKey)
      return cache.get(rawFavicon)?.dataUri ?? safeDataUri
    })
    .catch(() => {
      inflight.delete(inflightKey)
      return cache.get(rawFavicon)?.dataUri ?? null
    })

  inflight.set(inflightKey, task)
  return task
}

export function ensureFaviconDataUri(
  rawFavicon: string | undefined | null,
  size = getPreferredFaviconPixelSize(),
): Promise<string | null> {
  return ensureFaviconDataUriInternal(rawFavicon, size, false)
}

export function refreshFaviconDataUri(
  rawFavicon: string | undefined | null,
  webContents?: FaviconWebContentsSource | null,
  size = getPreferredFaviconPixelSize(),
): Promise<string | null> {
  // Register without starting an ensure: this call itself owns the refresh.
  if (rawFavicon && isRemoteUrl(rawFavicon) && webContents) {
    faviconSources.set(rawFavicon, webContents)
  }
  return ensureFaviconDataUriInternal(rawFavicon, size, true)
}

export function ensureSavedPageFaviconDataUri(
  pageUrl: string | undefined | null,
  webContents: FaviconWebContentsSource | undefined | null,
  size = getPreferredFaviconPixelSize(),
  aliases: ReadonlyArray<string | undefined | null> = [],
): Promise<string | null> {
  if (!pageUrl || !webContents) return Promise.resolve(null)
  const requestedSize = normalizeRequestedPixelSize(size)
  const cached = cache.get(pageUrl)
  if (cacheEntryPixelSize(cached) >= requestedSize && cached) {
    cacheFaviconDataUriForKeys(
      aliases,
      cached.dataUri,
      cached.pixelWidth,
      cached.pixelHeight,
    )
    return Promise.resolve(cached.dataUri)
  }

  const cacheKey = `${pageUrl}\u0000${requestedSize}`
  const existing = pageInflight.get(cacheKey)
  if (existing) {
    return existing.then((dataUri) => {
      const resolved = cache.get(pageUrl)
      if (dataUri && resolved) {
        cacheFaviconDataUriForKeys(
          aliases,
          dataUri,
          resolved.pixelWidth,
          resolved.pixelHeight,
        )
      }
      return dataUri
    })
  }

  const task = resolveSavedPageFaviconFromWebContents(
    pageUrl,
    webContents,
    requestedSize,
    aliases,
  )
    .then((dataUri) => {
      pageInflight.delete(cacheKey)
      return dataUri ?? cache.get(pageUrl)?.dataUri ?? null
    })
    .catch(() => {
      pageInflight.delete(cacheKey)
      return cache.get(pageUrl)?.dataUri ?? null
    })

  pageInflight.set(cacheKey, task)
  return task
}

export function prefetchFavicons(urls: ReadonlyArray<string | undefined | null>): void {
  for (const url of urls) {
    if (url && !isImageDataUri(url)) {
      void ensureFaviconDataUri(url)
    }
  }
}

export function clearFaviconCacheForTest(): void {
  cache.clear()
  inflight.clear()
  pageInflight.clear()
  faviconSources.clear()
  emitCacheChanged()
}
