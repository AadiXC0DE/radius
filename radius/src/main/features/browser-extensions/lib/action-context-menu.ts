import {
  type BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
} from 'electron'

import type {
  BrowserShellExtensionActionMenuItem,
  BrowserShellExtensionActionMenuShowRequest,
  BrowserShellExtensionActionMenuShowResponse,
  BrowserShellExtensionActionContextMenuAction,
  BrowserShellExtensionActionContextMenuShowRequest,
  BrowserShellExtensionActionContextMenuShowResponse,
} from '@shared/browser-extensions/action-contracts'
import { createMacNativeSettingsBridge } from '@main/features/settings/native-settings-bridge'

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

function normalizeMenuActions(
  actions: unknown,
): BrowserShellExtensionActionMenuItem[] {
  if (!Array.isArray(actions)) return []
  const seen = new Set<string>()
  const normalized: BrowserShellExtensionActionMenuItem[] = []
  for (const raw of actions) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<BrowserShellExtensionActionMenuItem>
    const extensionId = typeof item.extensionId === 'string'
      ? item.extensionId.trim()
      : ''
    if (!extensionId || seen.has(extensionId)) continue
    seen.add(extensionId)
    normalized.push({
      extensionId,
      extensionName: typeof item.extensionName === 'string' && item.extensionName.trim()
        ? item.extensionName.trim()
        : extensionId,
      title: typeof item.title === 'string' && item.title.trim()
        ? item.title.trim()
        : '',
      enabled: item.enabled !== false,
      pinned: item.pinned === true,
    })
  }
  return normalized
}

export function showExtensionActionsMenu(
  sourceWindow: BrowserWindow,
  request: BrowserShellExtensionActionMenuShowRequest,
): Promise<BrowserShellExtensionActionMenuShowResponse> {
  const actions = normalizeMenuActions(request?.actions)
  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) return Promise.resolve({ action: null })

  try {
    const bounds = sourceWindow.getBounds()
    const result = bridge.showExtensionActionsMenu({
      kind: request?.kind === 'pinning' ? 'pinning' : 'actions',
      actions,
      screenX: finiteNumberOrDefault(request?.screenX, bounds.x),
      screenY: finiteNumberOrDefault(request?.screenY, bounds.y),
    })
    return Promise.resolve({
      action: result.action,
      ...(result.extensionId ? { extensionId: result.extensionId } : {}),
    })
  } catch (error) {
    console.error('[browser-shell] extension actions AppKit menu failed', error)
    return Promise.resolve({ action: null })
  }
}

export function showExtensionActionContextMenu(
  sourceWindow: BrowserWindow,
  request: BrowserShellExtensionActionContextMenuShowRequest,
): Promise<BrowserShellExtensionActionContextMenuShowResponse> {
  const extensionId = typeof request?.extensionId === 'string'
    ? request.extensionId.trim()
    : ''
  const extensionName = contextMenuLabel(request?.extensionName, 'Extension')
  const pinned = request?.pinned === true
  const canInspectPopup = request?.canInspectPopup === true
  const canReadSiteData = request?.canReadSiteData === true
  const actionItems = normalizeMenuActions(request?.actions)

  return new Promise<BrowserShellExtensionActionContextMenuShowResponse>((resolve) => {
    let didResolve = false
    const resolveAction = (
      action: BrowserShellExtensionActionContextMenuAction | null,
      selectedExtensionId = extensionId,
    ) => {
      if (didResolve) return
      didResolve = true
      resolve({
        action,
        ...(action && selectedExtensionId ? { extensionId: selectedExtensionId } : {}),
      })
    }
    const items: MenuItemConstructorOptions[] = [
      {
        label: extensionName,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: pinned ? 'Unpin from Toolbar' : 'Pin to Toolbar',
        click: () => resolveAction(pinned ? 'unpin' : 'pin'),
      },
      ...(actionItems.length > 0
        ? [
            {
              label: 'Extensions',
              submenu: actionItems.map((item) => ({
                label: contextMenuLabel(item.extensionName || item.title, item.extensionId),
                type: 'checkbox' as const,
                checked: item.pinned,
                click: () => resolveAction(item.pinned ? 'unpin' : 'pin', item.extensionId),
              })),
            },
          ]
        : []),
      { type: 'separator' },
      {
        label: canReadSiteData
          ? "Can Read and Change Site's Data"
          : "Can't Read or Change Site's Data",
        enabled: false,
      },
      {
        label: 'Remove from Radius',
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
