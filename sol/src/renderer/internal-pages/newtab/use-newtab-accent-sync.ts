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
    const colorHex =
      typeof (payload as { colorHex?: unknown })?.colorHex === 'string'
        ? (payload as { colorHex: string }).colorHex
        : undefined
    applyNewTabAccent(colorHex)
  })
}

registerNewtabAccentBootstrap()

/**
 * Handler for the in-React `profiles:updated` channel; tints the halos behind
 * the prompt card the same way the chrome wash does.
 */
export function handleNewtabAccentUpdate(
  payload: { colorHex?: string | undefined },
): void {
  applyNewTabAccent(payload.colorHex)
}
