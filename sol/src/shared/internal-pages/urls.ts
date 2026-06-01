export const NEWTAB_URL = 'browser-shell://chat/'
export const LEGACY_NEWTAB_URL = 'browser-shell://newtab/'
export const CHROME_NEWTAB_URL = 'chrome://newtab'
export const CHROME_NEW_TAB_PAGE_URL = 'chrome://new-tab-page'
export const DOWNLOADS_URL = 'browser-shell://downloads'
export const CHROME_DOWNLOADS_URL = 'chrome://downloads'
export const CHROME_PRINT_URL = 'chrome://print'

function isRootPath(url: URL): boolean {
  return url.pathname === '/' || url.pathname === ''
}

function isBrowserShellNewtabRoute(url: URL): boolean {
  if (url.protocol !== 'browser-shell:' || !isRootPath(url)) return false
  if (url.hostname === 'newtab') return true
  return url.hostname === 'chat' && !url.searchParams.has('id')
}

function isChromeNewtabAliasRoute(url: URL): boolean {
  return url.protocol === 'chrome:' &&
    (url.hostname === 'newtab' || url.hostname === 'new-tab-page') &&
    isRootPath(url)
}

export function isNewtabUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false

  try {
    const url = new URL(rawUrl)
    return isBrowserShellNewtabRoute(url) || isChromeNewtabAliasRoute(url)
  } catch {
    return false
  }
}

export function isDownloadsUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false

  try {
    const url = new URL(rawUrl)
    if (url.protocol === 'browser-shell:') {
      return url.hostname === 'downloads' && (url.pathname === '/' || url.pathname === '')
    }
    if (url.protocol === 'chrome:') {
      return url.hostname === 'downloads' && (url.pathname === '/' || url.pathname === '')
    }
    return false
  } catch {
    return false
  }
}

export function isPrintPreviewUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false

  try {
    const url = new URL(rawUrl)
    return url.protocol === 'chrome:' &&
      url.hostname === 'print' &&
      (url.pathname === '/' || url.pathname === '')
  } catch {
    return false
  }
}

export function resolveInternalPageAlias(rawUrl: string): string {
  const input = rawUrl.trim()
  if (!input) return input

  try {
    const url = new URL(input)
    if (isChromeNewtabAliasRoute(url) || isBrowserShellNewtabRoute(url)) {
      return `${NEWTAB_URL}${url.search}${url.hash}`
    }
  } catch {
    // Preserve non-URL values.
  }

  return input
}

export function isExtensionNewtabOverrideUrl(rawUrl: string | undefined | null): boolean {
  const input = (rawUrl ?? '').trim()
  if (!input) return false

  try {
    const url = new URL(input)
    return url.protocol === 'chrome-extension:' &&
      url.hostname.length > 0 &&
      url.pathname !== '/'
  } catch {
    return false
  }
}

export function resolveNewtabLoadTarget(rawUrl: string, fallbackNewtabUrl: string): string {
  if (isNewtabUrl(rawUrl) && isExtensionNewtabOverrideUrl(fallbackNewtabUrl)) {
    return fallbackNewtabUrl.trim()
  }
  return resolveInternalPageAlias(rawUrl)
}

export function toUserFacingInternalPageUrl(rawUrl: string | undefined | null): string {
  const input = (rawUrl ?? '').trim()
  if (!input) return input

  try {
    const url = new URL(input)
    if (url.protocol === 'browser-shell:' &&
      url.hostname === 'downloads' &&
      (url.pathname === '/' || url.pathname === '')
    ) {
      return `${CHROME_DOWNLOADS_URL}${url.search}${url.hash}`
    }
  } catch {
    // Preserve non-URL values.
  }

  return input
}
