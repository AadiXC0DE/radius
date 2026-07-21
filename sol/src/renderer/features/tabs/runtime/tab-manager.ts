import type { BrowserShellBrowserSurface } from '../../../../shared/browser-surfaces/contracts.ts'
import type {
  BrowserShellFileDialogRequest,
  BrowserShellFileDialogResponse,
} from '../../../../shared/files/contracts.ts'
import type {
  DownloadsShowWarningRequest,
  DownloadsWarningKind,
} from '../../../../shared/downloads/contracts.ts'
import {
  resolveInternalPageAlias,
  resolveNewtabLoadTarget,
  toUserFacingInternalPageUrl,
} from '../../../../shared/internal-pages/urls.ts'
import {
  shouldOpenNavigationAsPagePopup,
  type BrowserShellPagePopupWindowFeatures,
} from '../../../../shared/tabs/page-popup.ts'
import {
  resolveSolWebUiBranding,
  type SolWebUiBrandingOptions,
} from '../../../shared/browser-branding.ts'
import {
  permissionSiteTrace,
  summarizePromptPayload,
} from '../../../shared/permission-site-trace'
import { respondToBrowserSurfacePrompt } from '../../browser-surfaces/browser-surface-prompt-router'
import { requestContentViewHtmlFullscreenSync } from '../../contentview/lib/html-fullscreen-events'
import { installSolCoreSurfaceHostApiBridge } from '../../sol-core-surfaces/host-api-bridge'
import { metadataWithSolCoreSurfaceInstance } from '../../../../shared/sol-core-surfaces/surface-metadata.ts'

export type WebContentsHandle = ElectronWebContents

export const SOL_CONTENT_WEB_PREFERENCES = 'enableBlinkFeatures=WebBluetooth,AIPromptAPI,plugins=yes'

export interface WebContentsObservedState extends ElectronWebContentsObservedState {
  readonly url?: string
  readonly title?: string
  readonly loading?: boolean
  readonly loadProgress?: number
  readonly canGoBack?: boolean
  readonly canGoForward?: boolean
  readonly devToolsOpened?: boolean
  readonly ready?: boolean
  readonly favicons?: readonly unknown[]
  readonly favicon?: unknown
  readonly browserTabId?: number
  readonly openerTabId?: number
  readonly browserWindowId?: number
  readonly pinned?: boolean
  readonly highlighted?: boolean
  readonly groupId?: number
  readonly frozen?: boolean
  readonly discarded?: boolean
  readonly needsAttention?: boolean
  readonly autoDiscardable?: boolean
  readonly audible?: boolean
  readonly muted?: boolean
  readonly mediaCapture?: unknown
  readonly topEdgeColor?: string | null
}

export interface TabManagerSnapshot {
  readonly tabs: readonly WebContentsHandle[]
  readonly observedStates: ReadonlyMap<WebContentsHandle, WebContentsObservedState>
}

type PasswordPromptCapableWebContents = WebContentsHandle & {
  passwords?: {
    setSavePromptEnabled?: (enabled: boolean) => Promise<void>
    onSaveRequest?: (handler: (event: PasswordSaveRequestEvent) => void) => () => void
  }
}

export type PasswordSaveDecision = 'save' | 'decline' | 'never'

export interface PasswordSaveRequestEvent {
  origin: string
  username: string
  isUpdate: boolean
  existingId?: string
  preventDefault?: () => void
  resolve?: (decision: boolean | PasswordSaveDecision) => void
}

export interface BrowserPasswordSavePromptRequest {
  id: string
  webContents: WebContentsHandle
  origin: string
  username: string
  isUpdate: boolean
  existingId?: string
  resolve: (decision: PasswordSaveDecision) => void
}

export const BROWSER_PASSWORD_SAVE_REQUEST_EVENT = 'browser-shell:password-save-request'

type InstalledWebAppRecord = {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  scope?: string
  startUrl?: string
  themeColor?: string
}

type PwaCapableWebContents = WebContentsHandle & {
  pwa?: {
    findLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
    getInstalled?: () => Promise<InstalledWebAppRecord[]>
  }
  pwaFindLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
}

type ScriptCapableWebContents = WebContentsHandle & {
  executeJavaScript?: (code: string) => Promise<unknown>
}

let browserDisplayNamePromise: Promise<string> | null = null
const extensionPageFaviconCache = new Map<string, string | null>()

function getWebContentsNamespace(): ElectronWebContentsNamespace {
  if (
    typeof window === 'undefined' ||
    !window.webContents ||
    typeof window.webContents.createTab !== 'function' ||
    typeof window.webContents.moveTabs !== 'function' ||
    typeof window.webContents.moveSplitTab !== 'function' ||
    typeof window.webContents.duplicateTab !== 'function' ||
    typeof window.webContents.splitTabWithNewTab !== 'function' ||
    typeof window.webContents.performTabTransaction !== 'function' ||
    typeof window.webContents.setTabPinned !== 'function' ||
    typeof window.webContents.groupTabs !== 'function' ||
    typeof window.webContents.ungroupTabs !== 'function' ||
    typeof window.webContents.getAll !== 'function' ||
    typeof window.webContents.fromId !== 'function'
  ) {
    throw new Error(
      '[tab-manager] required fork tab APIs are not available; Electron renderer init must run first.',
    )
  }
  return window.webContents
}

export interface TabManagerOptions {
  partition?: string
  defaultUrl?: string
  allowChromeHistory?: boolean
  allowChromeSettings?: boolean
  allowChromeWebUI?: boolean
  onChange?: (tabs: readonly WebContentsHandle[]) => void
  browserName?: string
  browserLogo?: string
}

type Listener = () => void
type TabListener = (tab: WebContentsHandle) => void
type PopupOpenHandler = (event: {
  source: WebContentsHandle
  webContents: WebContentsHandle
  url: string
  disposition: string
}) => void

type PromptRequestEvent = Event & {
  id?: string
  kind?: string
  origin?: string
  defaultAction?: string
  timeoutMs?: number
  payload?: unknown
  respond?: (response: unknown) => Promise<void> | void
}

interface PerTabSubscription {
  cleanups: Array<() => void>
}

function randomRequestId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}:${crypto.randomUUID()}`
  }
  return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2)}`
}

function tracePromptBase(
  prompt: PromptRequestEvent,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id: prompt.id,
    kind: prompt.kind,
    origin: prompt.origin,
    defaultAction: prompt.defaultAction,
    timeoutMs: prompt.timeoutMs,
    hasRespond: typeof prompt.respond === 'function',
    payload: summarizePromptPayload(payload),
  }
}

function scheduleManagerSnapshotEmit(callback: () => void): void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => callback())
    return
  }
  setTimeout(callback, 0)
}

type TabAttachOptions = {
  initialObservedState?: WebContentsObservedState
  seedFromNative?: boolean
  index?: number
  active?: boolean
  opener?: BrowserShellElectronWebContentsRef | null
  placement?: BrowserShellElectronWebContentsPlacement
  group?: BrowserShellElectronWebContentsCreateTabGroup
  pinned?: boolean
  muted?: boolean
  metadata?: unknown
}

type ContiguousTabBlockMove = {
  direction: 'left' | 'right'
  handles: readonly WebContentsHandle[]
  targetIndex: number
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length &&
      left.every((item, index) => valuesEqual(item, right[index]))
  }
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    Object.getPrototypeOf(left) === Object.prototype &&
    Object.getPrototypeOf(right) === Object.prototype
  ) {
    const leftRecord = left as Record<string, unknown>
    const rightRecord = right as Record<string, unknown>
    const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)])
    for (const key of keys) {
      if (!valuesEqual(leftRecord[key], rightRecord[key])) return false
    }
    return true
  }
  return false
}

