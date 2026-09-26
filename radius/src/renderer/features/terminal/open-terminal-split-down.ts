import { buildRadiusCoreTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'

type TerminalSplitTarget = Pick<NativeBrowserShellTabsSourceSnapshot,
  'activeTabId' | 'splitTabWithUrl'> & { tabs: readonly { tabId: number }[] }

/** A terminal is a new native split member, never a local terminal dock or
 * a picker placeholder. Capture the active tab before handing off the command. */
export async function openTerminalSplitDown(
  target: TerminalSplitTarget,
  uniqueId: () => string = () => crypto.randomUUID(),
): Promise<number | null> {
  const anchorTabId = target.activeTabId
  if (anchorTabId === null || !target.tabs.some(tab => tab.tabId === anchorTabId)) return null
  const terminalId = uniqueId()
  const url = buildRadiusCoreTerminalPopoutPageUrl({
    scopeId: `shortcut:${terminalId}`,
    conversationId: `shortcut:${terminalId}`,
    terminalInstanceId: terminalId,
    allowHomeDirectory: true,
  })
  // The existing native operation activates the created pane and preserves
  // the anchor's split/group membership. Do not create then repair the layout.
  const tabId = await target.splitTabWithUrl(url, 'down', { anchorTabId })
  if (tabId === null) throw new Error('The terminal split could not be created.')
  return tabId
}
