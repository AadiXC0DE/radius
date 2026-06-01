import { createRequire } from 'node:module'
import type {
  BrowserWindow as ElectronBrowserWindowClass,
  WebContents,
} from 'electron'

import type {
  AgentTabControl,
  AgentTabIdentity,
  AgentTabSnapshot,
  AgentTabsCommandPayload,
  AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import { isBrowserHarnessDisallowedTargetUrl } from '../targets/target-resolver.ts'

export type BrowserTabTargetSnapshot = {
  ids: Set<number>
}

export type BrowserTabControlResolution =
  | {
      status: 'ready'
      target: WebContents
      control: Extract<AgentTabControl, { status: 'ready' }>
    }
  | {
      status: 'unresolved'
      reason: string
    }

type BrowserIdentityCarrier = WebContents & {
  browserTabId?: number
  browserWindowId?: number
  getBrowserIdentity?: () => { browserTabId?: number; browserWindowId?: number }
}

type BrowserTabWithWebContents = {
  webContents?: WebContents | null
}

const require = createRequire(import.meta.url)

function loadElectronBrowserWindow(): typeof ElectronBrowserWindowClass | undefined {
  try {
    return (require('electron') as { BrowserWindow?: typeof ElectronBrowserWindowClass }).BrowserWindow
  } catch {
    return undefined
  }
}

const ElectronBrowserWindow = loadElectronBrowserWindow()

type BrowserWindowWithBrowserTabs = ElectronBrowserWindowClass & {
  getBrowserTab?: (tabId: number) => BrowserTabWithWebContents | null
}

type BrowserTabTargetProvider = (
  browserTabId: number,
  browserWindowId: number | null,
) => WebContents | null

function safeGetUrl(candidate: WebContents): string {
  try {
    return candidate.getURL()
  } catch {
    return ''
  }
}

function safeIsDestroyed(candidate: WebContents): boolean {
  try {
    return candidate.isDestroyed()
  } catch {
    return true
  }
}

function isAllowedCandidate(candidate: WebContents): boolean {
  return !safeIsDestroyed(candidate) && !isBrowserHarnessDisallowedTargetUrl(safeGetUrl(candidate))
}

function normalizeUrlForMatch(raw: string | undefined | null): string {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    return `${url.origin}${url.pathname}${url.search}`
  } catch {
    return raw
  }
}

