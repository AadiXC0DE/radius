import {
  dialog,
  nativeImage,
  type BrowserWindow,
  type MessageBoxOptions,
} from 'electron'

import type {
  BrowserShellExtensionInstallConfirmRequest,
  BrowserShellExtensionInstallConfirmResponse,
} from '@shared/browser-extensions/install-contracts'
import {
  getNativeWorktreeDeleteDialogBridge,
  type ExtensionInstallDialogPayload,
} from '@main/features/worktrees/native-worktree-delete-dialog-bridge'

const FALLBACK_EXTENSION_NAME = 'this extension'
const MAX_ICON_BYTES = 512 * 1024
const RADIUS_LOGOMARK_SVG = `<svg width="313" height="292" viewBox="0 0 313 292" fill="none" color="#111827" xmlns="http://www.w3.org/2000/svg">
  <path d="M156.219 22.6675C97.9653 22.658 50.5874 28.4374 50.4072 33.6906C50.2318 38.9911 97.6144 42.0681 156.219 42.106C214.829 42.0728 262.211 38.9959 262.031 33.6906C261.851 28.4327 214.468 22.658 156.219 22.6675Z" fill="currentColor"/>
  <path d="M156.22 6.94726e-06C126.114 -0.00473416 101.668 2.41797 101.616 4.81697C101.564 7.2302 126.014 8.74261 156.22 8.74735C186.425 8.73786 210.875 7.22545 210.823 4.81697C210.771 2.41797 186.321 -0.00473416 156.22 6.94726e-06Z" fill="currentColor"/>
  <path d="M156.219 282.992C126.014 283.001 101.564 284.513 101.616 286.927C101.668 289.321 126.118 291.744 156.219 291.739C186.325 291.744 210.77 289.321 210.823 286.927C210.875 284.513 186.43 283.001 156.219 282.992ZM156.219 249.633C97.6097 249.671 50.2318 252.748 50.4072 258.049C50.5874 263.307 97.97 269.081 156.219 269.072C214.473 269.081 261.856 263.307 262.031 258.049C262.211 252.748 214.829 249.671 156.219 249.633Z" fill="currentColor"/>
  <path d="M262.292 158.922C261.728 158.983 261.728 159.799 262.292 159.865C290.222 163.009 307.522 167.38 307.475 172.244C307.399 178.374 279.692 184.249 237.937 187.7C237.359 187.748 237.354 188.596 237.937 188.644C273.012 191.673 295.774 196.661 295.646 202.587C295.475 209.993 259.504 217.285 208.661 220.385C208.059 220.423 208.073 221.31 208.675 221.334C252.009 222.813 282.029 226.151 281.892 230.768C281.698 237.036 225.425 243.816 156.229 243.811C87.0372 243.816 30.7603 237.036 30.5659 230.768C30.4284 226.151 60.4491 222.818 103.783 221.334C104.385 221.315 104.399 220.423 103.797 220.385C52.9487 217.289 16.9826 209.998 16.812 202.587C16.684 196.666 39.446 191.678 74.5207 188.644C75.0991 188.592 75.0944 187.748 74.5207 187.7C32.7658 184.249 5.05876 178.374 4.98765 172.244C4.93549 167.38 22.2358 163.013 50.1704 159.87C50.7346 159.808 50.7346 158.988 50.1704 158.926C19.3247 155.598 0.00474111 150.9 0 145.865C0 140.834 19.3058 136.141 50.1277 132.812C50.6919 132.751 50.6919 131.935 50.1277 131.869C22.2216 128.73 4.93549 124.359 4.98765 119.499C5.05876 113.364 32.7753 107.49 74.5492 104.043C75.1276 103.996 75.1323 103.147 74.5492 103.1C39.4602 100.07 16.684 95.0827 16.8167 89.1563C16.9874 81.7507 52.9629 74.4589 103.816 71.3582C104.418 71.3203 104.404 70.4337 103.802 70.41C60.4633 68.9307 30.4332 65.5977 30.5707 60.9799C30.765 54.7074 87.042 47.9324 156.234 47.9324C225.425 47.9324 281.702 54.7074 281.897 60.9799C282.034 65.5977 252.004 68.9307 208.666 70.41C208.063 70.4289 208.049 71.3203 208.651 71.3582C259.504 74.4589 295.48 81.7459 295.651 89.1563C295.779 95.0827 273.007 100.07 237.918 103.1C237.34 103.152 237.345 103.996 237.918 104.043C279.687 107.49 307.404 113.364 307.484 119.499C307.532 124.359 290.251 128.726 262.344 131.869C261.78 131.931 261.78 132.751 262.344 132.812C293.166 136.141 312.463 140.834 312.467 145.865C312.467 150.9 293.147 155.598 262.302 158.922H262.292Z" fill="currentColor"/>
</svg>`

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

