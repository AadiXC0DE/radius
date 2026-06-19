import * as React from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type {
  BrowserShellExtensionActionsChangedEvent,
  BrowserShellExtensionActionMetadata,
  BrowserShellExtensionActionInvocation,
  BrowserShellExtensionActionPopupClosedEvent,
} from '@shared/browser-extensions/action-contracts'

import { ExtensionActionButton } from './extension-action-button'
import {
  anchorRectFromElement,
  extensionManagementUrl,
  extensionTooltipLabel,
  rememberExtensionActionIcons,
  visibleActionIdentity,
} from '../lib/action-display'

const ACTION_REFRESH_INTERVAL_MS = 1500

export function ExtensionActionToolbar({
  onOpenUrl,
  tab,
}: {
  onOpenUrl?: (url: string) => Promise<unknown> | unknown
  tab: BrowserTab | null | undefined
}) {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const refreshGenerationRef = React.useRef(0)
  const [actions, setActions] = React.useState<BrowserShellExtensionActionMetadata[]>([])
  const [openPopup, setOpenPopup] = React.useState<BrowserShellExtensionActionInvocation | null>(null)
  const [executingExtensionId, setExecutingExtensionId] = React.useState<string | null>(null)

  const browserTabId = typeof tab?.browserTabId === 'number' && tab.browserTabId > 0
    ? tab.browserTabId
    : null

  const hideActionPopup = React.useCallback((extensionId?: string) => {
    setOpenPopup(null)
    void window.browserShell.extensionActions.hidePopup({ extensionId })
  }, [])

  const refreshActions = React.useCallback(async () => {
    const generation = ++refreshGenerationRef.current
    try {
      const response = await window.browserShell.extensionActions.list({ tabId: browserTabId })
      if (generation !== refreshGenerationRef.current) return
      if (!response.supported) {
        setActions([])
        return
      }
      if (response.error) {
        console.warn('[browser-shell] extension action list failed', response.error)
      }
      rememberExtensionActionIcons(response.actions)
      setActions(response.actions)
    } catch (error) {
      if (generation !== refreshGenerationRef.current) return
      console.warn('[browser-shell] extension action list failed', error)
      setActions([])
    }
  }, [browserTabId])

  React.useEffect(() => {
    hideActionPopup()
    void refreshActions()
    const timer = window.setInterval(() => {
      void refreshActions()
    }, ACTION_REFRESH_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [browserTabId, hideActionPopup, refreshActions, tab?.url, tab?.webContentsId])

  React.useEffect(() => {
    if (!openPopup) return undefined
    const closeOnOutsidePointer = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      hideActionPopup(openPopup.extensionId)
    }
    const closeOnOutsideFocus = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      hideActionPopup(openPopup.extensionId)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideActionPopup(openPopup.extensionId)
    }
    window.addEventListener('mousedown', closeOnOutsidePointer, true)
    window.addEventListener('focusin', closeOnOutsideFocus, true)
    window.addEventListener('keydown', closeOnEscape, true)
    return () => {
      window.removeEventListener('mousedown', closeOnOutsidePointer, true)
      window.removeEventListener('focusin', closeOnOutsideFocus, true)
      window.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [hideActionPopup, openPopup])

  React.useEffect(() => {
    return () => {
      void window.browserShell.extensionActions.hidePopup()
    }
  }, [])

  React.useEffect(() => {
    const unsubscribe = window.browserShell.extensionActions.onChanged(
      (event: BrowserShellExtensionActionsChangedEvent) => {
        if (event.action) {
          rememberExtensionActionIcons([event.action])
        }
        void refreshActions()
        setOpenPopup((current) => {
          if (!current) return current
          if (
            event.reason === 'extension-unloaded' &&
            event.extensionId === current.extensionId
          ) {
            void window.browserShell.extensionActions.hidePopup({
              extensionId: current.extensionId,
            })
            return null
          }
          if (event.action?.extensionId !== current.extensionId) {
            return current
          }
          const actionStillHostsPopup =
            event.action.enabled &&
            event.action.visible &&
            event.action.hasPopup &&
            event.action.popupUrl === current.popupUrl
          if (!actionStillHostsPopup) {
            void window.browserShell.extensionActions.hidePopup({
              extensionId: current.extensionId,
            })
          }
          return actionStillHostsPopup ? current : null
        })
      },
    )
    return unsubscribe
  }, [refreshActions])

  React.useEffect(() => {
    const unsubscribe = window.browserShell.extensionActions.onPopupClosed(
      (event: BrowserShellExtensionActionPopupClosedEvent) => {
        setOpenPopup((current) => {
          if (!current) return current
          if (event.extensionId && event.extensionId !== current.extensionId) return current
          return null
        })
      },
    )
    return unsubscribe
  }, [])

  const visibleActions = React.useMemo(
    () => actions.filter((action) => action.visible || !browserTabId),
    [actions, browserTabId],
  )

  const executeAction = React.useCallback(
    async (
      action: BrowserShellExtensionActionMetadata,
      buttonElement: HTMLButtonElement,
    ) => {
      if (executingExtensionId) return
      setExecutingExtensionId(action.extensionId)
      try {
        const response = await window.browserShell.extensionActions.execute({
          extensionId: action.extensionId,
          tabId: browserTabId,
        })
        if (!response.success || !response.result) {
          console.warn(
            '[browser-shell] extension action execute failed',
            response.error ?? action.extensionId,
          )
          return
        }
        if (response.result.action === 'popup' && response.result.popupUrl) {
          const popupResponse = await window.browserShell.extensionActions.showPopup({
            extensionId: response.result.extensionId,
            extensionName: response.result.extensionName,
            type: response.result.type,
            tabId: response.result.tabId,
            windowId: response.result.windowId,
            popupUrl: response.result.popupUrl,
            popupSurface: response.result.popupSurface,
            anchorRect: anchorRectFromElement(buttonElement),
          })
          if (popupResponse.success) {
            setOpenPopup(response.result)
          } else {
            console.warn(
              '[browser-shell] extension action popup failed',
              popupResponse.error ?? action.extensionId,
            )
            setOpenPopup(null)
          }
        } else {
          hideActionPopup()
        }
        await refreshActions()
      } catch (error) {
        console.warn('[browser-shell] extension action execute failed', error)
      } finally {
        setExecutingExtensionId(null)
      }
    },
    [browserTabId, executingExtensionId, hideActionPopup, refreshActions],
  )

  const showActionContextMenu = React.useCallback(
    async (
      action: BrowserShellExtensionActionMetadata,
      event: React.MouseEvent<HTMLButtonElement>,
    ) => {
      event.preventDefault()
      event.stopPropagation()
      try {
        const response = await window.browserShell.extensionActions.showContextMenu({
          extensionId: action.extensionId,
          extensionName: extensionTooltipLabel(action),
          screenX: event.screenX,
          screenY: event.screenY,
          canInspectPopup: openPopup?.extensionId === action.extensionId,
          canReadSiteData: false,
        })
        switch (response.action) {
          case 'remove': {
            hideActionPopup(action.extensionId)
            await window.browserShell.extensions.remove({ extensionId: action.extensionId })
            setActions((current) => current.filter((item) => item.extensionId !== action.extensionId))
            await refreshActions()
            break
          }
          case 'manage':
          case 'view-web-permissions':
            hideActionPopup(action.extensionId)
            await onOpenUrl?.(extensionManagementUrl(action))
            break
          case 'inspect-popup': {
            const inspected = await window.browserShell.extensionActions.inspectPopup({
              extensionId: action.extensionId,
            })
            if (!inspected.success) {
              console.warn(
                '[browser-shell] extension action popup inspection failed',
                inspected.error ?? action.extensionId,
              )
            }
            break
          }
          case null:
            break
        }
      } catch (error) {
        console.warn('[browser-shell] extension action context menu failed', error)
      }
    },
    [hideActionPopup, onOpenUrl, openPopup?.extensionId, refreshActions],
  )

  if (visibleActions.length === 0) return null

  return (
    <div ref={rootRef} className="relative flex shrink-0 items-center gap-1">
      {visibleActions.map((action) => {
        const disabled = !action.enabled || executingExtensionId === action.extensionId
        const popupOpen = openPopup?.extensionId === action.extensionId
        return (
          <ExtensionActionButton
            key={visibleActionIdentity(action)}
            action={action}
            disabled={disabled}
            popupOpen={popupOpen}
            onExecute={(selectedAction, buttonElement) => {
              void executeAction(selectedAction, buttonElement)
            }}
            onContextMenu={(selectedAction, event) => {
              void showActionContextMenu(selectedAction, event)
            }}
          />
        )
      })}
    </div>
  )
}
