import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { resolveProfileColor } from '@shared/profiles/palette'
import type { WebContentsHandle } from '../runtime/tab-manager'

export function useProfileColorBridge(activeWebContents: WebContentsHandle | null) {
  const currentProfile = useCurrentProfile()
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )

  React.useEffect(() => {
    const wc = activeWebContents as
      | (WebContentsHandle & {
          internalPages?: {
            postMessage?: (channel: string, payload?: unknown) => void
            send?: (channel: string, payload?: unknown) => void
          }
          sendToInternalPage?: (channel: string, payload?: unknown) => void
        })
      | null
    if (!wc) return
    const payload = {
      profileId: currentProfile?.id ?? '',
      colorId: profileColor.id,
      colorHex: profileColor.hex,
    }
    wc.internalPages?.postMessage?.('profiles:updated', payload)
    wc.internalPages?.send?.('profiles:updated', payload)
    wc.sendToInternalPage?.('profiles:updated', payload)
  }, [activeWebContents, currentProfile?.id, profileColor.hex, profileColor.id])
}
