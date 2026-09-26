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
import { getNativeBrowserShellBridge } from '@main/features/native-shell/native-browser-shell-bridge'
import { getNativeBrowserShellIdForWebContents } from '@main/features/native-shell/native-browser-shell'

interface ActiveChooserDialog {
  dismiss: () => boolean
  promptId: string
  update: (request: BrowserShellChooserDialogRequest) => boolean
}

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

async function showChooserFallbackDialog(
  sourceWindow: BrowserWindow,
  request: BrowserShellChooserDialogRequest,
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
  const legacyBridge = getNativeChooserDialogBridge()
  const nativeShellBridge = getNativeBrowserShellBridge()
  const allowLegacyPresenter = process.env.RADIUS_NATIVE_CHOOSER_FALLBACK !== '0'
  const activeDialogs = new Map<string, ActiveChooserDialog>()
  const activeDialogKeyBySender = new Map<number, string>()

  const dialogKey = (senderId: number, promptId: string): string => `${senderId}:${promptId}`

  const dismissSenderDialog = (senderId: number): void => {
    const key = activeDialogKeyBySender.get(senderId)
    if (key) activeDialogs.get(key)?.dismiss()
  }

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
      const sender = event.sender
      const senderId = sender.id
      const nativeShellId = getNativeBrowserShellIdForWebContents(sender)
      const useSwiftPresenter = Boolean(
        process.env.RADIUS_SWIFT_CHOOSER_DIALOG !== '0'
        && nativeShellId
        && nativeShellBridge.isChooserDialogAvailable(),
      )
      tracePermissionSiteChooser('chooser IPC received', {
        senderId,
        windowId: sourceWindow.id,
        promptId,
        kind: normalizedRequest.kind,
        origin: normalizedRequest.origin,
        itemCount: normalizedRequest.kind === 'client-certificate'
          ? normalizedRequest.certificates?.length ?? 0
          : normalizedRequest.devices?.length ?? 0,
        isCertificate: normalizedRequest.kind === 'client-certificate',
        swiftAvailable: nativeShellBridge.isChooserDialogAvailable(),
        legacyAvailable: legacyBridge.isAvailable(),
      })

      dismissSenderDialog(senderId)

      let presenter: {
        responsePromise: Promise<BrowserShellChooserDialogResponse>
        updatePresenter: (request: BrowserShellChooserDialogRequest) => boolean
        hidePresenter: () => boolean
      } | null = null

      if (useSwiftPresenter && nativeShellId) {
        const responsePromise = nativeShellBridge.showChooserDialog(
          nativeShellId,
          promptId,
          normalizedRequest,
        )
        if (responsePromise) {
          presenter = {
            responsePromise,
            updatePresenter: (nextRequest) => nativeShellBridge.updateChooserDialog(
              nativeShellId,
              promptId,
              nextRequest,
            ),
            hidePresenter: () => nativeShellBridge.hideChooserDialog(
              nativeShellId,
              promptId,
            ),
          }
        }
      }

      if (!presenter && allowLegacyPresenter && legacyBridge.isAvailable()) {
        const legacyPromptId = `${senderId}:${promptId}`
        const responsePromise = legacyBridge.showChooserDialog(
          legacyPromptId,
          sourceWindow.getNativeWindowHandle(),
          normalizedRequest,
        )
        if (responsePromise !== 'show-failed') {
          presenter = {
            responsePromise,
            updatePresenter: (nextRequest) => legacyBridge.updateChooserDialog(
              legacyPromptId,
              nextRequest,
            ),
            hidePresenter: () => legacyBridge.hideChooserDialog(legacyPromptId),
          }
        }
      }

      if (!presenter) {
        if (!allowLegacyPresenter) return { action: 'cancel' }
        return showChooserFallbackDialog(sourceWindow, normalizedRequest)
      }

      return await new Promise<BrowserShellChooserDialogResponse>((resolve) => {
        const key = dialogKey(senderId, promptId)
        let settled = false
        let activeDialog: ActiveChooserDialog

        const cleanup = (): void => {
          sender.removeListener('destroyed', dismiss)
          sourceWindow.removeListener('close', dismiss)
          if (activeDialogs.get(key) === activeDialog) {
            activeDialogs.delete(key)
            if (activeDialogKeyBySender.get(senderId) === key) {
              activeDialogKeyBySender.delete(senderId)
            }
          }
        }
        const settle = (response: BrowserShellChooserDialogResponse): void => {
          if (settled) return
          settled = true
          cleanup()
          tracePermissionSiteChooser('chooser returning native response', {
            senderId,
            windowId: sourceWindow.id,
            promptId,
            kind: normalizedRequest.kind,
            action: response.action,
          })
          resolve(response)
        }
        const dismiss = (): boolean => {
          if (settled) return false
          let hidden = false
          try {
            hidden = presenter?.hidePresenter() ?? false
          } catch (error) {
            console.error('[browser-shell] chooser dismiss failed', error)
          }
          settle({ action: 'cancel' })
          return hidden
        }

        activeDialog = {
          dismiss,
          promptId,
          update: (nextRequest) => presenter?.updatePresenter({
            ...nextRequest,
            promptId,
          }) ?? false,
        }
        activeDialogs.set(key, activeDialog)
        activeDialogKeyBySender.set(senderId, key)
        sender.once('destroyed', dismiss)
        sourceWindow.once('close', dismiss)
        void presenter.responsePromise.then(settle, (error) => {
          console.error('[browser-shell] chooser presenter failed', error)
          settle({ action: 'cancel' })
        })
      })
    },
  )

  ipcMain.handle(
    CHOOSERS_UPDATE_DIALOG_CHANNEL,
    (event, promptId: string, request: BrowserShellChooserDialogRequest): boolean => {
      if (!promptId) return false
      return activeDialogs.get(dialogKey(event.sender.id, promptId))?.update({
        ...request,
        promptId,
      }) ?? false
    },
  )

  ipcMain.handle(
    CHOOSERS_HIDE_DIALOG_CHANNEL,
    (event, promptId: string): boolean => {
      if (!promptId) return false
      return activeDialogs.get(dialogKey(event.sender.id, promptId))?.dismiss() ?? false
    },
  )
}
