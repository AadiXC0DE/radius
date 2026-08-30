import {
  NATIVE_BROWSER_SHELL_GROUP_COMMANDS,
  NATIVE_BROWSER_SHELL_TAB_COMMANDS,
  type NativeBrowserShellIntent,
} from './contracts'

export function parseNativeBrowserShellIntent(raw: string): NativeBrowserShellIntent | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    const shellId = typeof value.shellId === 'string' ? value.shellId.slice(0, 256) : ''
    if (!shellId) return null
    if (value.action === 'activate-tab' || value.action === 'close-tab') {
      const tabId = Number(value.tabId)
      return Number.isInteger(tabId) && tabId > 0
        ? { shellId, action: value.action, tabId }
        : null
    }
    if (
      value.action === 'new-tab' ||
      value.action === 'go-back' ||
      value.action === 'go-forward' ||
      value.action === 'reload' ||
      value.action === 'stop' ||
      value.action === 'toggle-sidebar'
    ) {
      return { shellId, action: value.action }
    }
    if (value.action === 'navigate') {
      return {
        shellId,
        action: 'navigate',
        value: typeof value.value === 'string' ? value.value.slice(0, 16_384) : '',
      }
    }
    if (value.action === 'resize-sidebar') {
      const width = Number(value.width)
      return Number.isFinite(width) && width >= 160 && width <= 600
        ? { shellId, action: 'resize-sidebar', width }
        : null
    }
    if (value.action === 'tab-command') {
      const tabId = Number(value.tabId)
      const command = value.command
      if (
        !Number.isInteger(tabId) ||
        tabId <= 0 ||
        typeof command !== 'string' ||
        !NATIVE_BROWSER_SHELL_TAB_COMMANDS.includes(
          command as (typeof NATIVE_BROWSER_SHELL_TAB_COMMANDS)[number],
        )
      ) return null
      return {
        shellId,
        action: 'tab-command',
        tabId,
        command: command as (typeof NATIVE_BROWSER_SHELL_TAB_COMMANDS)[number],
      }
    }
    if (value.action === 'group-command') {
      const groupId = typeof value.groupId === 'string' ? value.groupId.slice(0, 256) : ''
      const command = value.command
      if (
        !groupId ||
        typeof command !== 'string' ||
        !NATIVE_BROWSER_SHELL_GROUP_COMMANDS.includes(
          command as (typeof NATIVE_BROWSER_SHELL_GROUP_COMMANDS)[number],
        )
      ) return null
      return {
        shellId,
        action: 'group-command',
        groupId,
        command: command as (typeof NATIVE_BROWSER_SHELL_GROUP_COMMANDS)[number],
        ...(typeof value.value === 'string' ? { value: value.value.slice(0, 1_000) } : {}),
      }
    }
    if (value.action === 'reorder-tab') {
      const tabId = Number(value.tabId)
      const targetTabId = Number(value.targetTabId)
      const index = Number(value.index)
      const targetGroupTabIndex = value.targetGroupTabIndex === null
        ? null
        : Number(value.targetGroupTabIndex)
      if (
        !Number.isInteger(tabId) || tabId <= 0 ||
        !Number.isInteger(targetTabId) || targetTabId <= 0 ||
        !Number.isInteger(index) || index < 0 || index > 10_000 ||
        (targetGroupTabIndex !== null && (
          !Number.isInteger(targetGroupTabIndex) || targetGroupTabIndex < 0 || targetGroupTabIndex > 10_000
        ))
      ) return null
      return {
        shellId,
        action: 'reorder-tab',
        tabId,
        targetTabId,
        targetGroupId: typeof value.targetGroupId === 'string'
          ? value.targetGroupId.slice(0, 256)
          : null,
        targetGroupTabIndex,
        index,
      }
    }
    if (value.action === 'reorder-group') {
      const groupId = typeof value.groupId === 'string' ? value.groupId.slice(0, 256) : ''
      const index = Number(value.index)
      return groupId && Number.isInteger(index) && index >= 0 && index <= 10_000
        ? { shellId, action: 'reorder-group', groupId, index }
        : null
    }
  } catch {
    // Malformed native callbacks are ignored at the bridge boundary.
  }
  return null
}
