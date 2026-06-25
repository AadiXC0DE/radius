// Favicons returned by the contentview can be plain http/https URLs (e.g.
// `https://example.com/favicon.ico`). The native tab-switcher overlay only
// renders data URIs. Remote favicon URLs must not be fetched from Sol chrome,
// so URL metadata is resolved through WebContents-scoped cached Chromium
// favicon state when available. Omnibox page rows can also ask Chromium's
// saved favicon database by page URL. The main-process resolver is retained
// only for data URI passthrough and negative-caching remote URLs.

const cache = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()
const pageInflight = new Map<string, Promise<string | null>>()
const faviconSources = new Map<string, FaviconWebContentsSource>()
const listeners = new Set<() => void>()
let cacheVersion = 0

const DEFAULT_FAVICON_SIZE = 32

type NativeFaviconImageResult = {
  faviconUrl?: string | null
  pngData?: Uint8Array | null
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

function isDataUri(value: string): boolean {
  return value.startsWith('data:')
}

function isRemoteUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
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

function emitCacheChanged(): void {
  cacheVersion += 1
  for (const listener of listeners) {
    listener()
  }
}

function cacheFaviconDataUriForKeys(
  keys: ReadonlyArray<string | undefined | null>,
  dataUri: string,
): void {
  if (!isDataUri(dataUri)) return
  let changed = false
  for (const key of keys) {
    if (!key || cache.get(key) === dataUri) continue
    cache.set(key, dataUri)
    changed = true
  }
  if (changed) emitCacheChanged()
}

async function resolveFromWebContentsSource(
  rawFavicon: string,
  source: FaviconWebContentsSource,
): Promise<string | null> {
  if (source.isDestroyed) {
    faviconSources.delete(rawFavicon)
    return null
  }

  try {
    const result = typeof source.getFaviconImage === 'function'
      ? await source.getFaviconImage(DEFAULT_FAVICON_SIZE)
      : await window.webContents?.getFaviconImageForWebContents?.(
        source.id,
        DEFAULT_FAVICON_SIZE,
      )
    const pngData = normalizePngData(result?.pngData)
    if (!pngData) return null
    const dataUri = pngDataToDataUri(pngData)
    if (!dataUri) return null

    cacheFaviconDataUriForKeys([rawFavicon, result?.faviconUrl], dataUri)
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

    cacheFaviconDataUriForKeys([pageUrl, result?.faviconUrl, ...aliases], dataUri)
    return dataUri
  } catch {
    return null
  }
}

export function registerFaviconSourceForWebContents(
  rawFavicon: string | undefined | null,
  webContents: FaviconWebContentsSource | undefined | null,
): void {
  if (!rawFavicon || isDataUri(rawFavicon) || !isRemoteUrl(rawFavicon) || !webContents) {
    return
  }
  faviconSources.set(rawFavicon, webContents)
}

export function getCachedFaviconDataUri(rawFavicon: string | undefined | null): string | undefined {
  if (!rawFavicon) return undefined
  if (isDataUri(rawFavicon)) return rawFavicon
  return cache.get(rawFavicon)
}

export function getRenderableFaviconSrc(rawFavicon: string | undefined | null): string | undefined {
  const cached = getCachedFaviconDataUri(rawFavicon)
  return cached && isDataUri(cached) ? cached : undefined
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

export function ensureFaviconDataUri(
  rawFavicon: string | undefined | null,
): Promise<string | null> {
  if (!rawFavicon) return Promise.resolve(null)
  if (isDataUri(rawFavicon)) {
    cacheFaviconDataUriForKeys([rawFavicon], rawFavicon)
    return Promise.resolve(rawFavicon)
  }
  const cached = cache.get(rawFavicon)
  if (cached) return Promise.resolve(cached)

  const existing = inflight.get(rawFavicon)
  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    const source = faviconSources.get(rawFavicon)
    if (source) {
      const dataUri = await resolveFromWebContentsSource(rawFavicon, source)
      if (dataUri) return dataUri
    }
    return window.browserShell.resolveTabSwitcherFavicon(rawFavicon)
  })()
    .then((dataUri) => {
      const safeDataUri = dataUri && isDataUri(dataUri) ? dataUri : null
      if (safeDataUri) {
        cacheFaviconDataUriForKeys([rawFavicon], safeDataUri)
      }
      inflight.delete(rawFavicon)
      return safeDataUri
    })
    .catch(() => {
      inflight.delete(rawFavicon)
      return null
    })

  inflight.set(rawFavicon, task)
  return task
}

export function ensureSavedPageFaviconDataUri(
  pageUrl: string | undefined | null,
  webContents: FaviconWebContentsSource | undefined | null,
  size = DEFAULT_FAVICON_SIZE,
  aliases: ReadonlyArray<string | undefined | null> = [],
): Promise<string | null> {
  if (!pageUrl || !webContents) return Promise.resolve(null)
  const cached = cache.get(pageUrl)
  if (cached) {
    cacheFaviconDataUriForKeys(aliases, cached)
    return Promise.resolve(cached)
  }

  const cacheKey = `${pageUrl}\u0000${size}`
  const existing = pageInflight.get(cacheKey)
  if (existing) {
    return existing.then((dataUri) => {
      if (dataUri) cacheFaviconDataUriForKeys(aliases, dataUri)
      return dataUri
    })
  }

  const task = resolveSavedPageFaviconFromWebContents(pageUrl, webContents, size, aliases)
    .then((dataUri) => {
      if (dataUri) cacheFaviconDataUriForKeys([pageUrl, ...aliases], dataUri)
      pageInflight.delete(cacheKey)
      return dataUri
    })
    .catch(() => {
      pageInflight.delete(cacheKey)
      return null
    })

  pageInflight.set(cacheKey, task)
  return task
}

export function prefetchFavicons(urls: ReadonlyArray<string | undefined | null>): void {
  for (const url of urls) {
    if (url && !isDataUri(url) && !cache.has(url) && !inflight.has(url)) {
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
