import { isNewtabUrl } from '../../../../shared/internal-pages/urls.ts'

/**
 * True for the agent's own chat conversation UI (sol://chat?id=...).
 * Chat surfaces are never controllable browser targets: the session layer
 * excludes them from seeding and `browser_claim_tab` refuses them. The bare
 * newtab page is served at the chat URL without an id (sol://chat/),
 * and that IS a real, navigable browser tab the harness may drive.
 */
export function isChatSurfaceUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    return (url.protocol === 'sol:' || url.protocol === 'browser-shell:') &&
      url.hostname === 'chat' &&
      !isNewtabUrl(raw)
  } catch {
    return false
  }
}

export const CHAT_SURFACE_TARGET_ERROR =
  'Browser harness cannot target the chat page. Use browser_navigate or browser.tabs.open({ background: true }) to create an agent browser target first.'
