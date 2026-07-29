import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import Tooltip from '@renderer/components/native-tooltip'
import { useTabsBar } from '@renderer/features/tabs/context/tabs-context'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { DownloadsBrowserSurface } from '@shared/downloads/contracts'
import { CHROME_DOWNLOADS_URL } from '@shared/internal-pages/urls'

import { useDownloadsHistory } from '../hooks/useDownloadsHistory'
import { DOWNLOADS_COMPLETION_SHIMMER_MS } from '../minimum-download-progress'
import { DownloadTrayIcon } from './DownloadTrayIcon'

function buildDownloadsBrowserSurface(activeTab: BrowserTab | null): DownloadsBrowserSurface {
  return {
    type: 'downloads-popover',
    ...(activeTab ? { ownerTabId: activeTab.browserTabId } : {}),
    ...(activeTab ? { ownerWindowId: activeTab.browserWindowId } : {}),
    anchorHint: 'downloads-button',
    defaultWidth: 360,
    defaultHeight: 460,
    minWidth: 320,
    minHeight: 260,
    maxWidth: 520,
    maxHeight: 640,
    focusMode: 'popover',
    closeOnBlur: true,
    closeOnEscape: true,
  }
}

export function DownloadsTrigger() {
  const downloadsApi = window.browserShell.downloads
  const {
    recentDownloads,
    shouldShowDownloadsButton,
    showDownloadProgress,
    downloadProgress,
    isDownloadProgressCompleting,
    downloadProgressCompletionMs,
    isDownloadIconShimmering,
    clearDownloads,
  } = useDownloadsHistory(downloadsApi)
  const { activeTabId, addTab, tabs } = useTabsBar()
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.tabId === activeTabId) ?? null,
    [activeTabId, tabs],
  )
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isNativeAvailable, setIsNativeAvailable] = useState(false)

  const canUseNativeDownloads = isNativeAvailable || window.browserShell.isTestBridgeEnabled

  useEffect(() => {
    if (navigator.platform.toLowerCase().includes('mac')) {
      void downloadsApi.isNativeAvailable().then(setIsNativeAvailable)
    }
  }, [downloadsApi])

  const openDownloadsPage = useCallback(() => {
    void addTab(CHROME_DOWNLOADS_URL)
    setIsOpen(false)
  }, [addTab])

  const openDownloadsPageRef = useRef(openDownloadsPage)
  openDownloadsPageRef.current = openDownloadsPage
  const clearDownloadsRef = useRef(clearDownloads)
  clearDownloadsRef.current = clearDownloads

  useEffect(() => {
    if (!canUseNativeDownloads) return

    const unsubscribeClosed = downloadsApi.onNativePopoverClosed(() => {
      setIsOpen(false)
    })
    const unsubscribeViewAll = downloadsApi.onNativeViewAll(() => {
      openDownloadsPageRef.current()
    })
    const unsubscribeCleared = downloadsApi.onNativeCleared(() => {
      clearDownloadsRef.current()
    })

    return () => {
      unsubscribeClosed()
      unsubscribeViewAll()
      unsubscribeCleared()
    }
  }, [downloadsApi, canUseNativeDownloads])

  const toggleDownloads = () => {
    if (window.browserShell.isTestBridgeEnabled) {
      openDownloadsPageRef.current()
      return
    }

    if (isOpen) {
      void downloadsApi.closeNativePopover()
      setIsOpen(false)
      return
    }

    const button = buttonRef.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const anchorX = window.screenX + rect.left + rect.width / 2
    const anchorY = window.screenY + rect.bottom
    const browserSurface = buildDownloadsBrowserSurface(activeTab)
    void downloadsApi.showNativePopover(anchorX, anchorY, browserSurface).then(({ success }) => {
      setIsOpen(success)
    })
  }

  useEffect(() => {
    if (!shouldShowDownloadsButton && isOpen) {
      setIsOpen(false)
    }
  }, [shouldShowDownloadsButton, isOpen])

  if (!shouldShowDownloadsButton || recentDownloads.length === 0 || !canUseNativeDownloads) return null

  return (
    <Tooltip title="Downloads">
      <button
        ref={buttonRef}
        type="button"
        className={`browser-downloads-trigger ${isOpen ? 'is-open' : ''}`}
        aria-label="Downloads"
        aria-expanded={isOpen}
        onClick={toggleDownloads}
        data-testid="browser-downloads-button"
      >
        <span className="browser-downloads-trigger-icon-stack">
          <DownloadTrayIcon
            className={`browser-downloads-trigger-icon ${showDownloadProgress ? 'is-active' : 'is-idle'}`}
            showCircle={!showDownloadProgress}
          />
          {isDownloadIconShimmering && (
            <DownloadTrayIcon
              className="browser-downloads-trigger-icon browser-downloads-trigger-icon-shimmer"
              showCircle={!showDownloadProgress}
              style={{
                '--browser-download-icon-shimmer-ms': `${DOWNLOADS_COMPLETION_SHIMMER_MS}ms`,
              } as React.CSSProperties}
            />
          )}
        </span>
        {showDownloadProgress && (
          <span
            className={`browser-downloads-trigger-progress ${isDownloadProgressCompleting ? 'is-completing' : ''}`}
            aria-hidden="true"
          >
            <span
              className="browser-downloads-trigger-progress-fill"
              style={isDownloadProgressCompleting
                ? {
                    '--browser-download-progress-start': Math.max(0, Math.min(1, downloadProgress)),
                    '--browser-download-progress-completion-ms': `${downloadProgressCompletionMs}ms`,
                  } as React.CSSProperties
                : { transform: `scaleX(${Math.max(0, Math.min(1, downloadProgress))})` }}
            />
          </span>
        )}
      </button>
    </Tooltip>
  )
}
