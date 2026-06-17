import {
  buildSolCoreExtensionSurfaceUrl,
  parseSolCoreExtensionSurfaceUrl,
} from '../extensions/sol-core-surface-registry'

const CHAT_URL_PREFIX = 'sol://chat/'

function isChatPageProtocol(url: URL): boolean {
  return url.protocol === 'sol:' || url.protocol === 'browser-shell:'
}

export function buildChatPageUrl(chatId: string): string {
  const id = chatId.trim()
  const url = new URL(CHAT_URL_PREFIX)
  if (id) url.searchParams.set('id', id)
  return url.toString()
}

export function buildSolCoreChatPageUrl(chatId: string): string {
  const id = chatId.trim()
  return buildSolCoreExtensionSurfaceUrl('chat', {
    query: id ? { id } : {},
  }) ?? buildChatPageUrl(chatId)
}

export function parseChatPageUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null
  try {
    const solCoreSurface = parseSolCoreExtensionSurfaceUrl(rawUrl)
    if (solCoreSurface?.surfaceName === 'chat') {
      const id = solCoreSurface.url.searchParams.get('id')?.trim()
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
    if (parseSolCoreExtensionSurfaceUrl(rawUrl)?.surfaceName === 'chat') return true
    const url = new URL(rawUrl)
    return isChatPageProtocol(url) && url.hostname === 'chat'
  } catch {
    return false
  }
}
