import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { resolveProfileColor } from '@shared/profiles/palette'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '../runtime/tab-manager'

type ProfileStateWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

export function useProfileColorBridge(activeWebContents: WebContentsHandle | null) {
  const currentProfile = useCurrentProfile()
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )

  const payload = React.useMemo(() => ({
    profileId: currentProfile?.id ?? '',
    colorId: profileColor.id,
    colorHex: profileColor.hex,
    offTheRecord: currentProfile?.offTheRecord === true,
  }), [
    currentProfile?.id,
    currentProfile?.offTheRecord,
    profileColor.hex,
    profileColor.id,
  ])

  const postProfileState = React.useCallback((wc: ProfileStateWebContents | null) => {
    if (!wc) return
    wc.internalPages?.postMessage?.('profiles:updated', payload)
    wc.internalPages?.send?.('profiles:updated', payload)
    wc.sendToInternalPage?.('profiles:updated', payload)
  }, [payload])

  React.useEffect(() => {
    const wc = activeWebContents as ProfileStateWebContents | null
    postProfileState(wc)
  }, [activeWebContents, postProfileState])

  React.useEffect(() => {
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const wc = activeWebContents as ProfileStateWebContents | null
      if (!wc || wc.id !== browserTabId) return
      postProfileState(wc)
    })
    return unsubscribe
  }, [activeWebContents, postProfileState])
}
