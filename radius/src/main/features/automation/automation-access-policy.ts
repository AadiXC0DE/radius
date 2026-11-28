import type { RadiusAutomationCommand } from '@sandbox-technologies/radius-cli/protocol'

export type RadiusAutomationAccess = 'agent' | 'user'

export const AGENT_FOREGROUND_FOCUS_ERROR =
  'Browser-use agents cannot bring tabs or windows to the foreground. Leave the target backgrounded and report any required user interaction.'

export function isAgentForegroundCommand(command: RadiusAutomationCommand): boolean {
  if (command.verb === 'focus' && (command.resource === 'tab' || command.resource === 'window')) {
    return true
  }
  return command.resource === 'tab' &&
    command.verb === 'open' &&
    command.options?.background !== true
}

export function automationCapabilitiesForAccess(
  capabilities: Record<string, number>,
  access: RadiusAutomationAccess,
): Record<string, number> {
  if (access === 'user') return capabilities
  const scoped = { ...capabilities }
  delete scoped['tabs.focus']
  delete scoped['windows.focus']
  for (const capability of Object.keys(scoped)) {
    if (capability.startsWith('chat.') || capability.startsWith('browser.')) delete scoped[capability]
  }
  return scoped
}

export const AGENT_CHAT_ERROR =
  'Agents cannot use radius chat. Starting, reading, stopping and approving chats belongs to a person.'

/**
 * Every chat command is a person's. An agent holding the agent token could
 * otherwise approve its own permission prompt from its own terminal, start a
 * second agent somewhere it was never pointed at, or read another conversation.
 */
export function isAgentChatCommand(command: RadiusAutomationCommand): boolean {
  return command.resource === 'chat'
}

export const AGENT_OUTSIDE_BROWSER_ERROR =
  'Agents in Radius already have the browser tools. radius browser and radius mcp are for agents outside Radius, and switching that access on belongs to a person.'

/**
 * The outside-agent browser resource is a person's: an agent holding the agent
 * token could otherwise turn outside access on, or open a second browser
 * session that skips its own chat's approvals.
 */
export function isAgentOutsideBrowserCommand(command: RadiusAutomationCommand): boolean {
  return command.resource === 'browser'
}
