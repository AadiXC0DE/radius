import * as React from 'react'

import { isChatPageUrl } from '@shared/chat/chat-url'
import type { ChatPageVisibilityStatePayload } from '@shared/internal-pages/contracts/chat'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'

import type { BrowserTab } from './use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

type ChatVisibilityWebContents = NewtabHostWebContents & {
  readonly boundToViewport?: boolean
  readonly viewportVisible?: boolean
  readonly pageVisible?: boolean
  readonly lifecycleVisibility?: string
  readonly loading?: boolean
}

type ChatVisibilityRuntimeSnapshot = {
  tabs: readonly BrowserTab[]
  activeTabId: number | null
  getWebContentsById: (tabId: number) => WebContentsHandle | null
}

function isChatTab(tab: BrowserTab, wc: WebContentsHandle | null): boolean {
  return isChatPageUrl(wc?.url ?? null) || isChatPageUrl(tab.url)
}

function readBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function buildChatPageVisibilityPayload(
  tab: BrowserTab,
  wc: ChatVisibilityWebContents,
  activeTabId: number | null,
): ChatPageVisibilityStatePayload {
  const active = tab.tabId === activeTabId
  const nativePageVisible = readBoolean(wc.pageVisible)
  return {
    browserTabId: tab.tabId,
    active,
    pageVisible: nativePageVisible ?? active,
    viewportVisible: readBoolean(wc.viewportVisible),
    boundToViewport: readBoolean(wc.boundToViewport),
    lifecycleVisibility: typeof wc.lifecycleVisibility === 'string'
      ? wc.lifecycleVisibility
      : active
        ? 'visible'
        : 'hidden',
    loading: readBoolean(wc.loading) ?? tab.loading,
    source: 'tab-runtime',
  }
}

function visibilityPayloadSignature(payload: ChatPageVisibilityStatePayload): string {
  return [
    payload.browserTabId,
    payload.active,
    payload.pageVisible,
    payload.viewportVisible,
    payload.boundToViewport,
    payload.lifecycleVisibility ?? '',
    payload.loading,
  ].join(':')
}

function buildVisibilityRuntimeSignature({
  tabs,
  activeTabId,
  getWebContentsById,
}: ChatVisibilityRuntimeSnapshot): string {
  return tabs.map((tab) => {
    const wc = getWebContentsById(tab.tabId) as ChatVisibilityWebContents | null
    return [
      tab.tabId,
      tab.active,
      tab.url,
      activeTabId,
      wc?.url ?? '',
      wc?.loading ?? tab.loading,
      wc?.boundToViewport ?? '',
      wc?.viewportVisible ?? '',
      wc?.pageVisible ?? '',
      wc?.lifecycleVisibility ?? '',
    ].join(':')
  }).join('|')
}

export function useChatPageVisibilityStateBridge(
  runtime: ChatVisibilityRuntimeSnapshot,
): void {
  const runtimeRef = React.useRef(runtime)
  runtimeRef.current = runtime
  const lastSentSignatureByTabIdRef = React.useRef<Map<number, string>>(new Map())

  const postVisibilityState = React.useCallback((
    browserTabId: number,
    options: { force?: boolean } = {},
  ) => {
    const { tabs, activeTabId, getWebContentsById } = runtimeRef.current
    const tab = tabs.find((candidate) => candidate.tabId === browserTabId)
    if (!tab) {
      lastSentSignatureByTabIdRef.current.delete(browserTabId)
      return
    }

    const wc = getWebContentsById(tab.tabId)
    if (!wc || !isChatTab(tab, wc)) {
      lastSentSignatureByTabIdRef.current.delete(browserTabId)
      return
    }

    const payload = buildChatPageVisibilityPayload(
      tab,
      wc as ChatVisibilityWebContents,
      activeTabId,
    )
    const signature = visibilityPayloadSignature(payload)
    if (!options.force && lastSentSignatureByTabIdRef.current.get(tab.tabId) === signature) {
      return
    }

    lastSentSignatureByTabIdRef.current.set(tab.tabId, signature)
    fanOutInternalPageMessage(
      wc as ChatVisibilityWebContents,
      'chat:visibility-state',
      payload,
    )
  }, [])

  const visibilityRuntimeSignature = React.useMemo(
    () => buildVisibilityRuntimeSignature(runtime),
    [runtime],
  )

  React.useEffect(() => {
    const knownTabIds = new Set(runtimeRef.current.tabs.map((tab) => tab.tabId))
    for (const tabId of Array.from(lastSentSignatureByTabIdRef.current.keys())) {
      if (!knownTabIds.has(tabId)) lastSentSignatureByTabIdRef.current.delete(tabId)
    }
    for (const tab of runtimeRef.current.tabs) {
      postVisibilityState(tab.tabId)
    }
  }, [postVisibilityState, visibilityRuntimeSignature])

  React.useEffect(() => {
    let disposed = false
    const retryTimers: number[] = []
    const { tabs, getWebContentsById } = runtimeRef.current

    for (const tab of tabs) {
      const wc = getWebContentsById(tab.tabId) as ChatVisibilityWebContents | null
      if (!wc || !isChatTab(tab, wc) || typeof wc.internalPages?.whenReady !== 'function') {
        continue
      }

      void wc.internalPages.whenReady().then(() => {
        if (disposed) return
        postVisibilityState(tab.tabId, { force: true })
        retryTimers.push(window.setTimeout(() => {
          if (!disposed) postVisibilityState(tab.tabId, { force: true })
        }, 50))
      }).catch(() => {})
    }

    return () => {
      disposed = true
      for (const timer of retryTimers) {
        window.clearTimeout(timer)
      }
    }
  }, [postVisibilityState, visibilityRuntimeSignature])

  React.useEffect(() => {
    return subscribeToNewtabReady(({ browserTabId }) => {
      postVisibilityState(browserTabId, { force: true })
      window.setTimeout(() => {
        postVisibilityState(browserTabId, { force: true })
      }, 50)
    })
  }, [postVisibilityState])
}
