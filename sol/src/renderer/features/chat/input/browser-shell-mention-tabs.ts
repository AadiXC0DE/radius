import { BROWSER_SHELL_MENTION_PATHS } from './browser-shell-mention-paths.ts'

export type BrowserShellMentionTab = {
  tabId: number
  title: string
  url: string
  favicon?: string
  active: boolean
}

export type BrowserShellSyntheticMention =
  | { kind: 'all-tabs'; label: string; tabIds: number[]; tabs?: BrowserShellMentionTab[] }
  | { kind: 'tab-group'; label: string; groupId: string; tabIds: number[]; tabs?: BrowserShellMentionTab[] }

interface MentionContentNode {
  type: 'mention'
  attrs: Record<string, string>
}

/** TipTap mention chips reference tabs by an opaque `tab:<id>` token. */
function formatTabId(tabId: number): string {
  return `tab:${tabId}`
}

/** Synthetic mentions (tab-group / all-tabs) embed their members as a comma-separated list of tab tokens. */
function joinTabIds(tabIds: readonly number[]): string {
  return tabIds.map(formatTabId).join(',')
}

function mentionContent(attrs: Record<string, string>): MentionContentNode {
  return { type: 'mention', attrs }
}

function tabContextsFor(tabs: readonly BrowserShellMentionTab[] | undefined): string | undefined {
  if (!tabs?.length) return undefined
  return JSON.stringify(
    tabs.map((tab) => ({
      tabId: formatTabId(tab.tabId),
      title: tab.title?.trim() || tab.url || `Tab ${tab.tabId}`,
      url: tab.url,
    })),
  )
}

export function filterBrowserShellMentionTabs(
  tabs: readonly BrowserShellMentionTab[],
  query: string,
): BrowserShellMentionTab[] {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return tabs.slice()
  return tabs.filter((tab) => {
    return (
      tab.title.toLowerCase().includes(trimmed) ||
      tab.url.toLowerCase().includes(trimmed)
    )
  })
}

export function buildBrowserTabMentionContent(tab: BrowserShellMentionTab): MentionContentNode {
  const label = tab.title?.trim() || tab.url || `Tab ${tab.tabId}`
  const tabId = formatTabId(tab.tabId)
  return mentionContent({
    id: tabId,
    tabId,
    kind: 'browser-tab',
    label,
    path: BROWSER_SHELL_MENTION_PATHS.browserTab,
    url: tab.url,
    favicon: tab.favicon ?? '',
  })
}

export function buildAllTabsMentionContent(
  synthetic: Extract<BrowserShellSyntheticMention, { kind: 'all-tabs' }>,
): MentionContentNode {
  const tabContexts = tabContextsFor(synthetic.tabs)
  return mentionContent({
    id: 'all-tabs',
    kind: 'all-tabs',
    label: synthetic.label,
    path: BROWSER_SHELL_MENTION_PATHS.allTabs,
    url: '',
    favicon: '',
    tabIds: joinTabIds(synthetic.tabIds),
    ...(tabContexts ? { tabContexts } : {}),
  })
}

export function buildTabGroupMentionContent(
  synthetic: Extract<BrowserShellSyntheticMention, { kind: 'tab-group' }>,
): MentionContentNode {
  const tabContexts = tabContextsFor(synthetic.tabs)
  return mentionContent({
    id: synthetic.groupId,
    kind: 'tab-group',
    label: synthetic.label,
    path: BROWSER_SHELL_MENTION_PATHS.tabGroup,
    url: '',
    favicon: '',
    tabIds: joinTabIds(synthetic.tabIds),
    ...(tabContexts ? { tabContexts } : {}),
  })
}

export function syntheticMentionsForTabs(
  tabs: readonly BrowserShellMentionTab[],
  splitTabIds?: readonly number[],
): BrowserShellSyntheticMention[] {
  const out: BrowserShellSyntheticMention[] = []
  if (tabs.length > 1) {
    out.push({
      kind: 'all-tabs',
      label: `All open tabs (${tabs.length})`,
      tabIds: tabs.map((t) => t.tabId),
      tabs: [...tabs],
    })
  }
  if (splitTabIds && splitTabIds.length > 1) {
    const splitIdSet = new Set(splitTabIds)
    out.push({
      kind: 'tab-group',
      groupId: 'group:active-split',
      label: `This split (${splitTabIds.length})`,
      tabIds: [...splitTabIds],
      tabs: tabs.filter((tab) => splitIdSet.has(tab.tabId)),
    })
  }
  return out
}
