import type {
  AgentTabOwnership,
  AgentTabSnapshot,
} from '@shared/tabs/agent-tabs'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabGroup, TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'

export const DEFAULT_AGENT_TASK_GROUP_NAME = 'Agent Task'
const MAX_AGENT_TASK_GROUP_TITLE_LENGTH = 80

export function agentTaskGroupTitle(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_AGENT_TASK_GROUP_NAME
  const title = value.trim().replace(/\s+/g, ' ').slice(0, MAX_AGENT_TASK_GROUP_TITLE_LENGTH)
  return title || DEFAULT_AGENT_TASK_GROUP_NAME
}

export function parseTabId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const targetMatch = /^wc:(\d+)$/.exec(trimmed)
  const publicTabMatch = /^tab_(\d+)$/.exec(trimmed)
  const raw = targetMatch?.[1] ?? publicTabMatch?.[1] ?? trimmed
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

export function findAgentTaskGroup(
  tabGroups: readonly TabGroup[],
  rawTitle: unknown,
): TabGroup | null {
  const title = agentTaskGroupTitle(rawTitle)
  return tabGroups.find((group) => (
    group.kind === 'agent' &&
    !group.pinned &&
    group.name === title
  )) ?? null
}

function positiveIdentity(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function snapshotTab(
  tab: BrowserTab,
  groupId: string | null,
  ownership: AgentTabOwnership | null,
): AgentTabSnapshot {
  // One id per tab. browserTabId is whatever the fork reported for this tab,
  // never the renderer handle standing in for it, and there is no separate
  // WebContents id: on the fork the renderer handle id, the main-process
  // webContents.id and the chrome.tabs id are the same number.
  const browserTabId = String(tab.browserTabId)
  const browserWindowId = positiveIdentity(tab.browserWindowId)
  const identity = {
    tabId: String(tab.tabId),
    browserTabId,
    browserWindowId: browserWindowId === null ? null : String(browserWindowId),
    targetId: null,
    targetWebContentsId: null,
  }

  return {
    identity,
    tabId: identity.tabId,
    browserTabId,
    browserWindowId: identity.browserWindowId,
    targetId: null,
    targetWebContentsId: null,
    title: tab.displayTitle || tab.title || '',
    url: tab.url || '',
    ...(tab.favicons?.[0] ? { favicon: tab.favicons[0] } : {}),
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

/**
 * The claimable tab list exposed to the agent. Chat conversation surfaces
 * (radius://chat?id=...) are the agent's own UI, never a controllable
 * browser target — they are excluded HERE, at construction, so they never
 * enter the wire type. This is the single place the exclusion happens.
 *
 * The bare newtab (no ?id=) is a real, navigable tab, but one sitting in the
 * background is an empty page titled "New Chat": it was offered first in the
 * "Claimable tabs" list ahead of the page the agent was working on. It is
 * listed only when it is the tab in front (the user is on it) or the agent
 * opened it. Claiming it by id still works.
 */
export function claimableTabSnapshots(
  tabs: readonly BrowserTab[],
  tabGroups: readonly TabGroup[],
  ownershipOf: (tabId: number) => AgentTabOwnership | null,
  isChatSurface: (url: string) => boolean,
  isNewTabPage: (url: string) => boolean = () => false,
): AgentTabSnapshot[] {
  return tabs
    .filter((tab) => !isChatSurface(tab.url))
    .filter((tab) => tab.active || !isNewTabPage(tab.url) || ownershipOf(tab.tabId) !== null)
    .map((tab) => snapshotTab(
      tab,
      currentMembership(tabGroups, tab.tabId)?.groupId ?? null,
      ownershipOf(tab.tabId),
    ))
}