function webContentsRefId(ref: BrowserShellElectronWebContentsRef): number {
  return typeof ref === 'number' ? ref : ref.id
}

function localPlacementIndex(
  placement: BrowserShellElectronWebContentsPlacement | undefined,
  handles: readonly WebContentsHandle[],
  fallback: number,
): number {
  if (placement === undefined || placement === 'end') return fallback
  if (placement === 'start') return 0
  if (typeof placement === 'number') {
    return Math.max(0, Math.min(handles.length, Math.floor(placement)))
  }
  if ('index' in placement) {
    return Math.max(0, Math.min(handles.length, Math.floor(placement.index)))
  }

  const refId = webContentsRefId('before' in placement ? placement.before : placement.after)
  const refIndex = handles.findIndex((handle) => handle.id === refId)
  if (refIndex < 0) return fallback
  return 'before' in placement ? refIndex : refIndex + 1
}

type Mutable<T> = {
  -readonly [Key in keyof T]: T[Key]
}

function readInitialObservedState(wc: WebContentsHandle): WebContentsObservedState {
  const typed = wc as WebContentsHandle & {
    readonly loadProgress?: number
    readonly devToolsOpened?: boolean
    readonly browserTabId?: number
    readonly browserWindowId?: number
    readonly openerTabId?: number
    readonly pinned?: boolean
    readonly highlighted?: boolean
    readonly groupId?: number
    readonly frozen?: boolean
    readonly discarded?: boolean
    readonly needsAttention?: boolean
    readonly autoDiscardable?: boolean
    readonly audible?: boolean
    readonly muted?: boolean
    readonly mediaCapture?: unknown
    readonly topEdgeColor?: string | null
    readonly metadata?: unknown
    getBrowserIdentity?: () => { browserTabId?: number; browserWindowId?: number }
  }
  const state: Mutable<Partial<WebContentsObservedState>> = {}
  try {
    if (typeof wc.url === 'string') state.url = toUserFacingInternalPageUrl(wc.url)
  } catch {
    // Some bridged getters may synchronously cross process boundaries.
  }
  try {
    if (typeof wc.title === 'string') state.title = wc.title
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof wc.loading === 'boolean') state.loading = wc.loading
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.loadProgress === 'number') state.loadProgress = typed.loadProgress
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof wc.canGoBack === 'boolean') state.canGoBack = wc.canGoBack
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof wc.canGoForward === 'boolean') state.canGoForward = wc.canGoForward
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.devToolsOpened === 'boolean') state.devToolsOpened = typed.devToolsOpened
  } catch {
    // Best-effort cache seed.
  }
  try {
    const identity = typed.getBrowserIdentity?.()
    if (typeof typed.browserTabId === 'number') {
      state.browserTabId = typed.browserTabId
    } else if (typeof identity?.browserTabId === 'number') {
      state.browserTabId = identity.browserTabId
    }
    if (typeof typed.browserWindowId === 'number') {
      state.browserWindowId = typed.browserWindowId
    } else if (typeof identity?.browserWindowId === 'number') {
      state.browserWindowId = identity.browserWindowId
    }
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.openerTabId === 'number') state.openerTabId = typed.openerTabId
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.pinned === 'boolean') state.pinned = typed.pinned
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.highlighted === 'boolean') state.highlighted = typed.highlighted
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.groupId === 'number') state.groupId = typed.groupId
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.frozen === 'boolean') state.frozen = typed.frozen
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.discarded === 'boolean') state.discarded = typed.discarded
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.needsAttention === 'boolean') state.needsAttention = typed.needsAttention
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.autoDiscardable === 'boolean') state.autoDiscardable = typed.autoDiscardable
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.audible === 'boolean') state.audible = typed.audible
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.muted === 'boolean') state.muted = typed.muted
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typed.mediaCapture !== undefined) state.mediaCapture = typed.mediaCapture
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typed.metadata !== undefined) state.metadata = typed.metadata
  } catch {
    // Best-effort cache seed.
  }
  try {
    if (typeof typed.topEdgeColor === 'string') {
      state.topEdgeColor = typed.topEdgeColor
    } else if (typed.topEdgeColor === null) {
      state.topEdgeColor = null
    }
  } catch {
    // Best-effort cache seed.
  }
  return state
}

function rangesMatch(
  left: readonly WebContentsHandle[],
  leftStart: number,
  right: readonly WebContentsHandle[],
  rightStart: number,
  length: number,
): boolean {
  for (let offset = 0; offset < length; offset += 1) {
    if (left[leftStart + offset] !== right[rightStart + offset]) {
      return false
    }
  }
  return true
}

function findContiguousTabBlockMove(
  current: readonly WebContentsHandle[],
  next: readonly WebContentsHandle[],
): ContiguousTabBlockMove | null {
  if (current.length !== next.length) return null

  let start = 0
  while (start < current.length && current[start] === next[start]) {
    start += 1
  }
  if (start === current.length) return null

  let end = current.length - 1
  while (end > start && current[end] === next[end]) {
    end -= 1
  }

  const segmentLength = end - start + 1
  for (let blockLength = 1; blockLength < segmentLength; blockLength += 1) {
    const movedRight =
      rangesMatch(current, start + blockLength, next, start, segmentLength - blockLength) &&
      rangesMatch(current, start, next, start + segmentLength - blockLength, blockLength)
    if (movedRight) {
      return {
        direction: 'right',
        handles: current.slice(start, start + blockLength),
        targetIndex: end,
      }
    }

    const movedLeft =
      rangesMatch(current, start + segmentLength - blockLength, next, start, blockLength) &&
      rangesMatch(current, start, next, start + blockLength, segmentLength - blockLength)
    if (movedLeft) {
      return {
        direction: 'left',
        handles: current.slice(start + segmentLength - blockLength, start + segmentLength),
        targetIndex: start,
      }
    }
  }

  return null
}

function observedStatesEqual(
  left: WebContentsObservedState | undefined,
  right: WebContentsObservedState | undefined,
): boolean {
  if (left === right) return true
  const leftState = left ?? {}
  const rightState = right ?? {}
  const keys = new Set([...Object.keys(leftState), ...Object.keys(rightState)])
  for (const key of keys) {
    const typedKey = key as keyof WebContentsObservedState
    if (!valuesEqual(leftState[typedKey], rightState[typedKey])) return false
  }
  return true
}

function getEventFavicons(event: Event): readonly string[] | undefined {
  const directFavicons = (event as Event & { favicons?: unknown }).favicons
  const detailFavicons = (event as CustomEvent<{ favicons?: unknown }>).detail?.favicons
  const favicons = directFavicons ?? detailFavicons
  if (!Array.isArray(favicons)) return undefined
  const normalized = favicons.filter(
    (favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0,
  )
  return normalized.length > 0 ? normalized : undefined
}

function popupWindowFeaturesFromEvent(
  value: unknown,
): BrowserShellPagePopupWindowFeatures | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const features: BrowserShellPagePopupWindowFeatures = {}
  if (typeof record.isPopup === 'boolean') features.isPopup = record.isPopup
  for (const key of ['width', 'height', 'x', 'y'] as const) {
    const numberValue = record[key]
    if (typeof numberValue === 'number' && Number.isFinite(numberValue)) {
      features[key] = Math.round(numberValue)
    }
  }
  return Object.keys(features).length > 0 ? features : undefined
}

function stringFromPayload(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key]
  return typeof value === 'string' && value ? value : undefined
}

function stringArrayFromPayload(
  payload: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = payload[key]
  if (!Array.isArray(value)) return undefined
  const strings = value
    .map((item) => typeof item === 'string' ? item : '')
    .filter(Boolean)
  return strings.length > 0 ? strings : undefined
}

