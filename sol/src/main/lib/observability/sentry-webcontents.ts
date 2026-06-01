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
    return url.protocol === 'browser-shell:'
  } catch {
    return rawUrl.startsWith('browser-shell://')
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
