import { BrowserWindow, dialog, ipcMain } from 'electron'

import {
  CHOOSERS_SHOW_DIALOG_CHANNEL,
  type BrowserShellChooserCertificate,
  type BrowserShellChooserDevice,
  type BrowserShellChooserDialogRequest,
  type BrowserShellChooserDialogResponse,
} from '@shared/choosers/contracts'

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

export function registerChooserHandlers(): void {
  ipcMain.handle(
    CHOOSERS_SHOW_DIALOG_CHANNEL,
    async (
      event,
      request: BrowserShellChooserDialogRequest,
    ): Promise<BrowserShellChooserDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }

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
        type: 'question',
        title: chooserTitle(request.kind),
        message: chooserTitle(request.kind),
        detail: `${displayOrigin(request.origin)} requested access.`,
        buttons: buttons.length ? buttons : ['Cancel'],
        cancelId,
        defaultId: itemLabels.length ? 0 : cancelId,
        noLink: true,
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
    },
  )
}
