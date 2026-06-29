import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'
import { browserSessions } from '../session/index.ts'

import { pickCurrentBrowserTab } from './current-browser-tab.ts'
import { annotateTabRowsWithSession } from './session-tabs.ts'
import { agentTabsUnavailable, normalizeAgentTabSnapshot } from './shared.ts'

/**
 * Backing implementation for the `browser_tabs` tool. The renderer lists the
 * claimable tab strip (chat surfaces excluded at the source); the conversation
 * session overlays durable target identity — which row is the agent-selected
 * target — and contributes pages the strip does not show. Listing never
 * creates pages (`peek`). Falls back to the context's open-tab snapshot when
 * no turn is active.
 */
export async function tabs(
  context: SolAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  const visibleTabIds = new Set((context?.visibleBrowserTabs ?? []).map((tab) => String(tab.tabId)))
  const withVisibleFlag = (tab: Record<string, unknown>) => ({
    ...tab,
    visible: visibleTabIds.has(String(tab.tabId)) || visibleTabIds.has(String(tab.browserTabId)),
  })
  const live = await agentTabsController.list(context)
  if (live.ok && Array.isArray(live.tabs)) {
    const session = browserSessions.peek(context)
    const tabsList = annotateTabRowsWithSession(session, live.tabs.map(normalizeAgentTabSnapshot)).map(withVisibleFlag)
    const current = pickCurrentBrowserTab(tabsList, context?.browserViewContext?.focusedBrowserTabId)
    return {
      ok: true,
      currentBrowserTab: current,
      visibleBrowserTabs: context?.visibleBrowserTabs ?? [],
      browserViewContext: context?.browserViewContext ?? null,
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
      visible: visibleTabIds.has(String(tab.tabId)),
    }))
    .filter((tab) => tab.tabId || tab.url)

  return {
    ok: true,
    currentBrowserTab: context?.currentBrowserTab ?? null,
    visibleBrowserTabs: context?.visibleBrowserTabs ?? [],
    browserViewContext: context?.browserViewContext ?? null,
    tabs: tabsList,
  }
}
