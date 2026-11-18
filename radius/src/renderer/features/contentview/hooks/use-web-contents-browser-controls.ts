import { useCallback } from 'react'

import { isValidAddressBarUrl, normalizeAddressBarInput } from '@renderer/features/navigation/lib/url'
import { resolveInternalPageAlias } from '@shared/internal-pages/urls'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  type BrowserWebContentsHandle,
  useWebContentsState,
} from '@renderer/features/contentview/hooks/use-web-contents-state'
import {
  closeDevToolsForWebContents,
  openDevToolsForPreference,
} from '@renderer/features/contentview/lib/devtools-mode'
import { useDevToolsModePreference } from '@renderer/features/tabs/hooks/use-devtools-mode-preference'

function normalizeAddressTarget(raw: string): string | null {
  const query = raw.trim()
  if (!query) return null
  return normalizeAddressBarInput(query, isValidAddressBarUrl)
}

export function useWebContentsBrowserControls(
  webContents: WebContentsHandle | null,
  onNavigate: () => void,
) {
  const state = useWebContentsState(webContents)
  const typedWebContents = webContents as BrowserWebContentsHandle | null
  const devToolsModePreference = useDevToolsModePreference()

  const loadAddress = useCallback((raw: string) => {
    if (!typedWebContents || typedWebContents.isDestroyed) return
    const target = normalizeAddressTarget(raw)
    if (!target) return
    typedWebContents.loadURL(resolveInternalPageAlias(target))
    onNavigate()
  }, [onNavigate, typedWebContents])

  const reload = useCallback((options?: { bypassCache?: boolean }) => {
    if (!typedWebContents || typedWebContents.isDestroyed) return
    if (state?.loading) {
      typedWebContents.stop()
      return
    }
    typedWebContents.reload({ ignoreCache: options?.bypassCache === true })
    onNavigate()
  }, [onNavigate, state?.loading, typedWebContents])

  const goBack = useCallback(() => {
    if (!typedWebContents || typedWebContents.isDestroyed || !typedWebContents.canGoBack) return
    typedWebContents.goBack()
    onNavigate()
  }, [onNavigate, typedWebContents])

  const goForward = useCallback(() => {
    if (!typedWebContents || typedWebContents.isDestroyed || !typedWebContents.canGoForward) return
    typedWebContents.goForward()
    onNavigate()
  }, [onNavigate, typedWebContents])

  const toggleDevTools = useCallback(() => {
    if (!typedWebContents || typedWebContents.isDestroyed) return
    if (typedWebContents.devToolsOpened) {
      closeDevToolsForWebContents(typedWebContents)
    } else {
      void openDevToolsForPreference(typedWebContents, devToolsModePreference)
    }
  }, [devToolsModePreference, typedWebContents])

  const copyCurrentUrl = useCallback(async () => {
    const url = state?.url.trim()
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
    } catch (error) {
      console.error('[browser-shell] copy current URL failed', error)
    }
  }, [state?.url])

  const clearSiteCookies = useCallback(async () => {
    const url = state?.url.trim()
    if (!typedWebContents?.cookies || !url) return
    try {
      await typedWebContents.cookies.clear({ url })
    } catch (error) {
      console.error('[browser-shell] clear cookies failed', error)
    }
  }, [state?.url, typedWebContents])

  const clearSiteCache = useCallback(async () => {
    if (!typedWebContents?.storage) return
    try {
      await typedWebContents.storage.clearAll()
    } catch (error) {
      console.error('[browser-shell] clear storage failed', error)
    }
  }, [typedWebContents])

  const getAdsBlocked = useCallback(async (): Promise<boolean> => {
    const url = state?.url.trim()
    if (!url || !window.browserShell.contentBlocking?.setSiteEnabled) throw new Error('Ad blocking controls unavailable')
    const blockingState = await window.browserShell.contentBlocking.getSiteState({ url })
    if (typeof blockingState?.effectiveEnabled !== 'boolean') throw new Error('Ad blocking state unavailable')
    return blockingState.effectiveEnabled
  }, [state?.url])

  const setAdsBlocked = useCallback(async (blocked: boolean) => {
    const url = state?.url.trim()
    if (!url) throw new Error('Ad blocking controls unavailable')
    try {
      await window.browserShell.contentBlocking.setSiteEnabled({ url, enabled: blocked })
      if (typedWebContents && !typedWebContents.isDestroyed) {
        typedWebContents.reload({ ignoreCache: true })
        onNavigate()
      }
    } catch (error) {
      console.error('[browser-shell] set ads blocking failed', error)
      throw error
    }
  }, [onNavigate, state?.url, typedWebContents])

  const getAutoPipEnabled = useCallback(async (): Promise<boolean> => {
    const url = state?.url.trim()
    if (!typedWebContents?.contentSettings?.get || !typedWebContents.contentSettings.set || !url || typedWebContents.isDestroyed) throw new Error('Automatic PiP controls unavailable')
    const value = await typedWebContents.contentSettings.get('auto-picture-in-picture', url)
    if (typeof value !== 'string' || !value) throw new Error('Automatic PiP state unavailable')
    return value !== 'block'
  }, [state?.url, typedWebContents])

  const setAutoPipEnabled = useCallback(async (enabled: boolean) => {
    const url = state?.url.trim()
    if (!typedWebContents?.contentSettings?.set || !url || typedWebContents.isDestroyed) throw new Error('Automatic PiP controls unavailable')
    let host = ''
    try {
      host = new URL(url).hostname
    } catch {
      throw new Error('Automatic PiP site unavailable')
    }
    if (!host) throw new Error('Automatic PiP site unavailable')
    try {
      await typedWebContents.contentSettings.set(
        'auto-picture-in-picture',
        `[*.]${host}`,
        enabled ? 'allow' : 'block',
      )
    } catch (error) {
      console.error('[browser-shell] set auto picture-in-picture failed', error)
      throw error
    }
  }, [state?.url, typedWebContents])

  const openAdvancedSettings = useCallback(() => {
    void window.browserShell.openSettings({ section: 'advanced' })
  }, [])

  return {
    url: state?.url ?? '',
    title: state?.title ?? '',
    isLoading: state?.loading ?? false,
    progress: state?.loadProgress ?? 0,
    canGoBack: state?.canGoBack ?? false,
    canGoForward: state?.canGoForward ?? false,
    devToolsOpened: state?.devToolsOpened ?? false,
    onSubmit: loadAddress,
    onReload: reload,
    goBack,
    goForward,
    onToggleDevTools: toggleDevTools,
    onCopyLink: copyCurrentUrl,
    onShare: copyCurrentUrl,
    onClearCache: clearSiteCache,
    onClearCookies: clearSiteCookies,
    onOpenAdvancedSettings: openAdvancedSettings,
    getAdsBlocked,
    setAdsBlocked,
    getAutoPipEnabled,
    setAutoPipEnabled,
  }
}
