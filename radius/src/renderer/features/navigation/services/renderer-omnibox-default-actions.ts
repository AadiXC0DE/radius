import type { OmnibarDefaultAction, OmnibarOverlaySuggestion } from '@shared/omnibar-overlay/contracts'
import { buildRadiusCoreTerminalPopoutPageUrl, NEWTAB_URL } from '@shared/internal-pages/urls'
import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'

export interface OmnibarDefaultActionContext {
  anchorTabId: number | null
  groupId: string | null
  /** A picker editing an already-created blank pane fills it in place. */
  replaceBlankTab?: boolean
}

export function omnibarDefaultActionContext(
  tabs: Pick<NativeBrowserShellTabsSourceSnapshot, 'tabs' | 'tabGroups'>,
  anchorTabId: number | null,
): OmnibarDefaultActionContext {
  const anchor = tabs.tabs.find(tab => tab.tabId === anchorTabId)
  return {
    anchorTabId: anchor?.tabId ?? null,
    groupId: anchor
      ? tabs.tabGroups.find(group => group.tabIds.includes(anchor.tabId))?.id ?? null
      : null,
  }
}

export function buildOmnibarDefaultActions(
  promptId: string, context: OmnibarDefaultActionContext,
): OmnibarOverlaySuggestion[] {
  const row = (action: OmnibarDefaultAction, title: string): OmnibarOverlaySuggestion => ({
    id: `${promptId}:action:${action}`, paletteAction: action, type: 'radius-action',
    title, url: '', allowedToBeDefaultMatch: true,
    ...(action !== 'new-tab-in-group' && context.anchorTabId !== null && !context.replaceBlankTab
      ? { affordance: 'Hold ⌘ to split' } : {}),
  })
  return [
    ...(context.groupId && !context.replaceBlankTab ? [row('new-tab-in-group', 'New Tab in Group')] : []),
    row('new-terminal', 'New Terminal'),
    row('new-chat', 'New Chat'),
  ]
}

/** Product commands use the existing native tab/split ports, never local order
 * repair. Capture the opening target and reject a stale group/split action. */
export async function performOmnibarDefaultAction(
  action: OmnibarDefaultAction,
  context: OmnibarDefaultActionContext,
  commandHeld: boolean,
  tabs: Pick<NativeBrowserShellTabsSourceSnapshot,
    'tabs' | 'tabGroups' | 'addTab' | 'addTabToGroupRight' | 'splitTabWithUrl'>,
  uniqueId: () => string = () => crypto.randomUUID(),
  navigate?: (tabId: number, url: string) => void | Promise<void>,
): Promise<number | null> {
  const current = omnibarDefaultActionContext(tabs, context.anchorTabId)
  if (context.anchorTabId !== null && current.anchorTabId !== context.anchorTabId) {
    throw new Error('The tab that opened this menu is no longer available.')
  }
  let result: number | null
  if (action === 'new-tab-in-group') {
    if (!context.groupId || current.groupId !== context.groupId) {
      throw new Error('The original tab group is no longer available.')
    }
    result = await tabs.addTabToGroupRight(context.groupId)
  } else {
    const terminalId = action === 'new-terminal' ? uniqueId() : null
    const url = terminalId ? buildRadiusCoreTerminalPopoutPageUrl({
      scopeId: `omnibox:${terminalId}`, conversationId: `omnibox:${terminalId}`,
      terminalInstanceId: terminalId, allowHomeDirectory: true,
      ...(context.replaceBlankTab && context.anchorTabId !== null
        ? { ownerBrowserTabId: context.anchorTabId } : {}),
    }) : NEWTAB_URL
    if (context.replaceBlankTab) {
      const target = tabs.tabs.find(tab => tab.tabId === context.anchorTabId)
      if (!target || target.url !== 'about:blank' || !navigate) {
        throw new Error('The blank pane is no longer available.')
      }
      await navigate(target.tabId, url)
      return target.tabId
    }
    result = commandHeld && context.anchorTabId !== null
      ? await tabs.splitTabWithUrl(url, 'right', { anchorTabId: context.anchorTabId })
      : await tabs.addTab(url)
  }
  if (result === null) throw new Error('The new tab could not be created.')
  return result
}
