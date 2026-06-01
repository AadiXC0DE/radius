import * as React from 'react'
import type { BrowserState, BrowserTab } from './use-contentview-runtime'
import {
  EMPTY_TAB_SLOTS,
  tabSlotsFromTabIds,
  type TabSlotsState,
} from '../lib/tab-slots'
import type {
  TabManager,
  TabManagerSnapshot,
  WebContentsHandle,
  WebContentsObservedState,
} from '../runtime/tab-manager'

type BrowserWebContentsHandle = WebContentsHandle & {
  readonly loadProgress?: number
  readonly devToolsOpened?: boolean
  readonly favicons?: string[]
  readonly favicon?: string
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
  readonly mediaCapture?: BrowserTab['mediaCapture']
}

const EMPTY_MEDIA_CAPTURE: BrowserTab['mediaCapture'] = {
  capturingAudio: false,
  capturingVideo: false,
  capturingTab: false,
  capturingWindow: false,
  capturingDisplay: false,
  beingMirrored: false,
  beingCaptured: false,
}

function normalizeMediaCapture(value: unknown): BrowserTab['mediaCapture'] {
  if (!value || typeof value !== 'object') return EMPTY_MEDIA_CAPTURE
  const candidate = value as Partial<BrowserTab['mediaCapture']>
  return {
    capturingAudio: candidate.capturingAudio === true,
    capturingVideo: candidate.capturingVideo === true,
    capturingTab: candidate.capturingTab === true,
    capturingWindow: candidate.capturingWindow === true,
    capturingDisplay: candidate.capturingDisplay === true,
    beingMirrored: candidate.beingMirrored === true,
    beingCaptured: candidate.beingCaptured === true,
  }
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

function getWebContentsFavicons(
  webContents: WebContentsHandle,
  observedState: WebContentsObservedState | undefined,
): string[] {
  const typed = webContents as BrowserWebContentsHandle
  const favicons = normalizeFavicons(
    observedState?.favicons ?? typed.favicons,
    observedState?.favicon ?? typed.favicon,
  )
  if (favicons.length > 0) return favicons

  const extensionId = extensionIdFromChromeExtensionUrl(webContents.url)
  const extensionIconUrl = extensionId
    ? window.__browserShellExtensionActionIconUrls?.get(extensionId)
    : undefined
  return extensionIconUrl ? [extensionIconUrl] : []
}

function tabFromWebContents(
  webContents: WebContentsHandle,
  activeTabId: number | null,
  observedState: WebContentsObservedState | undefined,
): BrowserTab {
  const typed = webContents as BrowserWebContentsHandle
  const browserTabId =
    typeof observedState?.browserTabId === 'number'
      ? observedState.browserTabId
      : typeof typed.browserTabId === 'number'
        ? typed.browserTabId
        : webContents.id
  const browserWindowId =
    typeof observedState?.browserWindowId === 'number'
      ? observedState.browserWindowId
      : typeof typed.browserWindowId === 'number'
        ? typed.browserWindowId
        : -1
  const openerTabId =
    typeof observedState?.openerTabId === 'number'
      ? observedState.openerTabId
      : typeof typed.openerTabId === 'number'
        ? typed.openerTabId
        : -1
  const active = webContents.id === activeTabId
  return {
    tabId: webContents.id,
    openerTabId,
    webContentsId: webContents.id,
    browserTabId,
    browserOpenerTabId: openerTabId,
    browserWindowId,
    url: webContents.url || '',
    title: webContents.title || '',
    active,
    pinned:
      typeof observedState?.pinned === 'boolean'
        ? observedState.pinned
        : Boolean(typed.pinned),
    highlighted:
      typeof observedState?.highlighted === 'boolean'
        ? observedState.highlighted
        : active,
    groupId:
      typeof observedState?.groupId === 'number'
        ? observedState.groupId
        : typeof typed.groupId === 'number'
          ? typed.groupId
          : -1,
    frozen:
      typeof observedState?.frozen === 'boolean'
        ? observedState.frozen
        : Boolean(typed.frozen),
    discarded:
      typeof observedState?.discarded === 'boolean'
        ? observedState.discarded
        : Boolean(typed.discarded),
    needsAttention:
      typeof observedState?.needsAttention === 'boolean'
        ? observedState.needsAttention
        : Boolean(typed.needsAttention),
    autoDiscardable:
      typeof observedState?.autoDiscardable === 'boolean'
        ? observedState.autoDiscardable
        : typed.autoDiscardable !== false,
    audible:
      typeof observedState?.audible === 'boolean'
        ? observedState.audible
        : Boolean(typed.audible),
    muted:
      typeof observedState?.muted === 'boolean'
        ? observedState.muted
        : Boolean(typed.muted),
    mediaCapture: normalizeMediaCapture(observedState?.mediaCapture ?? typed.mediaCapture),
    loading: Boolean(webContents.loading),
    loadProgress:
      typeof typed.loadProgress === 'number'
        ? Number(typed.loadProgress)
        : webContents.loading
          ? 0.1
          : 1,
    canGoBack: Boolean(webContents.canGoBack),
    canGoForward: Boolean(webContents.canGoForward),
    devToolsOpened: Boolean(typed.devToolsOpened),
    favicons: getWebContentsFavicons(webContents, observedState),
  }
}

export function useTabManagerSnapshot(manager: TabManager): TabManagerSnapshot {
  return React.useSyncExternalStore(
    manager.subscribe.bind(manager),
    manager.getSnapshot,
    manager.getSnapshot,
  )
}

export function deriveBrowserState(
  snapshot: TabManagerSnapshot,
  activeTabId: number | null,
  fallback: Pick<BrowserState, 'currentUrl' | 'title'>,
): BrowserState {
  const tabs = snapshot.tabs.map((wc) =>
    tabFromWebContents(wc, activeTabId, snapshot.observedStates.get(wc)),
  )
  const activeTab = tabs.find((tab) => tab.active) ?? null
  const activeWebContents = activeTab
    ? snapshot.tabs.find((wc) => wc.id === activeTab.tabId) ?? null
    : null

  return {
    ready: snapshot.tabs.length > 0,
    loading: Boolean(activeTab?.loading),
    loadProgress:
      typeof (activeWebContents as BrowserWebContentsHandle | null)?.loadProgress === 'number'
        ? Number((activeWebContents as BrowserWebContentsHandle).loadProgress)
        : activeTab?.loading
          ? 0.1
          : 1,
    canGoBack: Boolean(activeTab?.canGoBack),
    canGoForward: Boolean(activeTab?.canGoForward),
    devToolsOpened: Boolean((activeWebContents as BrowserWebContentsHandle | null)?.devToolsOpened),
    currentUrl: activeTab?.url || fallback.currentUrl,
    title: activeTab?.title || fallback.title,
    tabs,
  }
}

export function deriveTabSlots(
  snapshot: TabManagerSnapshot,
  activeTabId: number | null,
  previousSlots: TabSlotsState = EMPTY_TAB_SLOTS,
): TabSlotsState {
  return tabSlotsFromTabIds(
    snapshot.tabs.map((tab) => tab.id),
    activeTabId,
    previousSlots,
  )
}
