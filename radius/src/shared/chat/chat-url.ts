import {
  buildRadiusCoreSurfaceUrl,
  parseRadiusCoreSurfaceUrl,
} from '../radius-core-surfaces'

const CHAT_URL_PREFIX = 'radius://chat/'

function isChatPageProtocol(url: URL): boolean {
  return url.protocol === 'radius:'
}

export function buildChatPageUrl(chatId: string): string {
  const id = chatId.trim()
  const url = new URL(CHAT_URL_PREFIX)
  if (id) url.searchParams.set('id', id)
  return url.toString()
}

export function buildRadiusCoreChatPageUrl(chatId: string): string {
  const id = chatId.trim()
  return buildRadiusCoreSurfaceUrl('chat', {
    query: id ? { id } : {},
  }) ?? buildChatPageUrl(chatId)
}

export function parseChatPageUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null
  try {
    const radiusCoreSurface = parseRadiusCoreSurfaceUrl(rawUrl)
    if (radiusCoreSurface?.surfaceName === 'chat') {
      const id = radiusCoreSurface.url.searchParams.get('id')?.trim()
      return id || null
    }
    const url = new URL(rawUrl)
    if (!isChatPageProtocol(url) || url.hostname !== 'chat') return null
    const id = url.searchParams.get('id')?.trim()
    return id || null
  } catch {
    return null
  }
}

export function isChatPageUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false
  try {
    if (parseRadiusCoreSurfaceUrl(rawUrl)?.surfaceName === 'chat') return true
    const url = new URL(rawUrl)
    return isChatPageProtocol(url) && url.hostname === 'chat'
  } catch {
    return false
  }
}
