import { agentTabsOwnershipStore } from './agent-tabs-ownership-store'

export async function controlAgentTab(
  tabId: number, controlId: string, action: 'take-control' | 'stop',
): Promise<boolean> {
  const record = agentTabsOwnershipStore.activeControl(tabId)
  if (!record?.controlLease || agentTabsOwnershipStore.controlId(tabId) !== controlId) return false
  const result = await window.browserShell.agentTabs.control({ controlLease: record.controlLease, action })
  return result.ok
}
