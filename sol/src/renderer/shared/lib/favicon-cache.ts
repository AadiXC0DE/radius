// Favicons returned by the contentview can be plain http/https URLs (e.g.
// `https://example.com/favicon.ico`). Renderer chrome must only render data
// URIs from this cache. The main process intentionally refuses to fetch remote
// favicons so Sol does not send a second non-page request to protected tab
// origins.

const cache = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()

function isDataUri(value: string): boolean {
  return value.startsWith('data:')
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

export function ensureFaviconDataUri(
  rawFavicon: string | undefined | null,
): Promise<string | null> {
  if (!rawFavicon) return Promise.resolve(null)
  if (isDataUri(rawFavicon)) {
    cache.set(rawFavicon, rawFavicon)
    return Promise.resolve(rawFavicon)
  }
  const cached = cache.get(rawFavicon)
  if (cached) return Promise.resolve(cached)

  const existing = inflight.get(rawFavicon)
  if (existing) return existing

  const task = window.browserShell
    .resolveTabSwitcherFavicon(rawFavicon)
    .then((dataUri) => {
      const safeDataUri = dataUri && isDataUri(dataUri) ? dataUri : null
      if (safeDataUri) {
        cache.set(rawFavicon, safeDataUri)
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

export function prefetchFavicons(urls: ReadonlyArray<string | undefined | null>): void {
  for (const url of urls) {
    if (url && !isDataUri(url) && !cache.has(url) && !inflight.has(url)) {
      void ensureFaviconDataUri(url)
    }
  }
}
