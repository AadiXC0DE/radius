export const SOL_INTERNAL_PAGE_SCHEME = 'sol'
export const LEGACY_BROWSER_SHELL_SCHEME = 'browser-shell'
export const SOL_URL_PREFIX = `${SOL_INTERNAL_PAGE_SCHEME}://`
export const LEGACY_BROWSER_SHELL_URL_PREFIX = `${LEGACY_BROWSER_SHELL_SCHEME}://`
export const CHROME_URL_PREFIX = 'chrome://'

export const NEWTAB_URL = 'sol://chat/'
export const LEGACY_NEWTAB_URL = 'sol://newtab/'
export const TERMINAL_URL = 'sol://terminal/'
export const EDITING_EVENTS_URL = 'sol://editing-events'
export const CHROME_NEWTAB_URL = 'chrome://newtab'
export const CHROME_NEW_TAB_PAGE_URL = 'chrome://new-tab-page'
export const DOWNLOADS_URL = 'sol://downloads'
export const CHROME_DOWNLOADS_URL = 'chrome://downloads'
export const CHROME_HISTORY_URL = 'chrome://history'
export const CHROME_PRINT_URL = 'chrome://print'

const SOL_INTERNAL_PAGE_HOSTS = new Set([
  'chat',
  'downloads',
  'editing-events',
  'newtab',
  'tab-tearout-debug',
  'terminal',
])

export interface TerminalPopoutPageUrlPayload {
  scopeId: string
  conversationId: string
  terminalInstanceId: string
  projectPath?: string | null
  projectLabel?: string | null
  allowHomeDirectory?: boolean
}

function isRootPath(url: URL): boolean {
  return url.pathname === '/' || url.pathname === ''
}

function isSolInternalPageProtocol(url: URL): boolean {
  return url.protocol === `${SOL_INTERNAL_PAGE_SCHEME}:` ||
    url.protocol === `${LEGACY_BROWSER_SHELL_SCHEME}:`
}

function isSolInternalPageHost(url: URL): boolean {
  return SOL_INTERNAL_PAGE_HOSTS.has(url.hostname)
}

function isSolNewtabRoute(url: URL): boolean {
  if (!isSolInternalPageProtocol(url) || !isRootPath(url)) return false
  if (url.hostname === 'newtab' || url.hostname === 'new-tab-page') return true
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
    return isSolNewtabRoute(url) || isChromeNewtabAliasRoute(url)
  } catch {
    return false
  }
}

export function isDownloadsUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false

  try {
    const url = new URL(rawUrl)
    if (isSolInternalPageProtocol(url)) {
      return isDownloadsInternalPageUrl(url)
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
    return (url.protocol === 'chrome:' || url.protocol === `${SOL_INTERNAL_PAGE_SCHEME}:`) &&
      url.hostname === 'print' &&
      (url.pathname === '/' || url.pathname === '')
  } catch {
    return false
  }
}

export function buildTerminalPopoutPageUrl(payload: TerminalPopoutPageUrlPayload): string {
  const url = new URL(TERMINAL_URL)
  url.searchParams.set('scopeId', payload.scopeId)
  url.searchParams.set('conversationId', payload.conversationId)
  url.searchParams.set('terminalInstanceId', payload.terminalInstanceId)
  const projectPath = payload.projectPath?.trim()
  if (projectPath) url.searchParams.set('projectPath', projectPath)
  const projectLabel = payload.projectLabel?.trim()
  if (projectLabel) url.searchParams.set('projectLabel', projectLabel)
  if (payload.allowHomeDirectory) url.searchParams.set('allowHomeDirectory', '1')
  return url.toString()
}

export function parseTerminalPopoutPageUrl(
  rawUrl: string | undefined | null,
): TerminalPopoutPageUrlPayload | null {
  if (!rawUrl) return null
  try {
    const url = new URL(rawUrl)
    if (!isSolInternalPageProtocol(url) || url.hostname !== 'terminal') return null
    if (!isRootPath(url)) return null

    const scopeId = url.searchParams.get('scopeId')?.trim()
    const conversationId = url.searchParams.get('conversationId')?.trim()
    const terminalInstanceId = url.searchParams.get('terminalInstanceId')?.trim()
    if (!scopeId || !conversationId || !terminalInstanceId) return null

    return {
      scopeId,
      conversationId,
      terminalInstanceId,
      projectPath: url.searchParams.get('projectPath')?.trim() || null,
      projectLabel: url.searchParams.get('projectLabel')?.trim() || null,
      allowHomeDirectory: url.searchParams.get('allowHomeDirectory') === '1',
    }
  } catch {
    return null
  }
}

function urlSuffix(url: URL): string {
  return `${url.pathname}${url.search}${url.hash}`
}

function solUrlFor(url: URL): string {
  return `${SOL_URL_PREFIX}${url.host}${urlSuffix(url)}`
}

function chromeUrlFor(url: URL): string {
  return `${CHROME_URL_PREFIX}${url.host}${urlSuffix(url)}`
}

function isDownloadsInternalPageUrl(url: URL): boolean {
  return isSolInternalPageProtocol(url) &&
    url.hostname === 'downloads' &&
    (isRootPath(url) || url.pathname === '/index.html')
}

function canonicalSolInternalPageUrl(url: URL): string | null {
  if (!isSolInternalPageProtocol(url)) return null

  if (isSolNewtabRoute(url)) {
    return `${NEWTAB_URL}${url.search}${url.hash}`
  }

  if (isDownloadsInternalPageUrl(url)) {
    return `${DOWNLOADS_URL}${url.search}${url.hash}`
  }

  if (!isSolInternalPageHost(url)) return null
  return solUrlFor(url)
}

export function resolveInternalPageAlias(rawUrl: string): string {
  const input = rawUrl.trim()
  if (!input) return input

  try {
    const url = new URL(input)
    if (isChromeNewtabAliasRoute(url) || isSolNewtabRoute(url)) {
      return `${NEWTAB_URL}${url.search}${url.hash}`
    }
    if (url.protocol === 'chrome:' && url.hostname === 'downloads' && isRootPath(url)) {
      return `${DOWNLOADS_URL}${url.search}${url.hash}`
    }
    if (url.protocol === `${LEGACY_BROWSER_SHELL_SCHEME}:`) {
      return canonicalSolInternalPageUrl(url) ?? solUrlFor(url)
    }
    if (url.protocol === `${SOL_INTERNAL_PAGE_SCHEME}:`) {
      return canonicalSolInternalPageUrl(url) ?? chromeUrlFor(url)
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
    if (url.protocol === 'chrome:') {
      if (isChromeNewtabAliasRoute(url)) {
        return `${NEWTAB_URL}${url.search}${url.hash}`
      }
      if (url.hostname === 'downloads' && isRootPath(url)) {
        return `${DOWNLOADS_URL}${url.search}${url.hash}`
      }
      return `${SOL_URL_PREFIX}${url.host}${urlSuffix(url)}`
    }
    if (isSolInternalPageProtocol(url)) {
      return canonicalSolInternalPageUrl(url) ?? solUrlFor(url)
    }
  } catch {
    // Preserve non-URL values.
  }

  return input
}
