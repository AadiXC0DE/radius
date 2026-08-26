import {
  parseProjectGitDiffPageUrl,
  parseProjectSettingsPageUrl,
} from '@shared/internal-pages/urls'
import type { ProjectGitDiffTurnFileMessage } from '@shared/internal-pages/contracts/diffs'
import type { TabHoverCardPreviewItem } from '@shared/tab-hover-card/contracts'
import { isChatPageUrl } from '@shared/chat/chat-url'

import {
  getBrowserTabChromeTitle,
  type BrowserTabChromeTitleLike,
} from './browser-tab-title'
import type { BrowserTabFaviconStatus } from './browser-tab-display-metadata'
import { PROJECT_SETTINGS_TAB_TITLE } from './project-settings-tab-display-metadata'

type TabHoverCardPreviewTab = BrowserTabChromeTitleLike & {
  diffStats?: {
    additions: number
    deletions: number
  } | null
  faviconStatus?: BrowserTabFaviconStatus | null
  hoverPreviewText?: string | null
  url?: string | null
}

type TabHoverCardDisplayHostTab = BrowserTabChromeTitleLike & {
  hoverPreviewText?: string | null
}

type DiffStats = NonNullable<TabHoverCardPreviewTab['diffStats']>

function sumChangedLines(files: readonly ProjectGitDiffTurnFileMessage[] | null | undefined): {
  additions: number
  deletions: number
} | null {
  if (!files?.length) return null
  return files.reduce((totals, file) => ({
    additions: totals.additions + Math.max(0, Number(file.additions) || 0),
    deletions: totals.deletions + Math.max(0, Number(file.deletions) || 0),
  }), { additions: 0, deletions: 0 })
}

function normalizeDiffStats(value: DiffStats | null | undefined): DiffStats | null {
  if (!value) return null
  const additions = Math.max(0, Number(value.additions) || 0)
  const deletions = Math.max(0, Number(value.deletions) || 0)
  return additions > 0 || deletions > 0 ? { additions, deletions } : null
}

function buildProjectGitDiffPreviewItem(tab: TabHoverCardPreviewTab | null | undefined): TabHoverCardPreviewItem | null {
  const rawUrl = tab?.url
  const diffPage = parseProjectGitDiffPageUrl(rawUrl)
  if (!diffPage) return null

  const lineTotals = normalizeDiffStats(tab?.diffStats) ??
    normalizeDiffStats(sumChangedLines(diffPage.turnFiles))
  if (!lineTotals) return null

  return {
    title: '',
    url: rawUrl ?? '',
    host: '',
    diffStats: lineTotals,
  }
}

function buildChatPreviewItem(tab: TabHoverCardPreviewTab | null | undefined): TabHoverCardPreviewItem | null {
  if (!isChatPageUrl(tab?.url)) return null

  const branchName = tab?.hoverPreviewText?.trim() ?? ''

  return {
    title: getBrowserTabChromeTitle(tab, 'New Chat'),
    url: tab?.url || '',
    host: branchName,
    ...(branchName ? { hostIconName: 'git-branch' } : {}),
  }
}

function buildProjectSettingsPreviewItem(
  tab: TabHoverCardPreviewTab | null | undefined,
): TabHoverCardPreviewItem | null {
  const page = parseProjectSettingsPageUrl(tab?.url)
  if (!page) return null

  const projectName = tab?.hoverPreviewText?.trim() ||
    page.projectLabel ||
    page.projectPath.split(/[\\/]/).filter(Boolean).pop() ||
    page.projectPath

  return {
    title: PROJECT_SETTINGS_TAB_TITLE,
    url: tab?.url || '',
    host: projectName,
  }
}

function buildDefaultPreviewItem(tab: TabHoverCardPreviewTab | null | undefined): TabHoverCardPreviewItem {
  const displayHost = getTabHoverCardDisplayHost(tab)
  return {
    title: getBrowserTabChromeTitle(tab),
    url: tab?.url || '',
    ...(displayHost ? { host: displayHost } : {}),
  }
}

export function getTabHoverCardDisplayHost(tab: TabHoverCardDisplayHostTab | null | undefined): string | undefined {
  if (tab?.displayTitleSource !== 'file') return undefined
  return tab.hoverPreviewText?.trim() || undefined
}

export function buildTabHoverCardPreviewItems(
  tabs: readonly (TabHoverCardPreviewTab | null | undefined)[],
  options: { includeDefaultRows?: boolean } = {},
): TabHoverCardPreviewItem[] | undefined {
  const includeDefaultRows = options.includeDefaultRows ?? tabs.length > 1
  const items = tabs.flatMap((tab): TabHoverCardPreviewItem[] => {
    const diffItem = buildProjectGitDiffPreviewItem(tab)
    if (diffItem) return [diffItem]
    const projectSettingsItem = buildProjectSettingsPreviewItem(tab)
    if (projectSettingsItem) return [projectSettingsItem]
    const chatItem = buildChatPreviewItem(tab)
    if (chatItem) return [chatItem]
    return includeDefaultRows ? [buildDefaultPreviewItem(tab)] : []
  })
  return items.length > 0 ? items : undefined
}
