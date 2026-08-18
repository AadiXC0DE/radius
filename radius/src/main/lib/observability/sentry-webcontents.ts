import { isRadiusCoreSurfaceUrl } from '../../../shared/radius-core-surfaces'

export type RadiusOwnedWebContentsContext = {
  ownedHostWindow?: boolean
}

export type RadiusWebContentsLike = {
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

export function isRadiusOwnedWebContents(
  webContents: RadiusWebContentsLike,
  context: RadiusOwnedWebContentsContext = {},
): boolean {
  if (context.ownedHostWindow) {
    const type = safeRead(() => webContents.getType?.() ?? '')
    return type === '' || type === 'window'
  }

  const rawUrl = safeRead(() => webContents.getURL?.() ?? '')
  if (!rawUrl) return false

  return isRadiusCoreSurfaceUrl(rawUrl)
}

export function describeWebContentsForSentry(webContents: RadiusWebContentsLike): Record<string, string | null> {
  const type = safeRead(() => webContents.getType?.() ?? '')
  const url = safeRead(() => webContents.getURL?.() ?? '')
  return {
    type: type || null,
    url: url || null,
  }
}
