import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const CHOOSERS_SHOW_DIALOG_CHANNEL = 'browser-shell:choosers:show-dialog'
export const CHOOSERS_UPDATE_DIALOG_CHANNEL = 'browser-shell:choosers:update-dialog'
export const CHOOSERS_HIDE_DIALOG_CHANNEL = 'browser-shell:choosers:hide-dialog'

export type BrowserShellChooserKind =
  | 'bluetooth-device'
  | 'client-certificate'
  | 'hid-device'
  | 'serial-port'
  | 'usb-device'

export interface BrowserShellChooserDevice {
  deviceId: string
  name: string
  vendorId?: number
  productId?: number
  serialNumber?: string
  metadata?: Record<string, unknown>
}

export interface BrowserShellChooserCertificate {
  certIndex: number
  subject: string
  issuer: string
  validNotBefore: string
  validNotAfter: string
  serialNumber: string
  fingerprintSha256: string
}

export interface BrowserShellChooserDialogRequest {
  promptId?: string
  kind: BrowserShellChooserKind
  origin: string
  browserSurface?: BrowserShellBrowserSurface
  devices?: BrowserShellChooserDevice[]
  certificates?: BrowserShellChooserCertificate[]
  host?: string
  port?: number
}

export type BrowserShellChooserDialogResponse =
  | { action: 'cancel' }
  | { action: 'select-certificate'; certIndex: number }
  | { action: 'select-device'; deviceId: string }
