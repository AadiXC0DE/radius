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
  return scoped
}
