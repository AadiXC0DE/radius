import * as React from 'react'

import { useTabsFrameActions } from '@renderer/features/tabs/context/tabs-context'
import type { BrowserTab, BrowserTabActionOptions } from '@renderer/features/tabs/hooks/use-contentview-runtime'

/**
 * The full per-cell action surface consumed by `BrowserCellTopBar`.
 *
 * All actions resolve to either the cell's own tab (when not the
 * focused-active tab) or the global active tab (when the cell IS the
 * focused-active tab) so URL/loading state continues to flow through
 * the same routing the original handlers used.
 */
export interface BrowserCellActions {
  submit: (value: string) => void
  reload: (options?: { bypassCache?: boolean }) => void
  goBack: () => void
  goForward: () => void
  toggleDevTools: () => void
  copyUrl: () => Promise<void>
  clearCache: () => Promise<void>
  clearCookies: () => Promise<void>
  getAdsBlocked: () => Promise<boolean>
  setAdsBlocked: (blocked: boolean) => Promise<void>
  getAutoPipEnabled: () => Promise<boolean>
  setAutoPipEnabled: (enabled: boolean) => Promise<void>
  openAdvancedSettings: () => void
}

interface UseBrowserCellActionsOptions {
  tabId: number
  tab: BrowserTab | null
  /** True when this cell is the active+focused cell within the active slot. */
  isActiveFocused: boolean
}

export function useBrowserCellActions({
  tabId,
  tab,
  isActiveFocused,
}: UseBrowserCellActionsOptions): BrowserCellActions {
  const frameActions = useTabsFrameActions()
  const {
    reload,
    goBack,
    goForward,
    toggleDevTools,
    clearSiteCache,
    clearSiteCookies,
    getAdsBlocked,
    setAdsBlocked,
    getAutoPipEnabled,
    setAutoPipEnabled,
    openAdvancedSettings,
  } = frameActions
  const latestActionStateRef = React.useRef({
    frameActions,
    isActiveFocused,
    tab,
    tabId,
  })
  latestActionStateRef.current = {
    frameActions,
    isActiveFocused,
    tab,
    tabId,
  }

  const getCellActionOptions = React.useCallback((): BrowserTabActionOptions | undefined => {
    const latest = latestActionStateRef.current
    return latest.isActiveFocused ? undefined : { tabId: latest.tabId }
  }, [])

  const submit = React.useCallback(
    (value: string) => {
      const latest = latestActionStateRef.current
      if (latest.isActiveFocused) {
        const next = value.trim()
        if (!next) return
        void latest.frameActions.loadAddress(next)
        return
      }
      void latest.frameActions.loadAddress(value, { tabId: latest.tabId })
    },
    [],
  )

  const reloadCell = React.useCallback(
    (options?: { bypassCache?: boolean }) => {
      const cellOpts = getCellActionOptions()
      reload(cellOpts ? { ...options, ...cellOpts } : options)
    },
    [getCellActionOptions, reload],
  )

  const goBackCell = React.useCallback(() => goBack(getCellActionOptions()), [getCellActionOptions, goBack])
  const goForwardCell = React.useCallback(() => goForward(getCellActionOptions()), [getCellActionOptions, goForward])
  const toggleDevToolsCell = React.useCallback(
    () => toggleDevTools(getCellActionOptions()),
    [getCellActionOptions, toggleDevTools],
  )

  const copyUrl = React.useCallback(async () => {
    const latest = latestActionStateRef.current
    if (latest.isActiveFocused) {
      await latest.frameActions.copyCurrentUrl()
      return
    }
    const url = latest.tab?.url?.trim()
    if (url) await navigator.clipboard.writeText(url)
  }, [])

  const clearCache = React.useCallback(async () => {
    await clearSiteCache({ tabId: latestActionStateRef.current.tabId })
  }, [clearSiteCache])

  const clearCookies = React.useCallback(async () => {
    await clearSiteCookies({ tabId: latestActionStateRef.current.tabId })
  }, [clearSiteCookies])

  const getAdsBlockedCell = React.useCallback(
    () => getAdsBlocked({ tabId: latestActionStateRef.current.tabId }),
    [getAdsBlocked],
  )

  const setAdsBlockedCell = React.useCallback(
    (blocked: boolean) => setAdsBlocked(blocked, { tabId: latestActionStateRef.current.tabId }),
    [setAdsBlocked],
  )

  const getAutoPipEnabledCell = React.useCallback(
    () => getAutoPipEnabled({ tabId: latestActionStateRef.current.tabId }),
    [getAutoPipEnabled],
  )

  const setAutoPipEnabledCell = React.useCallback(
    (enabled: boolean) => setAutoPipEnabled(enabled, { tabId: latestActionStateRef.current.tabId }),
    [setAutoPipEnabled],
  )

  const openAdvancedSettingsCell = React.useCallback(() => {
    openAdvancedSettings({ tabId: latestActionStateRef.current.tabId })
  }, [openAdvancedSettings])

  return React.useMemo(
    () => ({
      submit,
      reload: reloadCell,
      goBack: goBackCell,
      goForward: goForwardCell,
      toggleDevTools: toggleDevToolsCell,
      copyUrl,
      clearCache,
      clearCookies,
      getAdsBlocked: getAdsBlockedCell,
      setAdsBlocked: setAdsBlockedCell,
      getAutoPipEnabled: getAutoPipEnabledCell,
      setAutoPipEnabled: setAutoPipEnabledCell,
      openAdvancedSettings: openAdvancedSettingsCell,
    }),
    [
      submit,
      reloadCell,
      goBackCell,
      goForwardCell,
      toggleDevToolsCell,
      copyUrl,
      clearCache,
      clearCookies,
      getAdsBlockedCell,
      setAdsBlockedCell,
      getAutoPipEnabledCell,
      setAutoPipEnabledCell,
      openAdvancedSettingsCell,
    ],
  )
}