function urlsMatch(left: string | undefined | null, right: string | undefined | null): boolean {
  const normalizedLeft = normalizeUrlForMatch(left)
  const normalizedRight = normalizeUrlForMatch(right)
  return Boolean(normalizedLeft && normalizedRight && (
    normalizedLeft === normalizedRight ||
    left === right
  ))
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const raw = /^wc:(\d+)$/.exec(trimmed)?.[1] ?? trimmed
  if (!/^\d+$/.test(raw)) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function targetIdFor(candidate: WebContents): string {
  return `wc:${candidate.id}`
}

function readyControl(candidate: WebContents): BrowserTabControlResolution {
  return {
    status: 'ready',
    target: candidate,
    control: {
      status: 'ready',
      targetId: targetIdFor(candidate),
      targetWebContentsId: candidate.id,
    },
  }
}

function unresolved(reason: string): BrowserTabControlResolution {
  return { status: 'unresolved', reason }
}

function candidateBrowserTabId(candidate: WebContents): number | null {
  const typed = candidate as BrowserIdentityCarrier
  if (typeof typed.browserTabId === 'number' && Number.isSafeInteger(typed.browserTabId) && typed.browserTabId > 0) {
    return typed.browserTabId
  }
  try {
    const identity = typed.getBrowserIdentity?.()
    if (
      typeof identity?.browserTabId === 'number' &&
      Number.isSafeInteger(identity.browserTabId) &&
      identity.browserTabId > 0
    ) {
      return identity.browserTabId
    }
  } catch {
    return null
  }
  return null
}

function tabIdentity(tab: AgentTabSnapshot): AgentTabIdentity {
  return tab.identity ?? {
    tabId: tab.tabId,
    browserTabId: tab.browserTabId,
    browserWindowId: tab.browserWindowId ?? null,
    rendererWebContentsId: Number.isSafeInteger(tab.webContentsId) && tab.webContentsId > 0
      ? tab.webContentsId
      : null,
    targetId: tab.targetId,
    targetWebContentsId: tab.targetWebContentsId ?? null,
  }
}

function tabControl(tab: AgentTabSnapshot): AgentTabControl {
  return tab.control ?? {
    status: 'unresolved',
    reason: 'Renderer did not include a resolved browser harness target.',
  }
}

function desiredUrl(payload: AgentTabsCommandPayload | undefined, tab: AgentTabSnapshot | null | undefined): string {
  if (tab?.url) return tab.url
  if (payload && 'url' in payload && typeof payload.url === 'string') return payload.url
  return ''
}

function findByWebContentsId(candidates: readonly WebContents[], webContentsId: number): WebContents | null {
  const candidate = candidates.find((entry) => entry.id === webContentsId)
  return candidate && isAllowedCandidate(candidate) ? candidate : null
}

function findByBrowserTabId(candidates: readonly WebContents[], browserTabId: number): WebContents | null {
  const matches = candidates.filter((candidate) => (
    isAllowedCandidate(candidate) &&
    candidateBrowserTabId(candidate) === browserTabId
  ))
  return matches.length === 1 ? matches[0] : null
}

function defaultBrowserTabTargetProvider(
  browserTabId: number,
  browserWindowId: number | null,
): WebContents | null {
  if (typeof ElectronBrowserWindow?.getAllWindows !== 'function') return null
  const windows = ElectronBrowserWindow.getAllWindows()
  const orderedWindows = browserWindowId === null
    ? windows
    : [
        ...windows.filter((window) => window.id === browserWindowId),
        ...windows.filter((window) => window.id !== browserWindowId),
      ]
  for (const window of orderedWindows) {
    if (window.isDestroyed()) continue
    const tab = (window as BrowserWindowWithBrowserTabs).getBrowserTab?.(browserTabId)
    const wc = tab?.webContents
    if (wc && isAllowedCandidate(wc)) return wc
  }
  return null
}

function findByVerifiedRendererId(
  candidates: readonly WebContents[],
  tab: AgentTabSnapshot | null | undefined,
  url: string,
): WebContents | null {
  if (!tab) return null
  const rendererId = parsePositiveInteger(tabIdentity(tab).rendererWebContentsId) ?? parsePositiveInteger(tab.webContentsId)
  if (rendererId === null) return null
  const candidate = candidates.find((entry) => entry.id === rendererId)
  if (!candidate || !isAllowedCandidate(candidate)) return null

  const candidateUrl = safeGetUrl(candidate)
  if (!url || !candidateUrl) return null
  return urlsMatch(candidateUrl, url) ? candidate : null
}

function findUniqueByUrl(candidates: readonly WebContents[], url: string): WebContents | null {
  if (!url) return null
  const matches = candidates.filter((candidate) =>
    isAllowedCandidate(candidate) && urlsMatch(safeGetUrl(candidate), url)
  )
  return matches.length === 1 ? matches[0] : null
}

function reasonForUrl(candidates: readonly WebContents[], url: string): string {
  if (!url) return 'No renderer tab URL was available for fallback target resolution.'
  const matches = candidates.filter((candidate) =>
    isAllowedCandidate(candidate) && urlsMatch(safeGetUrl(candidate), url)
  )
  if (matches.length > 1) {
    return `URL fallback matched ${matches.length} browser targets; claim by browserTabId or targetId.`
  }
  return 'No live browser harness target matched the renderer tab identity.'
}

function controlForFailure(reason: string): AgentTabControl {
  return { status: 'unresolved', reason }
}

export class BrowserTabRegistry {
  private readonly snapshotsByTabId = new Map<string, AgentTabSnapshot>()
  private readonly snapshotsByBrowserTabId = new Map<string, AgentTabSnapshot>()
  private readonly browserTabTargetProvider: BrowserTabTargetProvider

  constructor(
    browserTabTargetProvider: BrowserTabTargetProvider = defaultBrowserTabTargetProvider,
  ) {
    this.browserTabTargetProvider = browserTabTargetProvider
  }

  snapshot(candidates: readonly WebContents[]): BrowserTabTargetSnapshot {
    return {
      ids: new Set(
        candidates
          .filter((candidate) => !safeIsDestroyed(candidate))
          .map((candidate) => candidate.id),
      ),
    }
  }

  ingestRendererSnapshots(tabs: readonly AgentTabSnapshot[] | AgentTabSnapshot | null | undefined): void {
    const snapshots = Array.isArray(tabs) ? tabs : tabs ? [tabs] : []
    for (const snapshot of snapshots) {
      const identity = tabIdentity(snapshot)
      this.snapshotsByTabId.set(identity.tabId, snapshot)
      this.snapshotsByTabId.set(snapshot.tabId, snapshot)
      if (identity.browserTabId) {
        this.snapshotsByBrowserTabId.set(identity.browserTabId, snapshot)
      }
      if (snapshot.browserTabId) {
        this.snapshotsByBrowserTabId.set(snapshot.browserTabId, snapshot)
      }
    }
  }

  rendererSnapshotForPayload(payload: AgentTabsCommandPayload): AgentTabSnapshot | null {
    const tabId = 'tabId' in payload ? payload.tabId : undefined
    const browserTabId = 'browserTabId' in payload ? payload.browserTabId : undefined
    if (tabId) {
      return this.snapshotsByTabId.get(String(tabId)) ??
        this.snapshotsByBrowserTabId.get(String(tabId)) ??
        null
    }
    if (browserTabId) {
      return this.snapshotsByBrowserTabId.get(String(browserTabId)) ??
        this.snapshotsByTabId.get(String(browserTabId)) ??
        null
    }
    return null
  }

  resolve(options: {
    payload?: AgentTabsCommandPayload
    tab?: AgentTabSnapshot | null
    before?: BrowserTabTargetSnapshot
    candidates: readonly WebContents[]
  }): BrowserTabControlResolution {
    const { payload, before, candidates } = options
    const tab = options.tab ?? (payload ? this.rendererSnapshotForPayload(payload) : null)
    const url = desiredUrl(payload, tab)
    const identity = tab ? tabIdentity(tab) : null

    const rawRequestedTargetId = payload && 'targetId' in payload ? payload.targetId : null
    const requestedTargetId = parsePositiveInteger(rawRequestedTargetId)
    if (requestedTargetId !== null) {
      const explicit = findByWebContentsId(candidates, requestedTargetId)
      return explicit ? readyControl(explicit) : unresolved(`No live browser target matched ${String(rawRequestedTargetId)}.`)
    }

    const readyFromTab = tab ? tabControl(tab) : null
    const tabTargetId = readyFromTab?.status === 'ready'
      ? parsePositiveInteger(readyFromTab.targetWebContentsId)
      : null
    const identityTargetId = parsePositiveInteger(identity?.targetWebContentsId) ?? parsePositiveInteger(identity?.targetId)
    const flatTargetId = parsePositiveInteger(tab?.targetWebContentsId) ?? parsePositiveInteger(tab?.targetId)
    const resolvedTargetId = tabTargetId ?? identityTargetId ?? flatTargetId
    if (resolvedTargetId !== null) {
      const target = findByWebContentsId(candidates, resolvedTargetId)
      if (target) return readyControl(target)
    }

    const requestedBrowserTabId = payload && 'browserTabId' in payload ? parsePositiveInteger(payload.browserTabId) : null
    const browserTabId = requestedBrowserTabId ?? parsePositiveInteger(identity?.browserTabId) ?? parsePositiveInteger(tab?.browserTabId)
    if (browserTabId !== null) {
      const nativeTarget = this.browserTabTargetProvider(browserTabId, parsePositiveInteger(identity?.browserWindowId))
      if (nativeTarget) return readyControl(nativeTarget)
      const target = findByBrowserTabId(candidates, browserTabId)
      if (target) return readyControl(target)
    }

    const rendererTarget = findByVerifiedRendererId(candidates, tab, url)
    if (rendererTarget) return readyControl(rendererTarget)

    if (payload?.kind === 'open' && before) {
      const opened = candidates.filter((candidate) =>
        !before.ids.has(candidate.id) && isAllowedCandidate(candidate)
      )
      const openedByUrl = findUniqueByUrl(opened, url)
      if (openedByUrl) return readyControl(openedByUrl)
      if (opened.length === 1) return readyControl(opened[0])
    }

    const fallback = findUniqueByUrl(candidates, url)
    if (fallback) return readyControl(fallback)

    return unresolved(reasonForUrl(candidates, url))
  }

  withControl(
    tab: AgentTabSnapshot,
    resolution: BrowserTabControlResolution,
    options: { agentSelected?: boolean } = {},
  ): AgentTabSnapshot {
    const identity = tabIdentity(tab)
    if (resolution.status === 'ready') {
      const control = resolution.control
      return {
        ...tab,
        identity: {
          ...identity,
          targetId: control.targetId,
          targetWebContentsId: control.targetWebContentsId,
        },
        browserWindowId: identity.browserWindowId,
        webContentsId: identity.rendererWebContentsId ?? tab.webContentsId,
        targetId: control.targetId,
        targetWebContentsId: control.targetWebContentsId,
        agentSelected: options.agentSelected ?? tab.agentSelected === true,
        control,
      }
    }

    return {
      ...tab,
      identity: {
        ...identity,
        targetId: null,
        targetWebContentsId: null,
      },
      browserWindowId: identity.browserWindowId,
      webContentsId: identity.rendererWebContentsId ?? tab.webContentsId,
      targetId: null,
      targetWebContentsId: null,
      agentSelected: false,
      control: controlForFailure(resolution.reason),
    }
  }

  annotateResponse(
    response: AgentTabsResponse,
    resolution: BrowserTabControlResolution,
    options: { agentSelected?: boolean } = {},
  ): AgentTabsResponse {
    if (!response.ok) return response
    this.ingestRendererSnapshots(response.tab ?? response.tabs)
    return {
      ...response,
      ...(response.tab !== undefined
        ? { tab: response.tab ? this.withControl(response.tab, resolution, options) : response.tab }
        : {}),
      ...(response.tabs ? { tabs: response.tabs } : {}),
    }
  }

  annotateList(
    response: AgentTabsResponse,
    candidates: readonly WebContents[],
    agentSelectedWebContentsId: number | null,
  ): AgentTabsResponse {
    if (!response.ok || !response.tabs) return response
    this.ingestRendererSnapshots(response.tabs)
    return {
      ...response,
      tabs: response.tabs.map((tab) => {
        const resolution = this.resolve({ tab, candidates })
        const agentSelected = resolution.status === 'ready' &&
          agentSelectedWebContentsId !== null &&
          resolution.control.targetWebContentsId === agentSelectedWebContentsId
        return this.withControl(tab, resolution, { agentSelected: agentSelected || tab.agentSelected === true })
      }),
    }
  }
}

export const browserTabRegistry = new BrowserTabRegistry()
