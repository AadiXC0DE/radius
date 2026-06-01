import type {
  AgentTabOwnership,
  AgentTabSnapshot,
} from '@shared/tabs/agent-tabs'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabGroup, TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'

export const AGENT_TABS_GROUP_NAME = 'Agent Tabs'

export function parseTabId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const targetMatch = /^wc:(\d+)$/.exec(trimmed)
  const raw = targetMatch?.[1] ?? trimmed
  if (!/^\d+$/.test(raw)) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export function currentMembership(
  tabGroups: readonly TabGroup[],
  tabId: number,
): TabGroupMembershipTarget {
  for (const group of tabGroups) {
    const index = group.tabIds.indexOf(tabId)
    if (index >= 0) return { groupId: group.id, tabIndex: index }
  }
  return null
}

export function findAgentGroup(tabGroups: readonly TabGroup[]): TabGroup | null {
  return tabGroups.find((group) => group.kind === 'agent') ??
    tabGroups.find((group) => group.name === AGENT_TABS_GROUP_NAME) ??
    null
}

function positiveIdentity(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function snapshotTab(
  tab: BrowserTab,
  groupId: string | null,
  ownership: AgentTabOwnership | null,
): AgentTabSnapshot {
  const rendererWebContentsId = positiveIdentity(tab.webContentsId) ?? tab.tabId
  const browserTabId = String(positiveIdentity(tab.browserTabId) ?? tab.tabId)
  const browserWindowId = positiveIdentity(tab.browserWindowId)
  const identity = {
    tabId: String(tab.tabId),
    browserTabId,
    browserWindowId: browserWindowId === null ? null : String(browserWindowId),
    rendererWebContentsId,
    targetId: null,
    targetWebContentsId: null,
  }

  return {
    identity,
    tabId: identity.tabId,
    browserTabId,
    browserWindowId: identity.browserWindowId,
    webContentsId: rendererWebContentsId,
    targetId: null,
    targetWebContentsId: null,
    title: tab.displayTitle || tab.title || '',
    url: tab.url || '',
    active: tab.active,
    agentSelected: false,
    ownership,
    groupId,
    control: {
      status: 'unresolved',
      reason: 'Renderer snapshots do not own browser harness target resolution.',
    },
  }
}
