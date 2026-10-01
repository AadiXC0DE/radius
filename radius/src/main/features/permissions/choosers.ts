import { BrowserWindow, dialog, ipcMain } from 'electron'

import {
  CHOOSERS_HIDE_DIALOG_CHANNEL,
  CHOOSERS_SHOW_DIALOG_CHANNEL,
  type BrowserShellChooserCertificate,
  type BrowserShellChooserDialogRequest,
  type BrowserShellChooserDialogResponse,
} from '@shared/choosers/contracts'
import { getNativeChooserDialogBridge } from '@main/features/permissions/native-chooser-dialog-bridge'

function displayOrigin(origin: string | undefined): string {
  if (!origin) return 'this site'
  try {
    return new URL(origin).host || origin
  } catch {
    return origin
  }
}

// Only the TLS client certificate chooser is rendered by Radius. USB / HID /
// Serial / Bluetooth device requests inside a ContentView open Chromium's
// native device chooser dialog in the Electron fork.
function chooserTitle(kind: string): string {
  switch (kind) {
    case 'client-certificate':
      return 'Choose certificate'
    default:
      return 'Choose item'
  }
}

function certificateLabel(certificate: BrowserShellChooserCertificate): string {
  return certificate.subject || certificate.issuer || `Certificate ${certificate.certIndex + 1}`
}

function tracePermissionSiteChooser(
  message: string,
  data: Record<string, unknown> = {},
): void {
  console.info('[permission-site-trace][radius.main.choosers]', message, data)
}

export async function showChooserFallbackDialog(
  sourceWindow: BrowserWindow,
  request: BrowserShellChooserDialogRequest,
  signal?: AbortSignal,
): Promise<BrowserShellChooserDialogResponse> {
  const items: BrowserShellChooserCertificate[] = request.certificates ?? []
  const itemLabels = items.map(certificateLabel)
  const buttons = [...itemLabels, 'Cancel']
  const cancelId = Math.max(0, buttons.length - 1)

  const result = await dialog.showMessageBox(sourceWindow, {
    signal,
    type: 'question',
    title: chooserTitle(request.kind),
    message: chooserTitle(request.kind),
    detail: `${displayOrigin(request.origin)} requested access.`,
    buttons: buttons.length ? buttons : ['Cancel'],
    cancelId,
    defaultId: itemLabels.length ? 0 : cancelId,
    noLink: true,
  })

  tracePermissionSiteChooser('fallback chooser dialog closed', {
    windowId: sourceWindow.id,
    promptId: request.promptId,
    kind: request.kind,
    responseIndex: result.response,
    cancelled: result.response < 0 || result.response >= itemLabels.length,
  })

  if (result.response < 0 || result.response >= itemLabels.length) {
    return { action: 'cancel' }
  }

  const certificate = items[result.response]
  return typeof certificate?.certIndex === 'number'
    ? { action: 'select-certificate', certIndex: certificate.certIndex }
    : { action: 'cancel' }
}

export function registerChooserHandlers(): void {
  const nativeBridge = getNativeChooserDialogBridge()

  ipcMain.handle(
    CHOOSERS_SHOW_DIALOG_CHANNEL,
    async (
      event,
      request: BrowserShellChooserDialogRequest,
    ): Promise<BrowserShellChooserDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        tracePermissionSiteChooser('chooser IPC cancelled: missing source window', {
          senderId: event.sender.id,
          kind: request?.kind,
          origin: request?.origin,
        })
        return { action: 'cancel' }
      }

      const promptId = request.promptId || `chooser-${Date.now()}-${Math.random().toString(36).slice(2)}`
      const normalizedRequest: BrowserShellChooserDialogRequest = {
        ...request,
        promptId,
      }
      tracePermissionSiteChooser('chooser IPC received', {
        senderId: event.sender.id,
        windowId: sourceWindow.id,
        promptId,
        kind: normalizedRequest.kind,
        origin: normalizedRequest.origin,
        itemCount: normalizedRequest.certificates?.length ?? 0,
        nativeAvailable: nativeBridge.isAvailable(),
      })

      if (nativeBridge.isAvailable()) {
        const nativeResponse = await nativeBridge.showChooserDialog(
          promptId,
          sourceWindow.getNativeWindowHandle(),
          normalizedRequest,
        )
        if (nativeResponse !== 'show-failed') {
          tracePermissionSiteChooser('chooser returning native response', {
            senderId: event.sender.id,
            windowId: sourceWindow.id,
            promptId,
            kind: normalizedRequest.kind,
            action: nativeResponse.action,
          })
          return nativeResponse
        }
        tracePermissionSiteChooser('native chooser show failed; using fallback', {
          senderId: event.sender.id,
          windowId: sourceWindow.id,
          promptId,
          kind: normalizedRequest.kind,
        })
      }

      return showChooserFallbackDialog(sourceWindow, normalizedRequest)
    },
  )

  ipcMain.handle(
    CHOOSERS_HIDE_DIALOG_CHANNEL,
    (_event, promptId: string): boolean => {
      if (!promptId) return false
      return nativeBridge.hideChooserDialog(promptId)
    },
  )
}