function browserSurfaceFromPayload(
  payload: Record<string, unknown>,
): BrowserShellBrowserSurface | undefined {
  const value = payload.browserSurface
  return value && typeof value === 'object'
    ? value as BrowserShellBrowserSurface
    : undefined
}

function downloadWarningKindFromPromptKind(kind: string | undefined): DownloadsWarningKind | null {
  if (kind === 'download-dangerous') return 'dangerous'
  if (kind === 'download-insecure') return 'insecure'
  if (kind === 'download-mixed-content') return 'mixed-content'
  return null
}

function promptOrigin(prompt: PromptRequestEvent): string {
  return typeof prompt.origin === 'string' && prompt.origin ? prompt.origin : ''
}

function respondToDownloadWarningPrompt(
  prompt: PromptRequestEvent,
  payload: Record<string, unknown>,
): boolean {
  const kind = downloadWarningKindFromPromptKind(prompt.kind)
  if (!kind) return false

  const showWarning = window.browserShell?.downloads?.showWarning
  if (typeof showWarning !== 'function') {
    permissionSiteTrace('sol.renderer.tab-manager', 'download warning prompt fallback deny', {
      ...tracePromptBase(prompt, payload),
      handledBy: 'downloads.showWarning',
      reason: 'missing-api',
    })
    void prompt.respond?.({ keep: false })
    return true
  }

  const status = payload.status === 'warn' || payload.status === 'block'
    ? payload.status
    : undefined
  const request: DownloadsShowWarningRequest = {
    downloadId: stringFromPayload(payload, 'downloadId'),
    downloadGuid: stringFromPayload(payload, 'downloadGuid'),
    kind,
    origin: promptOrigin(prompt),
    browserSurface: browserSurfaceFromPayload(payload) as DownloadsShowWarningRequest['browserSurface'],
    url: stringFromPayload(payload, 'url') || '',
    savePath: stringFromPayload(payload, 'savePath') || '',
    suggestedFilename: stringFromPayload(payload, 'suggestedFilename'),
    mimeType: stringFromPayload(payload, 'mimeType'),
    dangerType: stringFromPayload(payload, 'dangerType'),
    status,
    initiatorOrigin: stringFromPayload(payload, 'initiatorOrigin'),
  }

  permissionSiteTrace('sol.renderer.tab-manager', 'download warning prompt handled', {
    ...tracePromptBase(prompt, payload),
    handledBy: 'downloads.showWarning',
    requestKind: kind,
    status,
  })
  void showWarning(request)
    .then((response) => {
      permissionSiteTrace('sol.renderer.tab-manager', 'download warning prompt resolved', {
        id: prompt.id,
        kind: prompt.kind,
        action: response?.action,
      })
      return prompt.respond?.({ keep: response?.action === 'keep' })
    })
    .catch((error) => {
      console.warn('[tab-manager] failed to handle download warning prompt', error)
      permissionSiteTrace('sol.renderer.tab-manager', 'download warning prompt failed', {
        id: prompt.id,
        kind: prompt.kind,
        error: error instanceof Error ? error.message : String(error),
      })
      void prompt.respond?.({ keep: false })
    })
  return true
}

function respondToFileDialogPrompt(
  prompt: PromptRequestEvent,
  payload: Record<string, unknown>,
): boolean {
  if (
    prompt.kind !== 'files-open' &&
    prompt.kind !== 'files-directory' &&
    prompt.kind !== 'files-save' &&
    prompt.kind !== 'files-fsa-write-permission'
  ) {
    return false
  }

  const showFileDialog = window.browserShell?.showFileDialog
  if (typeof showFileDialog !== 'function') {
    permissionSiteTrace('sol.renderer.tab-manager', 'file prompt fallback response', {
      ...tracePromptBase(prompt, payload),
      handledBy: 'showFileDialog',
      reason: 'missing-api',
    })
    if (prompt.kind === 'files-fsa-write-permission') {
      void prompt.respond?.({ decision: 'deny' })
    } else if (prompt.kind === 'files-open') {
      void prompt.respond?.({ cancelled: true })
    } else {
      void prompt.respond?.({ path: null })
    }
    return true
  }

  const browserSurface = browserSurfaceFromPayload(payload)
  let request: BrowserShellFileDialogRequest
  if (prompt.kind === 'files-directory') {
    request = {
      kind: 'directory',
      origin: promptOrigin(prompt),
      browserSurface,
      mode: stringFromPayload(payload, 'mode'),
      startIn: stringFromPayload(payload, 'startIn'),
      title: stringFromPayload(payload, 'title'),
    }
  } else if (prompt.kind === 'files-save') {
    request = {
      kind: 'save',
      origin: promptOrigin(prompt),
      browserSurface,
      suggestedName: stringFromPayload(payload, 'suggestedName'),
      defaultFileName: stringFromPayload(payload, 'defaultFileName'),
      title: stringFromPayload(payload, 'title'),
      types: Array.isArray(payload.types) ? payload.types : undefined,
    }
  } else if (prompt.kind === 'files-fsa-write-permission') {
    request = {
      kind: 'fsa-write-permission',
      origin: promptOrigin(prompt),
      browserSurface,
      handlePath: stringFromPayload(payload, 'handlePath'),
      mode: stringFromPayload(payload, 'mode'),
    }
  } else {
    request = {
      kind: 'open',
      origin: promptOrigin(prompt),
      browserSurface,
      accept: stringArrayFromPayload(payload, 'accept'),
      defaultFileName: stringFromPayload(payload, 'defaultFileName'),
      mode: stringFromPayload(payload, 'mode'),
      multiple: Boolean(payload.multiple),
      title: stringFromPayload(payload, 'title'),
    }
  }

  const respond = (response: BrowserShellFileDialogResponse) => {
    permissionSiteTrace('sol.renderer.tab-manager', 'file prompt response received', {
      id: prompt.id,
      kind: prompt.kind,
      action: response.action,
      pathCount: response.action === 'select-paths'
        ? response.paths.length
        : response.action === 'select-path'
          ? 1
          : 0,
      decision: response.action === 'decision' ? response.decision : undefined,
    })
    if (prompt.kind === 'files-open') {
      if (response.action === 'select-paths') {
        return prompt.respond?.({ paths: response.paths })
      }
      if (response.action === 'select-path') {
        return prompt.respond?.({ paths: [response.path] })
      }
      return prompt.respond?.({ cancelled: true })
    }

    if (prompt.kind === 'files-fsa-write-permission') {
      return prompt.respond?.({
        decision: response.action === 'decision' ? response.decision : 'deny',
      })
    }

    return prompt.respond?.({
      path: response.action === 'select-path' ? response.path : null,
    })
  }

  permissionSiteTrace('sol.renderer.tab-manager', 'file prompt handled', {
    ...tracePromptBase(prompt, payload),
    handledBy: 'showFileDialog',
    requestKind: request.kind,
    mode: request.mode,
    multiple: request.kind === 'open' ? request.multiple : undefined,
    acceptCount: request.kind === 'open' ? request.accept?.length ?? 0 : undefined,
  })
  void showFileDialog(request)
    .then((response) => respond(response))
    .catch((error) => {
      console.warn('[tab-manager] failed to handle file dialog prompt', error)
      permissionSiteTrace('sol.renderer.tab-manager', 'file prompt failed', {
        id: prompt.id,
        kind: prompt.kind,
        requestKind: request.kind,
        error: error instanceof Error ? error.message : String(error),
      })
      if (prompt.kind === 'files-fsa-write-permission') {
        void prompt.respond?.({ decision: 'deny' })
      } else if (prompt.kind === 'files-open') {
        void prompt.respond?.({ cancelled: true })
      } else {
        void prompt.respond?.({ path: null })
      }
    })
  return true
}

