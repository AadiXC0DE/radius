import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'

import { agentTabsUnavailable, normalizeAgentTabSnapshot } from './shared.ts'

/**
 * Backing implementation for the `browser_tabs` tool. Prefers the live
 * Agent Tabs controller; falls back to the context's open-tab snapshot when
 * no turn is active.
 */
export async function tabs(
  context: SolAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  const live = await agentTabsController.list(context)
  if (live.ok && Array.isArray(live.tabs)) {
    const tabsList = live.tabs.map(normalizeAgentTabSnapshot)
    const current = tabsList.find((tab) => tab.current) ?? null
    return {
      ok: true,
      currentBrowserTab: current,
      tabs: tabsList,
    }
  }
  if (!live.ok) {
    if (!agentTabsUnavailable(live)) throw new Error(live.error)
  }

  const currentTabId = context?.currentBrowserTab?.tabId
  const tabsList = (context?.openBrowserTabs ?? [])
    .filter((tab) => tab && typeof tab === 'object')
    .map((tab) => ({
      tabId: String(tab.tabId ?? ''),
      title: typeof tab.title === 'string' ? tab.title : '',
      url: typeof tab.url === 'string' ? tab.url : '',
      current: currentTabId !== undefined && String(tab.tabId) === String(currentTabId),
    }))
    .filter((tab) => tab.tabId || tab.url)

  return {
    ok: true,
    currentBrowserTab: context?.currentBrowserTab ?? null,
    tabs: tabsList,
  }
}
