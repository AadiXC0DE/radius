import * as React from 'react'

import {
  PROJECT_GIT_DIFF_STATS_CHANGED_CHANNEL,
  type ProjectGitDiffStatsChangedMessage,
} from '../../../../shared/internal-pages/contracts/diffs.ts'
import { parseProjectGitDiffPageUrl } from '../../../../shared/internal-pages/urls.ts'
import {
  CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
  toInternalPageMessageEnvelope,
} from '../internal-pages/internal-page-message-envelope.ts'
import {
  clearProjectGitDiffTabStats,
  pruneProjectGitDiffTabStats,
  setProjectGitDiffTabStats,
} from '../state/project-git-diff-tab-stats-store.ts'

import type { BrowserTab, useContentViewRuntime } from './use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

type ProjectGitDiffStatsWebContents = WebContentsHandle & {
  internalPages?: {
    onMessage?: (channel: string, handler: (payload: unknown) => void) => () => void
    refreshInfo?: () => Promise<unknown>
    whenReady?: () => Promise<unknown>
  }
  addEventListener?: (type: string, listener: EventListener) => void
  removeEventListener?: (type: string, listener: EventListener) => void
  url?: string
}

type ProjectGitDiffStatsAttachment = {
  cleanup: () => void
  urlKey: string
  webContentsId: number
}

type MessagePayload = Record<string, unknown>

const DIFF_STATS_BRIDGE_ATTACH_ATTEMPTS = 40
const DIFF_STATS_BRIDGE_ATTACH_RETRY_MS = 50

function toMessagePayload(value: unknown): MessagePayload {
  return value !== null && typeof value === 'object' ? value as MessagePayload : {}
}

function normalizedNullableString(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized || null
}

function normalizeDiffStatsMode(value: unknown): ProjectGitDiffStatsChangedMessage['mode'] {
  return value === 'staged' || value === 'unstaged' ? value : 'branch'
}

export function toProjectGitDiffStatsChangedMessage(value: unknown): ProjectGitDiffStatsChangedMessage | null {
  const record = toMessagePayload(value)
  const projectPath = normalizedNullableString(record.projectPath)
  if (!projectPath) return null
  const additions = Number(record.additions)
  const deletions = Number(record.deletions)
  return {
    projectPath,
    mode: normalizeDiffStatsMode(record.mode),
    baseBranch: normalizedNullableString(record.baseBranch),
    turnId: normalizedNullableString(record.turnId),
    additions: Number.isFinite(additions) ? additions : 0,
    deletions: Number.isFinite(deletions) ? deletions : 0,
    ...(record.partialTotals === true ? { partialTotals: true } : {}),
  }
}

function projectGitDiffTabUrlKey(rawUrl: string | null | undefined): string | null {
  const payload = parseProjectGitDiffPageUrl(rawUrl)
  if (!payload) return null
  return [
    payload.projectPath,
    payload.turnId?.trim() || '',
    payload.mode ?? 'branch',
    payload.baseBranch?.trim() || '',
  ].join('\0')
}

export function projectGitDiffStatsMessageMatchesTabUrl(
  rawUrl: string | null | undefined,
  message: ProjectGitDiffStatsChangedMessage,
): boolean {
  const payload = parseProjectGitDiffPageUrl(rawUrl)
  if (!payload) return false
  if (payload.projectPath !== message.projectPath) return false

  const expectedTurnId = normalizedNullableString(payload.turnId)
  if (expectedTurnId !== normalizedNullableString(message.turnId)) return false
  if (expectedTurnId) return true

  const expectedMode = payload.mode ?? 'branch'
  if (message.mode !== expectedMode) return false

  // The default branch can be discovered after the page first loads. When the
  // URL does not yet carry an explicit base branch, accept the page's value.
  const expectedBaseBranch = normalizedNullableString(payload.baseBranch)
  return !expectedBaseBranch || normalizedNullableString(message.baseBranch) === expectedBaseBranch
}

