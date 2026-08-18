import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { resolveProfileColor } from '@shared/profiles/palette'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '../runtime/tab-manager'

export type InternalPageProfileStatePayload = {
  profileId: string
  colorId: string
  colorHex: string
  offTheRecord: boolean
}

export type ProfileStateWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

const PROFILE_STATE_RETRY_DELAYS_MS = [100, 500, 1_500] as const

export function postProfileStateToInternalPage(
  wc: ProfileStateWebContents | null,
  payload: InternalPageProfileStatePayload,
): void {
  if (!wc) return
  wc.internalPages?.postMessage?.('profiles:updated', payload)
  wc.internalPages?.send?.('profiles:updated', payload)
  wc.sendToInternalPage?.('profiles:updated', payload)
}

function scheduleProfileStateRetries(
  wc: ProfileStateWebContents,
  payload: InternalPageProfileStatePayload,
): () => void {
  const timeoutIds = PROFILE_STATE_RETRY_DELAYS_MS.map((delay) =>
    window.setTimeout(() => postProfileStateToInternalPage(wc, payload), delay),
  )
  return () => {
    for (const id of timeoutIds) window.clearTimeout(id)
  }
}

export function useProfileColorBridge(activeWebContents: WebContentsHandle | null) {
  const currentProfile = useCurrentProfile()
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )

  const payload = React.useMemo<InternalPageProfileStatePayload>(() => ({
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
    postProfileStateToInternalPage(wc, payload)
  }, [payload])

  React.useEffect(() => {
    const wc = activeWebContents as ProfileStateWebContents | null
    if (!wc) return undefined
    postProfileState(wc)
    return scheduleProfileStateRetries(wc, payload)
  }, [activeWebContents, payload, postProfileState])

  React.useEffect(() => {
    let cancelPendingRetries: (() => void) | null = null
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const wc = activeWebContents as ProfileStateWebContents | null
      if (!wc || wc.id !== browserTabId) return
      cancelPendingRetries?.()
      postProfileState(wc)
      cancelPendingRetries = scheduleProfileStateRetries(wc, payload)
    })
    return () => {
      cancelPendingRetries?.()
      unsubscribe()
    }
  }, [activeWebContents, payload, postProfileState])
}