function normalizeFavicons(
  favicons: readonly unknown[] | undefined,
  fallback: unknown,
): string[] {
  if (Array.isArray(favicons)) {
    return favicons
      .filter((favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0)
  }
  return typeof fallback === 'string' && fallback.length > 0 ? [fallback] : []
}

function isChromeWebStoreUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.hostname === 'chromewebstore.google.com'
  } catch {
    return false
  }
}

function extensionIdFromChromeExtensionUrl(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:' && parsed.hostname
      ? parsed.hostname
      : null
  } catch {
    return null
  }
}

async function resolveExtensionPageFavicon(extensionId: string): Promise<string | undefined> {
  const cached = extensionPageFaviconCache.get(extensionId)
  if (cached !== undefined) return cached || undefined

  try {
    const response = await window.browserShell.extensionActions.list({})
    const action = response?.actions?.find((candidate) =>
      candidate.extensionId === extensionId &&
      typeof candidate.iconUrl === 'string' &&
      candidate.iconUrl.length > 0
    )
    const iconUrl = action?.iconUrl || null
    extensionPageFaviconCache.set(extensionId, iconUrl)
    if (iconUrl) {
      const iconUrls = window.__browserShellExtensionActionIconUrls ?? new Map<string, string>()
      iconUrls.set(extensionId, iconUrl)
      window.__browserShellExtensionActionIconUrls = iconUrls
    }
    return iconUrl || undefined
  } catch {
    extensionPageFaviconCache.set(extensionId, null)
    return undefined
  }
}

function getBrowserDisplayName(): Promise<string> {
  if (!browserDisplayNamePromise) {
    browserDisplayNamePromise = window.browserShell
      .getExtensionBrowserDisplayName()
      .then((response) => {
        const browserName = String(response?.browserName || '').trim()
        return browserName || 'Sol'
      })
      .catch(() => 'Sol')
  }
  return browserDisplayNamePromise
}

function buildChromeWebStoreBrandingScript(browserName: string): string {
  const encodedBrowserName = JSON.stringify(browserName)
  return `(() => {
    const browserName = ${encodedBrowserName};
    const addLabel = 'Add to ' + browserName;
    const removeLabel = 'Remove from ' + browserName;
    const switchNotice = 'Switch to Chrome to install extensions and themes';
    const replacementPairs = [
      [/\\bAdd to Chrome\\b/g, addLabel],
      [/\\bRemove from Chrome\\b/g, removeLabel],
      [/\\bInstall Chrome\\b/g, ''],
    ];

    function replaceChromeText(value) {
      if (typeof value !== 'string' || value.indexOf('Chrome') === -1) {
        return value;
      }
      return replacementPairs.reduce(
        (next, pair) => next.replace(pair[0], pair[1]),
        value,
      );
    }

    function hideSwitchNotice(root) {
      const elements = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (const element of elements) {
        const text = (element.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!text.includes(switchNotice)) continue;

        let target = element;
        let parent = element.parentElement;
        while (parent) {
          const parentText = (parent.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!parentText.includes(switchNotice) || parentText.length > 240) break;
          target = parent;
          parent = parent.parentElement;
        }
        target.style.display = 'none';
        target.setAttribute('aria-hidden', 'true');
      }
    }

    function rewriteNode(root) {
      hideSwitchNotice(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      for (const node of textNodes) {
        const next = replaceChromeText(node.nodeValue);
        if (next !== node.nodeValue) node.nodeValue = next;
      }
      const elements = root.querySelectorAll ? root.querySelectorAll('[aria-label], [title]') : [];
      for (const element of elements) {
        for (const attribute of ['aria-label', 'title']) {
          const value = element.getAttribute(attribute);
          const next = replaceChromeText(value);
          if (next !== value) element.setAttribute(attribute, next);
        }
      }
    }

    const state = window.__browserShellChromeWebStoreBranding || {};
    state.browserName = browserName;
    if (!state.observer) {
      let queued = false;
      state.schedule = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          rewriteNode(document.body || document.documentElement);
        });
      };
      state.observer = new MutationObserver(state.schedule);
      state.observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      window.__browserShellChromeWebStoreBranding = state;
    }
    rewriteNode(document.body || document.documentElement);
  })();`
}

async function applyChromeWebStoreBranding(wc: WebContentsHandle): Promise<void> {
  const scriptCapable = wc as ScriptCapableWebContents
  if (typeof scriptCapable.executeJavaScript !== 'function') return
  if (!isChromeWebStoreUrl(wc.url)) return

  const browserName = await getBrowserDisplayName()
  await scriptCapable.executeJavaScript(buildChromeWebStoreBrandingScript(browserName))
}

function appWindowRequest(app: InstalledWebAppRecord, fallbackUrl: string) {
  return {
    appId: app.appId,
    backgroundColor: app.backgroundColor,
    manifestId: app.manifestId,
    name: app.name,
    scope: app.scope,
    themeColor: app.themeColor,
    url: app.startUrl || fallbackUrl,
  }
}

async function findPwaLaunchTarget(
  wc: WebContentsHandle,
  url: string,
): Promise<InstalledWebAppRecord | null> {
  const pwa = wc as PwaCapableWebContents
  if (pwa.pwaFindLaunchTarget) {
    return await pwa.pwaFindLaunchTarget(url)
  }
  if (pwa.pwa?.findLaunchTarget) {
    return await pwa.pwa.findLaunchTarget(url)
  }
  return null
}

export class TabManager {
  readonly partition?: string
  readonly allowChromeHistory: boolean
  readonly allowChromeSettings: boolean
  readonly allowChromeWebUI: boolean
  readonly browserName: string
  readonly browserLogo: string
  private defaultUrl: string
  private tabs: WebContentsHandle[] = []
  private subs = new Map<WebContentsHandle, PerTabSubscription>()
  private observedStates = new Map<WebContentsHandle, WebContentsObservedState>()
  private listeners = new Set<Listener>()
  private tabAddedListeners = new Set<TabListener>()
  private tabRemovedListeners = new Set<TabListener>()
  private popupOpenHandler: PopupOpenHandler | null = null
  private onChangeOpt?: (tabs: readonly WebContentsHandle[]) => void
  private emitScheduled = false
  private batchDepth = 0
  private batchNeedsEmit = false
  private snapshot: TabManagerSnapshot = {
    tabs: [],
    observedStates: new Map(),
  }

  constructor(options: TabManagerOptions = {}) {
    this.partition = options.partition
    this.allowChromeHistory = options.allowChromeHistory !== false
    this.allowChromeSettings = options.allowChromeSettings !== false
    this.allowChromeWebUI = options.allowChromeWebUI !== false
    const branding: Required<SolWebUiBrandingOptions> = resolveSolWebUiBranding(options)
    this.browserName = branding.browserName
    this.browserLogo = branding.browserLogo
    this.defaultUrl = resolveInternalPageAlias(options.defaultUrl ?? 'about:blank')
    this.onChangeOpt = options.onChange
  }

  setDefaultUrl(defaultUrl: string): void {
    this.defaultUrl = resolveInternalPageAlias(defaultUrl)
  }

  private resolveLoadTarget(url: string): string {
    return resolveNewtabLoadTarget(url, this.defaultUrl)
  }

