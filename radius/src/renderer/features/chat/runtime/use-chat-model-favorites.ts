import * as React from 'react'
import { parseModelFavorites } from '@shared/chat/model-favorites'

type FavoritesApi = typeof window.browserShell & {
  getChatModelFavorites?: () => Promise<Record<string, unknown>>
  updateChatModelFavorite?: (key: string, favorite: boolean) => Promise<Record<string, unknown>>
  onChatModelFavoritesUpdated?: (callback: (preferences: Record<string, unknown>) => void) => () => void
}

/** Uses the settings bridge on both host-rendered sidechat and internal chat pages. */
export function useChatModelFavorites() {
  const [state, setState] = React.useState<{ keys: string[]; ready: boolean }>({ keys: [], ready: false })
  const revision = React.useRef(0)
  React.useEffect(() => {
    let disposed = false
    const apply = (preferences: Record<string, unknown>) => {
      if (disposed) return
      revision.current += 1
      const favorites = parseModelFavorites(preferences.chatModelFavorites)
      setState({ keys: Object.keys(favorites).filter(key => favorites[key]), ready: true })
    }
    const api = window.browserShell as FavoritesApi
    const unsubscribe = (api.onChatModelFavoritesUpdated ?? api.onSettingsPreferencesUpdated)(apply)
    const initialRevision = revision.current
    void (api.getChatModelFavorites ?? api.getSettingsPreferences)().then(preferences => {
      // A settings broadcast may arrive before this older initial read.
      if (revision.current === initialRevision) apply(preferences)
    }).catch(error => console.warn('[chat] Could not load model favorites', error))
    return () => { disposed = true; unsubscribe() }
  }, [])
  const onChange = React.useCallback(async (key: string, favorite: boolean) => {
    const before = revision.current
    const api = window.browserShell as FavoritesApi
    const preferences = await (api.updateChatModelFavorite ? api.updateChatModelFavorite(key, favorite) : api.updateSettingsPreferences({ chatModelFavorites: { [key]: favorite } }))
    // Broadcasts are authoritative; never replace a newer one with an older reply.
    if (revision.current === before) {
      revision.current += 1
      const favorites = parseModelFavorites(preferences.chatModelFavorites)
      setState({ keys: Object.keys(favorites).filter(item => favorites[item]), ready: true })
    }
  }, [])
  return React.useMemo(() => ({ ...state, onChange }), [state, onChange])
}
