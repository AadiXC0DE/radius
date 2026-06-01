import type {
  BrowserWindow} from 'electron';
import {
  Menu,
  type MenuItemConstructorOptions,
} from 'electron'

import type {
  BrowserShellExtensionActionContextMenuAction,
  BrowserShellExtensionActionContextMenuShowRequest,
  BrowserShellExtensionActionContextMenuShowResponse,
} from '@shared/extensions/action-contracts'

import { finiteNumberOrDefault } from './action-normalization'

function contextMenuLabel(value: unknown, fallback: string): string {
  const label = String(value ?? '').trim() || fallback
  return label.length > 80 ? `${label.slice(0, 77)}...` : label
}

function popupMenuPosition(
  window: BrowserWindow,
  screenX: unknown,
  screenY: unknown,
): { x: number; y: number } {
  const bounds = window.getBounds()
  return {
    x: Math.round(finiteNumberOrDefault(screenX, bounds.x) - bounds.x),
    y: Math.round(finiteNumberOrDefault(screenY, bounds.y) - bounds.y),
  }
}

export function showExtensionActionContextMenu(
  sourceWindow: BrowserWindow,
  request: BrowserShellExtensionActionContextMenuShowRequest,
): Promise<BrowserShellExtensionActionContextMenuShowResponse> {
  const extensionName = contextMenuLabel(request?.extensionName, 'Extension')
  const canInspectPopup = request?.canInspectPopup === true
  const canReadSiteData = request?.canReadSiteData === true

  return new Promise<BrowserShellExtensionActionContextMenuShowResponse>((resolve) => {
    let didResolve = false
    const resolveAction = (
      action: BrowserShellExtensionActionContextMenuAction | null,
    ) => {
      if (didResolve) return
      didResolve = true
      resolve({ action })
    }
    const items: MenuItemConstructorOptions[] = [
      {
        label: extensionName,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: canReadSiteData
          ? "Can Read and Change Site's Data"
          : "Can't Read or Change Site's Data",
        enabled: false,
      },
      {
        label: 'Remove from Sol',
        click: () => resolveAction('remove'),
      },
      { type: 'separator' },
      {
        label: 'Manage Extension',
        click: () => resolveAction('manage'),
      },
      {
        label: 'View Web Permissions',
        click: () => resolveAction('view-web-permissions'),
      },
      { type: 'separator' },
      {
        label: 'Inspect Popup',
        enabled: canInspectPopup,
        click: () => resolveAction('inspect-popup'),
      },
    ]

    const menu = Menu.buildFromTemplate(items)
    menu.popup({
      window: sourceWindow,
      ...popupMenuPosition(sourceWindow, request?.screenX, request?.screenY),
      callback: () => resolveAction(null),
    })
  })
}