  open(url?: string, options: TabAttachOptions = {}): WebContentsHandle {
    const targetUrl = this.resolveLoadTarget(url ?? this.defaultUrl)
    const nativeMetadata = metadataWithSolCoreSurfaceInstance(
      options.metadata ?? options.initialObservedState?.metadata,
      targetUrl,
    )
    const initialObservedState = nativeMetadata === options.initialObservedState?.metadata
      ? options.initialObservedState
      : {
          ...options.initialObservedState,
          ...(nativeMetadata !== undefined ? { metadata: nativeMetadata } : {}),
        }
    const placement = options.placement ??
      (typeof options.index === 'number' ? { index: options.index } : undefined)
    const createOptions: BrowserShellElectronWebContentsCreateTabOptions = {
      url: targetUrl,
      partition: this.partition,
      allowPopups: true,
      allowChromeHistory: this.allowChromeHistory,
      allowChromeSettings: this.allowChromeSettings,
      allowChromeWebUI: this.allowChromeWebUI,
      browserName: this.browserName,
      browserLogo: this.browserLogo,
      webPreferences: SOL_CONTENT_WEB_PREFERENCES,
      preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
      initialObservedState,
      ...(nativeMetadata !== undefined ? { metadata: nativeMetadata } : {}),
    }
    if (options.active !== undefined) createOptions.active = options.active
    if (options.opener !== undefined) createOptions.opener = options.opener
    if (placement !== undefined) createOptions.placement = placement
    if (options.group !== undefined) createOptions.group = options.group
    if (options.pinned !== undefined) createOptions.pinned = options.pinned
    if (options.muted !== undefined) createOptions.muted = options.muted
    const handle = getWebContentsNamespace().createTab(createOptions)
    this.attach(handle, {
      ...options,
      initialObservedState,
      ...(nativeMetadata !== undefined ? { metadata: nativeMetadata } : {}),
    })
    if (placement !== undefined || options.group !== undefined || options.pinned !== undefined) {
      this.syncLocalOrderFromNative()
    }
    return handle
  }

  splitWithNewTab(
    anchor: WebContentsHandle,
    url?: string,
    options: { direction?: BrowserShellElectronWebContentsTabSplitDirection; active?: boolean } = {},
  ): BrowserShellElectronWebContentsSplitTabWithNewTabResult {
    const targetUrl = this.resolveLoadTarget(url ?? this.defaultUrl)
    const nativeMetadata = metadataWithSolCoreSurfaceInstance(undefined, targetUrl)
    const initialObservedState = nativeMetadata !== undefined
      ? { metadata: nativeMetadata } satisfies Partial<ElectronWebContentsObservedState>
      : undefined
    const result = getWebContentsNamespace().splitTabWithNewTab(
      anchor,
      {
        url: targetUrl,
        partition: this.partition,
        allowPopups: true,
        allowChromeHistory: this.allowChromeHistory,
        allowChromeSettings: this.allowChromeSettings,
        allowChromeWebUI: this.allowChromeWebUI,
        browserName: this.browserName,
        browserLogo: this.browserLogo,
        webPreferences: SOL_CONTENT_WEB_PREFERENCES,
        preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
        active: options.active ?? true,
        initialObservedState,
        ...(nativeMetadata !== undefined ? { metadata: nativeMetadata } : {}),
      },
      { direction: options.direction },
    )
    this.attach(result.tab, {
      active: options.active ?? true,
      placement: { after: anchor },
      initialObservedState,
      ...(nativeMetadata !== undefined ? { metadata: nativeMetadata } : {}),
    })
    this.syncLocalOrderFromNative()
    return result
  }

  moveSplitTab(
    tab: WebContentsHandle,
    options: { direction?: BrowserShellElectronWebContentsSplitTabMoveDirection } = {},
  ): BrowserShellElectronWebContentsMoveSplitTabResult {
    const result = getWebContentsNamespace().moveSplitTab(tab, options)
    this.syncLocalOrderFromNative()
    return result
  }

  duplicate(
    source: WebContentsHandle,
    options: BrowserShellElectronWebContentsDuplicateTabOptions = {},
  ): WebContentsHandle {
    const handle = getWebContentsNamespace().duplicateTab(source, options)
    this.attach(handle, {
      active: options.active,
      placement: options.placement === 'after-source' ? { after: source } : options.placement,
      group: options.group === 'same'
        ? ((source as WebContentsHandle & { groupId?: number }).groupId ?? -1) > 0
          ? { groupId: (source as WebContentsHandle & { groupId: number }).groupId }
          : null
        : options.group,
      pinned: options.pinned === 'same'
        ? (source as WebContentsHandle & { pinned?: boolean }).pinned
        : options.pinned,
      muted: options.muted === 'same'
        ? (source as WebContentsHandle & { muted?: boolean }).muted
        : options.muted,
    })
    this.syncLocalOrderFromNative()
    return handle
  }

  close(wc: WebContentsHandle): void {
    if (!this.detach(wc)) return
    if (!wc.isDestroyed) {
      wc.destroy()
    }
  }

  async requestClose(wc: WebContentsHandle): Promise<boolean> {
    if (wc.isDestroyed) {
      this.detach(wc)
      return true
    }

    const close = wc.close
    if (typeof close !== 'function') {
      this.close(wc)
      return true
    }

    const result = await close.call(wc, { waitForBeforeUnload: true })
    if (result.closed) {
      this.detach(wc)
      return true
    }
    return false
  }

  removeWithoutDestroy(wc: WebContentsHandle): WebContentsHandle | null {
    if (!this.detach(wc)) return null
    return wc
  }

  adopt(wc: WebContentsHandle, options: TabAttachOptions = {}): void {
    if (this.subs.has(wc)) return
    this.attach(wc, options)
  }

