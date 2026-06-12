import {
  LEGACY_BROWSER_SHELL_SCHEME,
  LEGACY_BROWSER_SHELL_URL_PREFIX,
  SOL_INTERNAL_PAGE_SCHEME,
  SOL_URL_PREFIX,
} from '../../../shared/internal-pages/urls.ts'

export type SolOwnedWebContentsContext = {
  ownedHostWindow?: boolean
}

export type SolWebContentsLike = {
  getType?: () => string
  getURL?: () => string
}

function safeRead(read: (() => string) | undefined): string {
  try {
    return read?.() ?? ''
  } catch {
    return ''
  }
}

export function isSolOwnedWebContents(
  webContents: SolWebContentsLike,
  context: SolOwnedWebContentsContext = {},
): boolean {
  if (context.ownedHostWindow) {
    const type = safeRead(() => webContents.getType?.() ?? '')
    return type === '' || type === 'window'
  }

  const rawUrl = safeRead(() => webContents.getURL?.() ?? '')
  if (!rawUrl) return false

  try {
    const url = new URL(rawUrl)
    return url.protocol === `${SOL_INTERNAL_PAGE_SCHEME}:` ||
      url.protocol === `${LEGACY_BROWSER_SHELL_SCHEME}:`
  } catch {
    return rawUrl.startsWith(SOL_URL_PREFIX) ||
      rawUrl.startsWith(LEGACY_BROWSER_SHELL_URL_PREFIX)
  }
}

export function describeWebContentsForSentry(webContents: SolWebContentsLike): Record<string, string | null> {
  const type = safeRead(() => webContents.getType?.() ?? '')
  const url = safeRead(() => webContents.getURL?.() ?? '')
  return {
    type: type || null,
    url: url || null,
  }
}
