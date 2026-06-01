import * as React from 'react'

import { useTabs } from '@renderer/features/tabs/context/tabs-context'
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
  const {
    loadAddress,
    reload,
    goBack,
    goForward,
    toggleDevTools,
    copyCurrentUrl,
    clearSiteCache,
    clearSiteCookies,
    getAdsBlocked,
    setAdsBlocked,
    getAutoPipEnabled,
    setAutoPipEnabled,
    openAdvancedSettings,
  } = useTabs()

  // Routing hint shared by the symmetric actions below: when the cell IS
  // the focused-active cell, the runtime should target the global active
  // tab (`undefined` opts), otherwise it should target this cell's tab id.
  // Memoized so the dependent `useCallback`s stay stable across renders.
  const cellOpts = React.useMemo<BrowserTabActionOptions | undefined>(
    () => (isActiveFocused ? undefined : { tabId }),
    [isActiveFocused, tabId],
  )

  const submit = React.useCallback(
    (value: string) => {
      if (isActiveFocused) {
        const next = value.trim()
        if (!next) return
        void loadAddress(next)
        return
      }
      void loadAddress(value, { tabId })
    },
    [isActiveFocused, loadAddress, tabId],
  )

  const reloadCell = React.useCallback(
    (options?: { bypassCache?: boolean }) => {
      reload({ ...options, ...cellOpts })
    },
    [cellOpts, reload],
  )

  const goBackCell = React.useCallback(() => goBack(cellOpts), [cellOpts, goBack])
  const goForwardCell = React.useCallback(() => goForward(cellOpts), [cellOpts, goForward])
  const toggleDevToolsCell = React.useCallback(
    () => toggleDevTools(cellOpts),
    [cellOpts, toggleDevTools],
  )

  const copyUrl = React.useCallback(async () => {
    if (isActiveFocused) {
      await copyCurrentUrl()
      return
    }
    const url = tab?.url?.trim()
    if (url) await navigator.clipboard.writeText(url)
  }, [copyCurrentUrl, isActiveFocused, tab?.url])

  const clearCache = React.useCallback(async () => {
    await clearSiteCache({ tabId })
  }, [clearSiteCache, tabId])

  const clearCookies = React.useCallback(async () => {
    await clearSiteCookies({ tabId })
  }, [clearSiteCookies, tabId])

  const getAdsBlockedCell = React.useCallback(
    () => getAdsBlocked({ tabId }),
    [getAdsBlocked, tabId],
  )

  const setAdsBlockedCell = React.useCallback(
    (blocked: boolean) => setAdsBlocked(blocked, { tabId }),
    [setAdsBlocked, tabId],
  )

  const getAutoPipEnabledCell = React.useCallback(
    () => getAutoPipEnabled({ tabId }),
    [getAutoPipEnabled, tabId],
  )

  const setAutoPipEnabledCell = React.useCallback(
    (enabled: boolean) => setAutoPipEnabled(enabled, { tabId }),
    [setAutoPipEnabled, tabId],
  )

  const openAdvancedSettingsCell = React.useCallback(() => {
    openAdvancedSettings({ tabId })
  }, [openAdvancedSettings, tabId])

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
