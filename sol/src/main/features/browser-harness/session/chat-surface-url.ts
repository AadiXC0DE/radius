import { parseChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import { parseSolCoreExtensionSurfaceUrl } from '../../../../shared/sol-core-surfaces'

/**
 * True for the agent's own chat conversation UI, including the Sol Core
 * extension-backed chat page. Chat surfaces are never controllable browser
 * targets: the session layer excludes them from seeding and `browser_claim_tab`
 * refuses them.
 *
 * Two URL shapes serve the chat conversation:
 * - Dev `sol://chat/?id=...`. The bare `sol://chat/` (no id) is the navigable
 *   newtab, so it is matched id-gated via `parseChatPageUrl` and stays drivable.
 * - The Sol Core extension `…/pages/chat/index.html`. The extension newtab is a
 *   different surface (the chat surface is placement tab/split only), so an
 *   id-less chat page here is always the agent's own host UI — never a target.
 *   `parseChatPageUrl` requires an id and so misses it; match the extension
 *   chat surface directly regardless of id.
 */
export function isChatSurfaceUrl(raw: string | undefined): boolean {
  if (parseChatPageUrl(raw) !== null) return true
  return parseSolCoreExtensionSurfaceUrl(raw ?? '')?.surfaceName === 'chat'
}

export const CHAT_SURFACE_TARGET_ERROR =
  'Browser harness cannot target the chat page. Use browser_navigate or browser.tabs.open({ background: true, groupTitle }) to create an agent browser target first.'
