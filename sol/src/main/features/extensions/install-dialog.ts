import {
  dialog,
  nativeTheme,
  type BrowserWindow,
  type MessageBoxOptions,
} from 'electron'

import type {
  BrowserShellExtensionInstallConfirmRequest,
  BrowserShellExtensionInstallConfirmResponse,
} from '@shared/extensions/install-contracts'
import {
  getNativeWorktreeDeleteDialogBridge,
  type ExtensionInstallDialogPayload,
} from '@main/features/worktrees/native-worktree-delete-dialog-bridge'

const FALLBACK_EXTENSION_NAME = 'this extension'

// Reuse the AppKit sibling overlay that powers worktree create/delete dialogs;
// renderer or transparent-window prompts can lose to active <contentview> tabs.

function normalizeText(value: unknown): string {
  return String(value || '').trim().replace(/\s+/g, ' ')
}

function normalizeExtensionName(
  request: BrowserShellExtensionInstallConfirmRequest,
): string {
  return normalizeText(request?.name) || FALLBACK_EXTENSION_NAME
}

function normalizeWarnings(
  request: BrowserShellExtensionInstallConfirmRequest,
): string[] {
  if (!Array.isArray(request?.warnings)) return []
  return request.warnings
    .map((warning) => normalizeText(warning))
    .filter(Boolean)
}

function extensionInstallDetail(warnings: readonly string[]): string {
  if (warnings.length === 0) {
    return 'This extension did not request special permissions.'
  }

  return [
    'It can:',
    ...warnings.map((warning) => `- ${warning}`),
  ].join('\n')
}

function extensionInstallPayload(
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
): ExtensionInstallDialogPayload {
  const extensionName = normalizeExtensionName(request)
  const warnings = normalizeWarnings(request)
  return {
    title: `Add "${extensionName}" to ${appName}?`,
    detail: extensionInstallDetail(warnings),
    primaryLabel: `Add to ${appName}`,
    primaryKind: 'primary',
    cancelLabel: 'Cancel',
    appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  }
}

async function showElectronFallbackDialog(
  parent: BrowserWindow | undefined,
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
): Promise<BrowserShellExtensionInstallConfirmResponse> {
  const payload = extensionInstallPayload(request, appName)
  const options: MessageBoxOptions = {
    type: 'question',
    title: 'Add extension',
    message: payload.title,
    detail: payload.detail,
    buttons: ['Cancel', payload.primaryLabel],
    defaultId: 1,
    cancelId: 0,
    noLink: true,
  }
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)

  return { install: result.response === 1 }
}

export async function showExtensionInstallDialog(
  sourceWindow: BrowserWindow | null,
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
): Promise<BrowserShellExtensionInstallConfirmResponse> {
  const parent = sourceWindow && !sourceWindow.isDestroyed()
    ? sourceWindow
    : undefined
  const bridge = getNativeWorktreeDeleteDialogBridge()

  if (
    !parent ||
    parent.isDestroyed() ||
    !bridge.isExtensionInstallAvailable()
  ) {
    return showElectronFallbackDialog(parent, request, appName)
  }

  const decision = await bridge.showExtensionInstallDialog(
    `extension-install-dialog-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    parent.getNativeWindowHandle(),
    extensionInstallPayload(request, appName),
  )

  return { install: decision === 'accept' }
}