  batch<T>(operation: () => T): T {
    this.batchDepth += 1
    try {
      return operation()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.batchNeedsEmit) {
        this.batchNeedsEmit = false
        this.emit()
      }
    }
  }

  move(wc: WebContentsHandle, to: number): void {
    const from = this.tabs.indexOf(wc)
    if (from < 0) return
    const target = Math.max(0, Math.min(this.tabs.length - 1, Math.floor(to)))
    if (target === from) return
    getWebContentsNamespace().moveTabs([wc], { placement: target })
    this.syncLocalOrderFromNative()
  }

  reorder(orderedHandles: readonly WebContentsHandle[]): void {
    const orderedSet = new Set(orderedHandles)
    const next = [
      ...orderedHandles.filter((handle) => this.subs.has(handle)),
      ...this.tabs.filter((handle) => !orderedSet.has(handle)),
    ]
    if (
      next.length === this.tabs.length &&
      next.every((handle, index) => handle === this.tabs[index])
    ) {
      return
    }

    if (this.applyContiguousBlockReorder(next)) {
      return
    }

    const namespace = getWebContentsNamespace()
    namespace.performTabTransaction(() => {
      const current = [...this.tabs]
      for (let targetIndex = 0; targetIndex < next.length; targetIndex += 1) {
        const targetHandle = next[targetIndex]
        if (current[targetIndex] === targetHandle) continue
        const sourceIndex = current.indexOf(targetHandle, targetIndex + 1)
        if (sourceIndex < 0) continue
        namespace.moveTabs([targetHandle], { placement: targetIndex })
        current.splice(sourceIndex, 1)
        current.splice(targetIndex, 0, targetHandle)
      }
    })

    this.syncLocalOrderFromNative()
  }

  private applyContiguousBlockReorder(next: readonly WebContentsHandle[]): boolean {
    const move = findContiguousTabBlockMove(this.tabs, next)
    if (!move) return false

    const targetIndex = next.indexOf(move.handles[0])
    getWebContentsNamespace().moveTabs(move.handles, { placement: targetIndex })
    this.syncLocalOrderFromNative()
    return true
  }

  syncLocalOrderFromNative(): void {
    const nativeHandles = getWebContentsNamespace().getAll({ adopt: true })
    const nativeSet = new Set(nativeHandles)
    const next = [
      ...nativeHandles.filter((handle) => this.subs.has(handle)),
      ...this.tabs.filter((handle) => !nativeSet.has(handle)),
    ]
    if (
      next.length === this.tabs.length &&
      next.every((handle, index) => handle === this.tabs[index])
    ) {
      return
    }
    this.tabs = next
    this.emit()
  }

  reorderLocal(orderedHandles: readonly WebContentsHandle[]): void {
    const orderedSet = new Set(orderedHandles)
    const next = [
      ...orderedHandles.filter((handle) => this.subs.has(handle)),
      ...this.tabs.filter((handle) => !orderedSet.has(handle)),
    ]
    if (
      next.length === this.tabs.length &&
      next.every((handle, index) => handle === this.tabs[index])
    ) {
      return
    }
    this.tabs = next
    this.emit()
  }

  list(): readonly WebContentsHandle[] {
    return this.tabs
  }

  size(): number {
    return this.tabs.length
  }

  has(wc: WebContentsHandle): boolean {
    return this.subs.has(wc)
  }

  indexOf(wc: WebContentsHandle): number {
    return this.tabs.indexOf(wc)
  }

  observedState(wc: WebContentsHandle): WebContentsObservedState | undefined {
    return this.observedStates.get(wc)
  }

  getSnapshot = (): TabManagerSnapshot => {
    return this.snapshot
  }

  updateObservedState(wc: WebContentsHandle, state: WebContentsObservedState): void {
    if (!this.subs.has(wc)) return
    if (this.updateObservedStateInternal(wc, state)) {
      this.emit()
    }
  }

  private updateObservedStateInternal(wc: WebContentsHandle, state: WebContentsObservedState): boolean {
    const current = this.observedStates.get(wc)
    const next = { ...current }
    if (state.url !== undefined) next.url = toUserFacingInternalPageUrl(state.url)
    if (state.title !== undefined) next.title = state.title
    if (state.loading !== undefined) next.loading = state.loading
    if (state.loadProgress !== undefined) next.loadProgress = state.loadProgress
    if (state.canGoBack !== undefined) next.canGoBack = state.canGoBack
    if (state.canGoForward !== undefined) next.canGoForward = state.canGoForward
    if (state.devToolsOpened !== undefined) next.devToolsOpened = state.devToolsOpened
    if (state.ready !== undefined) next.ready = state.ready
    if (state.favicons !== undefined) next.favicons = state.favicons
    if (state.favicon !== undefined) next.favicon = state.favicon
    if (state.browserTabId !== undefined) next.browserTabId = state.browserTabId
    if (state.openerTabId !== undefined) next.openerTabId = state.openerTabId
    if (state.browserWindowId !== undefined) next.browserWindowId = state.browserWindowId
    if (state.pinned !== undefined) next.pinned = state.pinned
    if (state.highlighted !== undefined) next.highlighted = state.highlighted
    if (state.groupId !== undefined) next.groupId = state.groupId
    if (state.frozen !== undefined) next.frozen = state.frozen
    if (state.discarded !== undefined) next.discarded = state.discarded
    if (state.needsAttention !== undefined) next.needsAttention = state.needsAttention
    if (state.autoDiscardable !== undefined) next.autoDiscardable = state.autoDiscardable
    if (state.audible !== undefined) next.audible = state.audible
    if (state.muted !== undefined) next.muted = state.muted
    if (state.mediaCapture !== undefined) next.mediaCapture = state.mediaCapture
    if (Object.prototype.hasOwnProperty.call(state, 'metadata')) {
      if (state.metadata !== undefined) {
        next.metadata = state.metadata
      } else {
        delete next.metadata
      }
    }
    if (state.topEdgeColor !== undefined) {
      next.topEdgeColor = typeof state.topEdgeColor === 'string' ? state.topEdgeColor : null
    }
    if (observedStatesEqual(current, next)) return false
    this.observedStates.set(wc, next)
    return true
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onTabAdded(listener: TabListener): () => void {
    this.tabAddedListeners.add(listener)
    return () => {
      this.tabAddedListeners.delete(listener)
    }
  }

  onTabRemoved(listener: TabListener): () => void {
    this.tabRemovedListeners.add(listener)
    return () => {
      this.tabRemovedListeners.delete(listener)
    }
  }

  setPopupOpenHandler(handler: PopupOpenHandler | null): void {
    this.popupOpenHandler = handler
  }

  private async refreshExtensionPageFavicon(wc: WebContentsHandle): Promise<void> {
    if (!this.subs.has(wc)) return
    const extensionId = extensionIdFromChromeExtensionUrl(wc.url)
    if (!extensionId) return

    const typed = wc as WebContentsHandle & {
      readonly favicons?: readonly unknown[]
      readonly favicon?: unknown
    }
    const currentFavicons = normalizeFavicons(
      this.observedStates.get(wc)?.favicons ?? typed.favicons,
      this.observedStates.get(wc)?.favicon ?? typed.favicon,
    )
    if (currentFavicons.length > 0) return

    const iconUrl = await resolveExtensionPageFavicon(extensionId)
    if (!iconUrl || !this.subs.has(wc)) return
    if (extensionIdFromChromeExtensionUrl(wc.url) !== extensionId) return

    const latestFavicons = normalizeFavicons(
      this.observedStates.get(wc)?.favicons ?? typed.favicons,
      this.observedStates.get(wc)?.favicon ?? typed.favicon,
    )
    if (latestFavicons.length > 0) return

    if (!this.updateObservedStateInternal(wc, {
      favicons: [iconUrl],
      favicon: iconUrl,
    })) {
      return
    }
    this.emit()
  }

  private attach(wc: WebContentsHandle, options: TabAttachOptions = {}): void {
    if (this.subs.has(wc)) return
    const indexedInsert = typeof options.index === 'number' && Number.isFinite(options.index)
      ? Math.max(0, Math.min(this.tabs.length, Math.floor(options.index)))
      : this.tabs.length
    const insertIndex = localPlacementIndex(options.placement, this.tabs, indexedInsert)
    this.tabs.splice(insertIndex, 0, wc)
    const initialObservedState = options.initialObservedState ??
      (options.seedFromNative === false ? undefined : readInitialObservedState(wc))
    if (initialObservedState) {
      this.updateObservedStateInternal(wc, initialObservedState)
    }

    const cleanups: Array<() => void> = []
    const passwordCapable = wc as PasswordPromptCapableWebContents
    void passwordCapable.passwords?.setSavePromptEnabled?.(false).catch((error) => {
      console.warn('[tab-manager] failed to disable built-in password save prompt', error)
    })
    const unsubscribePasswordSaveRequest = passwordCapable.passwords?.onSaveRequest?.((event) => {
      event.preventDefault?.()
      window.dispatchEvent(new CustomEvent<BrowserPasswordSavePromptRequest>(
        BROWSER_PASSWORD_SAVE_REQUEST_EVENT,
        {
          detail: {
            id: randomRequestId(`password-save:${wc.id}`),
            webContents: wc,
            origin: event.origin,
            username: event.username,
            isUpdate: event.isUpdate,
            existingId: event.existingId,
            resolve: (decision) => {
              event.resolve?.(decision)
            },
          },
        },
      ))
    })
    if (unsubscribePasswordSaveRequest) cleanups.push(unsubscribePasswordSaveRequest)
    cleanups.push(installSolCoreSurfaceHostApiBridge(
      wc as Parameters<typeof installSolCoreSurfaceHostApiBridge>[0],
    ))

    const emit = () => this.emitSoon()
    const refreshChromeWebStoreBranding = () => {
      void applyChromeWebStoreBranding(wc).catch((error) => {
        console.warn('[tab-manager] failed to apply Chrome Web Store branding', error)
      })
    }
    const refreshExtensionPageFavicon = () => {
      void this.refreshExtensionPageFavicon(wc).catch((error) => {
        console.warn('[tab-manager] failed to resolve extension page favicon', error)
      })
    }
    const onFaviconUpdated = (event: Event) => {
      const favicons = getEventFavicons(event)
      let changed = false
      if (favicons) {
        changed = this.updateObservedStateInternal(wc, {
          favicons,
          favicon: favicons[0],
        })
      }
      if (changed) this.emitSoon()
      if (!favicons) refreshExtensionPageFavicon()
    }
    const requestContentViewHtmlFullscreen = (fullscreen: boolean) => {
      permissionSiteTrace('sol.renderer.fullscreen', '[H18] tab-manager webcontents fullscreen event', {
        webContentsId: wc.id,
        fullscreen,
        url: wc.url,
      })
      void requestContentViewHtmlFullscreenSync({
        webContentsId: wc.id,
        fullscreen,
        source: 'webcontents-event',
        url: wc.url,
      }).catch((error) => {
        console.warn('[tab-manager] failed to sync contentview HTML fullscreen', error)
        permissionSiteTrace('sol.renderer.fullscreen', 'webcontents html fullscreen sync failed', {
          webContentsId: wc.id,
          fullscreen,
          url: wc.url,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
    const onDestroyed = () => {
      requestContentViewHtmlFullscreen(false)
      this.detach(wc)
    }
    const onEnterHtmlFullScreen = () => {
      requestContentViewHtmlFullscreen(true)
    }
    const onLeaveHtmlFullScreen = () => {
      requestContentViewHtmlFullscreen(false)
    }
    const onWillNavigate = (event: Event) => {
      const typedEvent = event as Event & {
        url?: string
        detail?: { url?: string }
        preventDefault?: () => void
      }
      const rawUrl = typedEvent.url ?? typedEvent.detail?.url ?? ''
      if (!rawUrl) return
      const targetUrl = resolveInternalPageAlias(rawUrl)
      if (targetUrl === rawUrl) return
      typedEvent.preventDefault?.()
      wc.loadURL(targetUrl)
    }
    const onNewWindow = (event: Event) => {
      const popupEvent = event as Event & {
        url?: unknown
        disposition?: unknown
        targetWebContentsId?: unknown
        windowFeatures?: unknown
      }
      const url = typeof popupEvent.url === 'string' ? popupEvent.url : ''
      const targetUrl = url ? this.resolveLoadTarget(url) : ''
      const disposition = typeof popupEvent.disposition === 'string'
        ? popupEvent.disposition
        : 'other'
      const targetWebContentsId = Number(popupEvent.targetWebContentsId)
      const windowFeatures = popupWindowFeaturesFromEvent(popupEvent.windowFeatures)
      const shouldOpenAsPagePopup = shouldOpenNavigationAsPagePopup(
        targetUrl || url,
        disposition,
      )
      if (
        shouldOpenAsPagePopup &&
        Number.isInteger(targetWebContentsId) &&
        targetWebContentsId > 0
      ) {
        permissionSiteTrace('sol.renderer.tab-manager', 'new-window routed to page popup', {
          sourceWebContentsId: wc.id,
          targetWebContentsId,
          disposition,
          url: targetUrl || url,
          authLike: disposition !== 'popup',
          windowFeatures,
        })
        void window.browserShell.openPagePopupWindow({
          webContentsId: targetWebContentsId,
          sourceTabId: wc.id,
          url: targetUrl || url,
          windowFeatures,
        }).catch((error) => {
          console.warn('[browser-shell] failed to open page popup window', error)
        })
        return
      }
      const sourceIndex = this.tabs.indexOf(wc)
      const popupIndex = sourceIndex >= 0 ? sourceIndex + 1 : this.tabs.length
      const opened = Number.isInteger(targetWebContentsId) && targetWebContentsId > 0
        ? getWebContentsNamespace().fromId(targetWebContentsId, {
          adopt: true,
          index: popupIndex,
        })
        : null
      if (opened && targetUrl && targetUrl !== url) {
        opened.loadURL?.(targetUrl)
      }
      const webContents = opened ?? (targetUrl ? this.open(targetUrl) : null)
      if (!webContents) return
      if (opened) {
        this.adopt(opened, { index: popupIndex })
      }
      this.popupOpenHandler?.({
        source: wc,
        webContents,
        url: targetUrl || url,
        disposition,
      })
    }
    const onPromptRequest = (event: Event) => {
      const prompt = event as PromptRequestEvent
      const payload = (prompt.payload && typeof prompt.payload === 'object')
        ? prompt.payload as Record<string, unknown>
        : {}
      permissionSiteTrace('sol.renderer.tab-manager', 'prompt-request observed', {
        ...tracePromptBase(prompt, payload),
        webContentsId: wc.id,
        tabUrl: wc.url,
      })
      if (respondToFileDialogPrompt(prompt, payload)) {
        return
      }
      if (respondToDownloadWarningPrompt(prompt, payload)) {
        return
      }
      if (prompt.kind === 'pwa-install') {
        const manifest = (payload.manifest && typeof payload.manifest === 'object')
          ? payload.manifest as Record<string, unknown>
          : {}
        const startUrl = stringFromPayload(manifest, 'startUrl') || wc.url || ''
        const browserSurface = browserSurfaceFromPayload(payload)
        permissionSiteTrace('sol.renderer.tab-manager', 'PWA install prompt handled', {
          ...tracePromptBase(prompt, payload),
          handledBy: 'confirmInstallPwa',
          startUrl,
        })
        void window.browserShell
          .confirmInstallPwa({
            browserSurface,
            manifestId: stringFromPayload(manifest, 'manifestId'),
            name: stringFromPayload(manifest, 'name'),
            scope: stringFromPayload(manifest, 'scope'),
            startUrl,
            url: startUrl,
          })
          .then(async (decision) => {
            permissionSiteTrace('sol.renderer.tab-manager', 'PWA install prompt resolved', {
              id: prompt.id,
              kind: prompt.kind,
              install: decision?.install === true,
              openAfterInstall: decision?.openAfterInstall === true,
            })
            if (!decision?.install) {
              await prompt.respond?.({ install: false })
              return
            }
            await prompt.respond?.({ install: true })
            if (!decision.openAfterInstall || !startUrl) return
            const installed = await findPwaLaunchTarget(wc, startUrl)
            if (installed) {
              await window.browserShell.openPwaAppWindow(
                appWindowRequest(installed, startUrl),
              )
            }
          })
          .catch((error) => {
            console.warn('[tab-manager] failed to handle PWA install prompt', error)
            permissionSiteTrace('sol.renderer.tab-manager', 'PWA install prompt failed', {
              id: prompt.id,
              kind: prompt.kind,
              error: error instanceof Error ? error.message : String(error),
            })
            void prompt.respond?.({ install: false })
          })
        return
      }
      if (prompt.kind === 'extension-install') {
        permissionSiteTrace('sol.renderer.tab-manager', 'extension install prompt handled', {
          ...tracePromptBase(prompt, payload),
          handledBy: 'confirmInstallExtension',
        })
        void window.browserShell
          .confirmInstallExtension({
            browserSurface: browserSurfaceFromPayload(payload),
            extensionId: stringFromPayload(payload, 'extensionId') || '',
            iconUrl: stringFromPayload(payload, 'iconUrl'),
            name: stringFromPayload(payload, 'name'),
            sourceOrigin: stringFromPayload(payload, 'sourceOrigin'),
            warnings: stringArrayFromPayload(payload, 'warnings'),
          })
          .then((decision) => {
            permissionSiteTrace('sol.renderer.tab-manager', 'extension install prompt resolved', {
              id: prompt.id,
              kind: prompt.kind,
              install: decision?.install === true,
            })
            return prompt.respond?.({ install: decision?.install === true })
          })
          .catch((error) => {
            console.warn('[tab-manager] failed to handle extension install prompt', error)
            permissionSiteTrace('sol.renderer.tab-manager', 'extension install prompt failed', {
              id: prompt.id,
              kind: prompt.kind,
              error: error instanceof Error ? error.message : String(error),
            })
            void prompt.respond?.({ install: false })
          })
        return
      }
      if (respondToBrowserSurfacePrompt(prompt)) {
        return
      }
      if (prompt.kind !== 'nav-pwa-launch') {
        const promptKind = typeof prompt.kind === 'string' ? prompt.kind : ''
        const expectedElsewhere = promptKind.startsWith('permission-')
          ? 'permission-hook'
          : promptKind.startsWith('chooser-')
            ? 'chooser-hook'
            : undefined
        permissionSiteTrace('sol.renderer.tab-manager', 'prompt not handled by tab-manager', {
          ...tracePromptBase(prompt, payload),
          expectedElsewhere,
        })
        return
      }
      const url = typeof payload.url === 'string' ? payload.url : ''
      if (!url) {
        permissionSiteTrace('sol.renderer.tab-manager', 'PWA launch prompt missing URL', {
          ...tracePromptBase(prompt, payload),
        })
        void prompt.respond?.({ openIn: 'tab' })
        return
      }
      const request = {
        appId: typeof payload.appId === 'string' ? payload.appId : '',
        backgroundColor: typeof payload.backgroundColor === 'string' ? payload.backgroundColor : undefined,
        manifestId: typeof payload.manifestId === 'string' ? payload.manifestId : undefined,
        name: typeof payload.name === 'string' ? payload.name : undefined,
        scope: typeof payload.scope === 'string' ? payload.scope : undefined,
        themeColor: typeof payload.themeColor === 'string' ? payload.themeColor : undefined,
        url,
      }
      const confirmRequest = {
        ...request,
        browserSurface: browserSurfaceFromPayload(payload),
      }
      permissionSiteTrace('sol.renderer.tab-manager', 'PWA launch prompt handled', {
        ...tracePromptBase(prompt, payload),
        handledBy: 'confirmOpenPwaAppWindow',
      })
      void window.browserShell
        .confirmOpenPwaAppWindow(confirmRequest)
        .then((decision) => {
          permissionSiteTrace('sol.renderer.tab-manager', 'PWA launch prompt decision', {
            id: prompt.id,
            kind: prompt.kind,
            openIn: decision?.openIn,
          })
          if (decision?.openIn !== 'pwa') {
            return { opened: false }
          }
          return window.browserShell.openPwaAppWindow(request)
        })
        .then((result) => {
          permissionSiteTrace('sol.renderer.tab-manager', 'PWA launch prompt resolved', {
            id: prompt.id,
            kind: prompt.kind,
            opened: result?.opened === true,
          })
          return prompt.respond?.({ openIn: result?.opened ? 'pwa' : 'tab' })
        })
        .catch((error) => {
          console.warn('[tab-manager] failed to open PWA app window', error)
          permissionSiteTrace('sol.renderer.tab-manager', 'PWA launch prompt failed', {
            id: prompt.id,
            kind: prompt.kind,
            error: error instanceof Error ? error.message : String(error),
          })
          void prompt.respond?.({ openIn: 'tab' })
        })
    }

    wc.addEventListener('page-title-updated', emit)
    wc.addEventListener('page-title-updated', refreshExtensionPageFavicon)
    wc.addEventListener('page-favicon-updated', onFaviconUpdated)
    wc.addEventListener('will-navigate', onWillNavigate)
    wc.addEventListener('did-navigate', emit)
    wc.addEventListener('did-navigate', refreshChromeWebStoreBranding)
    wc.addEventListener('did-navigate', refreshExtensionPageFavicon)
    wc.addEventListener('did-navigate-in-page', emit)
    wc.addEventListener('did-navigate-in-page', refreshChromeWebStoreBranding)
    wc.addEventListener('did-fail-load', emit)
    wc.addEventListener('loading-state-changed', emit)
    wc.addEventListener('loading-state-changed', refreshChromeWebStoreBranding)
    wc.addEventListener('loading-state-changed', refreshExtensionPageFavicon)
    wc.addEventListener('new-window', onNewWindow)
    wc.addEventListener('prompt-request', onPromptRequest)
    wc.addEventListener('enter-html-full-screen', onEnterHtmlFullScreen)
    wc.addEventListener('leave-html-full-screen', onLeaveHtmlFullScreen)
    wc.addEventListener('destroyed', onDestroyed)
    refreshChromeWebStoreBranding()
    refreshExtensionPageFavicon()
    cleanups.push(
      () => wc.removeEventListener('page-title-updated', emit),
      () => wc.removeEventListener('page-title-updated', refreshExtensionPageFavicon),
      () => wc.removeEventListener('page-favicon-updated', onFaviconUpdated),
      () => wc.removeEventListener('will-navigate', onWillNavigate),
      () => wc.removeEventListener('did-navigate', emit),
      () => wc.removeEventListener('did-navigate', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('did-navigate', refreshExtensionPageFavicon),
      () => wc.removeEventListener('did-navigate-in-page', emit),
      () => wc.removeEventListener('did-navigate-in-page', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('did-fail-load', emit),
      () => wc.removeEventListener('loading-state-changed', emit),
      () => wc.removeEventListener('loading-state-changed', refreshChromeWebStoreBranding),
      () => wc.removeEventListener('loading-state-changed', refreshExtensionPageFavicon),
      () => wc.removeEventListener('new-window', onNewWindow),
      () => wc.removeEventListener('prompt-request', onPromptRequest),
      () => wc.removeEventListener('enter-html-full-screen', onEnterHtmlFullScreen),
      () => wc.removeEventListener('leave-html-full-screen', onLeaveHtmlFullScreen),
      () => wc.removeEventListener('destroyed', onDestroyed),
    )

    cleanups.push(
      wc.observeState((state) => {
        if (this.updateObservedStateInternal(wc, state)) {
          emit()
        }
      }),
    )

    this.subs.set(wc, { cleanups })
    for (const listener of this.tabAddedListeners) {
      try {
        listener(wc)
      } catch (error) {
        console.error('[tab-manager] tabAdded listener threw', error)
      }
    }
    this.emitSoon()
  }

  private detach(wc: WebContentsHandle): boolean {
    const sub = this.subs.get(wc)
    if (!sub) return false

    for (const cleanup of sub.cleanups) {
      try {
        cleanup()
      } catch {
        // Best-effort cleanup.
      }
    }
    this.subs.delete(wc)
    this.observedStates.delete(wc)

    const index = this.tabs.indexOf(wc)
    if (index >= 0) this.tabs.splice(index, 1)

    for (const listener of this.tabRemovedListeners) {
      try {
        listener(wc)
      } catch (error) {
        console.error('[tab-manager] tabRemoved listener threw', error)
      }
    }
    this.emitSoon()
    return true
  }

  private emit(): void {
    if (this.batchDepth > 0) {
      this.batchNeedsEmit = true
      return
    }
    this.emitScheduled = false
    this.snapshot = {
      tabs: [...this.tabs],
      observedStates: new Map(this.observedStates),
    }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[tab-manager] subscribe listener threw', error)
      }
    }
    if (this.onChangeOpt) {
      try {
        this.onChangeOpt(this.tabs)
      } catch (error) {
        console.error('[tab-manager] onChange threw', error)
      }
    }
  }

  private emitSoon(): void {
    if (this.emitScheduled) return
    this.emitScheduled = true
    scheduleManagerSnapshotEmit(() => {
      if (!this.emitScheduled) return
      this.emit()
    })
  }
}
