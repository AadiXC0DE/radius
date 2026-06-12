export const NEWTAB_URL = 'browser-shell://chat/'
export const LEGACY_NEWTAB_URL = 'browser-shell://newtab/'
export const TERMINAL_URL = 'browser-shell://terminal/'
export const EDITING_EVENTS_URL = 'browser-shell://editing-events'
export const CHROME_NEWTAB_URL = 'chrome://newtab'
export const CHROME_NEW_TAB_PAGE_URL = 'chrome://new-tab-page'
export const DOWNLOADS_URL = 'browser-shell://downloads'
export const CHROME_DOWNLOADS_URL = 'chrome://downloads'
export const CHROME_PRINT_URL = 'chrome://print'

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
    if (url.protocol !== 'browser-shell:' || url.hostname !== 'terminal') return null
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
