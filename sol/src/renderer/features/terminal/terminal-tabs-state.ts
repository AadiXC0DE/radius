import {
  DEFAULT_TERMINAL_INSTANCE_ID,
} from './terminal-constants.ts'
import type { TerminalTab } from './terminal-types.ts'

export function createDefaultTerminalTabs(): TerminalTab[] {
  return [{ instanceId: DEFAULT_TERMINAL_INSTANCE_ID, ordinal: 1 }]
}

export function createTerminalInstanceId(
  now = Date.now(),
  random = Math.random(),
): string {
  return `terminal-${now}-${random.toString(36).slice(2, 8)}`
}

export interface TerminalTabCloseState {
  activeInstanceId: string
  shouldHide: boolean
  tabs: TerminalTab[]
}

export function getTerminalTabCloseState(
  tabs: readonly TerminalTab[],
  activeInstanceId: string,
  closingInstanceId: string,
): TerminalTabCloseState {
  if (tabs.length <= 1) {
    return {
      activeInstanceId,
      shouldHide: true,
      tabs: [...tabs],
    }
  }

  const tabIndex = tabs.findIndex((tab) => tab.instanceId === closingInstanceId)
  const next = tabs.filter((tab) => tab.instanceId !== closingInstanceId)
  const nextActiveInstanceId = activeInstanceId === closingInstanceId
    ? (next[Math.max(0, tabIndex - 1)] ?? next[0])?.instanceId ?? DEFAULT_TERMINAL_INSTANCE_ID
    : activeInstanceId

  return {
    activeInstanceId: nextActiveInstanceId,
    shouldHide: false,
    tabs: next.length > 0 ? next : createDefaultTerminalTabs(),
  }
}