function webContentsUrl(wc: ProjectGitDiffStatsWebContents, fallbackUrl: string | null | undefined): string {
  const rawUrl = typeof wc.url === 'string' ? wc.url.trim() : ''
  return rawUrl || fallbackUrl || ''
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function installProjectGitDiffStatsListener({
  getTab,
  onAcceptedStatsUrlKey,
  tabId,
  wc,
}: {
  getTab: () => BrowserTab | null
  onAcceptedStatsUrlKey: (urlKey: string) => void
  tabId: number
  wc: ProjectGitDiffStatsWebContents
}): () => void {
  let disposed = false
  let internalPageCleanup: (() => void) | null = null

  const handleStatsPayload = (rawPayload: unknown) => {
    if (disposed) return
    const message = toProjectGitDiffStatsChangedMessage(rawPayload)
    if (!message) return
    const tab = getTab()
    const rawUrl = webContentsUrl(wc, tab?.url)
    if (!projectGitDiffStatsMessageMatchesTabUrl(rawUrl, message)) return
    const currentUrlKey = projectGitDiffTabUrlKey(rawUrl)
    if (currentUrlKey) onAcceptedStatsUrlKey(currentUrlKey)
    setProjectGitDiffTabStats(tab?.tabId ?? tabId, message)
  }

  const attachInternalPageListener = (): boolean => {
    if (internalPageCleanup) return true
    const onMessage = wc.internalPages?.onMessage
    if (typeof onMessage !== 'function') return false
    internalPageCleanup = onMessage(PROJECT_GIT_DIFF_STATS_CHANGED_CHANNEL, handleStatsPayload)
    return true
  }

  const rawIpcListener = ((event: Event) => {
    const rawEvent = event as Event & { channel?: unknown; args?: unknown }
    if (rawEvent.channel !== CONTENT_VIEW_INTERNAL_PAGE_CHANNEL) return
    const envelope = toInternalPageMessageEnvelope(rawEvent.args)
    if (envelope?.channel !== PROJECT_GIT_DIFF_STATS_CHANGED_CHANNEL) return
    handleStatsPayload(envelope.args)
  }) as EventListener

  if (
    typeof wc.addEventListener === 'function' &&
    typeof wc.removeEventListener === 'function'
  ) {
    wc.addEventListener('ipc-message', rawIpcListener)
  }

  void (async () => {
    for (let attempt = 0; attempt < DIFF_STATS_BRIDGE_ATTACH_ATTEMPTS; attempt += 1) {
      if (disposed || attachInternalPageListener()) return
      try { await wc.internalPages?.refreshInfo?.() } catch { /* retry */ }
      if (disposed || attachInternalPageListener()) return
      try { await wc.internalPages?.whenReady?.() } catch { /* retry */ }
      if (disposed || attachInternalPageListener()) return
      await delay(DIFF_STATS_BRIDGE_ATTACH_RETRY_MS)
    }
  })()

  return () => {
    disposed = true
    internalPageCleanup?.()
    if (
      typeof wc.addEventListener === 'function' &&
      typeof wc.removeEventListener === 'function'
    ) {
      wc.removeEventListener('ipc-message', rawIpcListener)
    }
  }
}

export function useProjectGitDiffTabStatsBridge(
  runtime: Pick<ContentViewRuntime, 'browser' | 'getWebContentsById'>,
): void {
  const { tabs } = runtime.browser
  const { getWebContentsById } = runtime
  const tabsRef = React.useRef(tabs)
  const attachmentsRef = React.useRef(new Map<number, ProjectGitDiffStatsAttachment>())
  tabsRef.current = tabs

  React.useEffect(() => {
    const liveTabIds = new Set(tabs.map((tab) => tab.tabId))
    pruneProjectGitDiffTabStats(liveTabIds)

    const diffTabs = new Map<number, { tab: BrowserTab; urlKey: string }>()
    for (const tab of tabs) {
      const urlKey = projectGitDiffTabUrlKey(tab.url)
      if (urlKey) diffTabs.set(tab.tabId, { tab, urlKey })
    }

    for (const [tabId, attachment] of attachmentsRef.current) {
      const diffTab = diffTabs.get(tabId)
      const shouldDetach =
        !diffTab ||
        diffTab.urlKey !== attachment.urlKey ||
        diffTab.tab.webContentsId !== attachment.webContentsId
      if (!shouldDetach) continue
      attachment.cleanup()
      attachmentsRef.current.delete(tabId)
      clearProjectGitDiffTabStats(tabId)
    }

    for (const [tabId, diffTab] of diffTabs) {
      if (attachmentsRef.current.has(tabId)) continue
      const wc = getWebContentsById(tabId) as ProjectGitDiffStatsWebContents | null
      if (!wc) continue
      const attachment: ProjectGitDiffStatsAttachment = {
        webContentsId: wc.id,
        urlKey: diffTab.urlKey,
        cleanup: () => undefined,
      }
      attachment.cleanup = installProjectGitDiffStatsListener({
        tabId,
        wc,
        getTab: () => tabsRef.current.find((candidate) => candidate.tabId === tabId) ?? null,
        onAcceptedStatsUrlKey: (urlKey) => {
          const current = attachmentsRef.current.get(tabId)
          if (current === attachment) current.urlKey = urlKey
        },
      })
      attachmentsRef.current.set(tabId, attachment)
    }
  }, [getWebContentsById, tabs])

  React.useEffect(() => () => {
    for (const attachment of attachmentsRef.current.values()) {
      attachment.cleanup()
    }
    attachmentsRef.current.clear()
  }, [])
}
