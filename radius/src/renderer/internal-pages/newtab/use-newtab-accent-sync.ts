import { applyInternalPagePrivateState } from '@renderer/lib/internal-pages/theme'
import { applyNewTabAccent } from './helpers/halo-color'

/**
 * Subscribe to `profiles:updated` once at module load so the start page picks
 * up the active profile's accent colour the moment the contentview boots,
 * before React has mounted. Inside the React tree, `useContentViewPage`
 * registers a duplicate handler so subsequent updates re-tint without relying
 * on this top-level listener.
 *
 * Centralised here so the listener registration (and the `colorHex` payload
 * extraction) lives in one place instead of being repeated in `NewTab.tsx`.
 */
function registerNewtabAccentBootstrap(): void {
  if (typeof window === 'undefined') return
  window.contentViewPage?.onMessage('profiles:updated', (payload) => {
    const typedPayload = payload as { colorHex?: unknown; offTheRecord?: unknown } | null
    const colorHex =
      typeof typedPayload?.colorHex === 'string'
        ? typedPayload.colorHex
        : undefined
    applyNewtabProfileState({ colorHex, offTheRecord: typedPayload?.offTheRecord === true })
  })
}

registerNewtabAccentBootstrap()

/**
 * Handler for the in-React `profiles:updated` channel; tints the halos behind
 * the prompt card the same way the chrome wash does.
 */
export function applyNewtabProfileState(
  payload: { colorHex?: string | undefined; offTheRecord?: boolean | undefined },
): void {
  applyNewTabAccent(payload.colorHex)
  applyInternalPagePrivateState(payload.offTheRecord === true)
}

export function handleNewtabAccentUpdate(
  payload: { colorHex?: string | undefined; offTheRecord?: boolean | undefined },
): void {
  applyNewtabProfileState(payload)
}
