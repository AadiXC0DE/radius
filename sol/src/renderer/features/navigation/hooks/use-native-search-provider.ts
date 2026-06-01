import * as React from 'react'

import {
  searchProviderFromNativeEnginesInfo,
  type NativeSearchEnginesInfo,
  type SearchProvider,
} from '@shared/navigation/intent'
import type { WebContentsHandle } from '@renderer/features/tabs/lib/tab-manager'

type SearchCapableWebContents = WebContentsHandle & {
  search?: {
    getEngines?: () => Promise<NativeSearchEnginesInfo>
    startListening?: () => void
    stopListening?: () => void
  }
}

type SearchEnginesChangedEvent = Event & {
  info?: NativeSearchEnginesInfo
}

const listeningRefs = new WeakMap<SearchCapableWebContents, number>()

function retainSearchListener(wc: SearchCapableWebContents): void {
  const count = listeningRefs.get(wc) ?? 0
  listeningRefs.set(wc, count + 1)
  if (count === 0 && wc.search?.startListening) wc.search.startListening()
}

function releaseSearchListener(wc: SearchCapableWebContents): void {
  const count = listeningRefs.get(wc) ?? 0
  if (count <= 1) {
    listeningRefs.delete(wc)
    if (wc.search?.stopListening) wc.search.stopListening()
    return
  }
  listeningRefs.set(wc, count - 1)
}

export function useNativeSearchProvider(
  webContents: WebContentsHandle | null | undefined,
  fallbackProvider: SearchProvider,
): SearchProvider {
  const [nativeProvider, setNativeProvider] = React.useState<SearchProvider | null>(null)

  React.useEffect(() => {
    const wc = webContents as SearchCapableWebContents | null | undefined
    const search = wc?.search
    if (!wc || !search?.getEngines) {
      setNativeProvider(null)
      return undefined
    }

    let cancelled = false
    const refresh = async (info?: NativeSearchEnginesInfo) => {
      try {
        const snapshot = info ?? await search.getEngines?.()
        if (cancelled || !snapshot) return
        setNativeProvider(searchProviderFromNativeEnginesInfo(snapshot, fallbackProvider))
      } catch {
        if (!cancelled) setNativeProvider(null)
      }
    }
    const onChanged = (event: Event) => {
      void refresh((event as SearchEnginesChangedEvent).info)
    }

    wc.addEventListener?.('search-engines-changed', onChanged)
    retainSearchListener(wc)
    void refresh()

    return () => {
      cancelled = true
      wc.removeEventListener?.('search-engines-changed', onChanged)
      releaseSearchListener(wc)
    }
  }, [fallbackProvider, webContents])

  return nativeProvider ?? fallbackProvider
}