function safeIconUrl(value: string | undefined): string | null {
  const trimmed = String(value || '').trim()
  if (!trimmed) return null
  if (/^(chrome-extension|data:image|https?):/i.test(trimmed)) return trimmed
  return null
}

function isDataImageUrl(value: string): boolean {
  return value.toLowerCase().startsWith('data:image/')
}

function normalizeDataImageUrl(value: string): string {
  const commaIndex = value.indexOf(',')
  if (commaIndex < 0) return value

  return `data:${value.slice(5, commaIndex).toLowerCase()}${value.slice(commaIndex)}`
}

function dataImagePayloadByteLength(dataUrl: string): number | undefined {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex < 0) return undefined

  const metadata = dataUrl.slice(0, commaIndex).toLowerCase()
  const payload = dataUrl.slice(commaIndex + 1)
  if (!metadata.startsWith('data:image/')) return undefined
  if (metadata.includes(';base64')) {
    const base64 = payload.replace(/\s/g, '')
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
    return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
  }
  return Buffer.byteLength(payload)
}

function isDataImageWithinLimit(dataUrl: string): boolean {
  const byteLength = dataImagePayloadByteLength(dataUrl)
  return Boolean(byteLength && byteLength <= MAX_ICON_BYTES)
}

function radiusIconDataUri(): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(RADIUS_LOGOMARK_SVG)}`
}

function normalizeImageDataUrl(dataUrl: string): string | undefined {
  const image = nativeImage.createFromDataURL(dataUrl)
  return image.isEmpty() ? undefined : image.toDataURL()
}

async function resolveFetchedIconDataUrl(
  parent: BrowserWindow,
  url: string,
): Promise<string | undefined> {
  try {
    const response = await parent.webContents.session.fetch(url)
    if (!response.ok) return undefined
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) {
      return undefined
    }

    const image = nativeImage.createFromBuffer(bytes)
    if (!image.isEmpty()) return image.toDataURL()

    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim()
    if (!mimeType?.startsWith('image/')) return undefined
    return `data:${mimeType};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}

async function resolveExtensionIconDataUrl(
  parent: BrowserWindow,
  request: BrowserShellExtensionInstallConfirmRequest,
): Promise<string | undefined> {
  const iconUrl = safeIconUrl(request.iconUrl)
  if (!iconUrl) return undefined
  if (isDataImageUrl(iconUrl)) {
    const dataUrl = normalizeDataImageUrl(iconUrl)
    if (!isDataImageWithinLimit(dataUrl)) return undefined
    return normalizeImageDataUrl(dataUrl) ?? dataUrl
  }
  return resolveFetchedIconDataUrl(parent, iconUrl)
}

function extensionInstallPayload(
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
  iconDataUrl?: string,
): ExtensionInstallDialogPayload {
  const extensionName = normalizeExtensionName(request)
  const warnings = normalizeWarnings(request)
  return {
    appIconDataUrl: normalizeImageDataUrl(radiusIconDataUri()) ?? radiusIconDataUri(),
    title: `Add "${extensionName}" to ${appName}?`,
    detail: extensionInstallDetail(warnings),
    ...(iconDataUrl ? { extensionIconDataUrl: iconDataUrl } : {}),
    permissions: warnings,
    primaryLabel: `Add to ${appName}`,
    primaryKind: 'primary',
    cancelLabel: 'Cancel',
    appearance: 'light',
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
    extensionInstallPayload(
      request,
      appName,
      await resolveExtensionIconDataUrl(parent, request),
    ),
  )

  if (decision === 'show-failed') {
    return showElectronFallbackDialog(parent, request, appName)
  }

  return { install: decision === 'accept' }
}
