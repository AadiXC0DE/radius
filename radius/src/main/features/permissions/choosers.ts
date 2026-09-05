import { BrowserWindow, dialog, ipcMain } from 'electron'

import {
  CHOOSERS_HIDE_DIALOG_CHANNEL,
  CHOOSERS_SHOW_DIALOG_CHANNEL,
  CHOOSERS_UPDATE_DIALOG_CHANNEL,
  type BrowserShellChooserCertificate,
  type BrowserShellChooserDevice,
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

function chooserTitle(kind: string): string {
  switch (kind) {
    case 'bluetooth-device':
      return 'Choose Bluetooth device'
    case 'client-certificate':
      return 'Choose certificate'
    case 'hid-device':
      return 'Choose HID device'
    case 'serial-port':
      return 'Choose serial port'
    case 'usb-device':
      return 'Choose USB device'
    default:
      return 'Choose item'
  }
}

function deviceLabel(device: BrowserShellChooserDevice): string {
  const name = device.name || device.deviceId || 'Unnamed device'
  const ids = [
    typeof device.vendorId === 'number' ? device.vendorId.toString(16).padStart(4, '0') : '',
    typeof device.productId === 'number' ? device.productId.toString(16).padStart(4, '0') : '',
  ].filter(Boolean)
  return ids.length ? `${name} (${ids.join(':')})` : name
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
  const isCertificate = request.kind === 'client-certificate'
  const items = isCertificate
    ? request.certificates ?? []
    : request.devices ?? []
  const itemLabels = isCertificate
    ? (items as BrowserShellChooserCertificate[]).map(certificateLabel)
    : (items as BrowserShellChooserDevice[]).map(deviceLabel)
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

  if (isCertificate) {
    const certificate = (items as BrowserShellChooserCertificate[])[result.response]
    return typeof certificate?.certIndex === 'number'
      ? { action: 'select-certificate', certIndex: certificate.certIndex }
      : { action: 'cancel' }
  }

  const device = (items as BrowserShellChooserDevice[])[result.response]
  return device?.deviceId
    ? { action: 'select-device', deviceId: device.deviceId }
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
        itemCount: normalizedRequest.kind === 'client-certificate'
          ? normalizedRequest.certificates?.length ?? 0
          : normalizedRequest.devices?.length ?? 0,
        isCertificate: normalizedRequest.kind === 'client-certificate',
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
    CHOOSERS_UPDATE_DIALOG_CHANNEL,
    (_event, promptId: string, request: BrowserShellChooserDialogRequest): boolean => {
      if (!promptId) return false
      return nativeBridge.updateChooserDialog(promptId, {
        ...request,
        promptId,
      })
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
