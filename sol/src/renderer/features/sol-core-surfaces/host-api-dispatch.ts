import {
  getSolCoreHostApiRequestGroupPaths,
  getSolCoreHostApiSubscriptionGroupPaths,
} from '@shared/sol-core-surfaces/capabilities'

const projectGitMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('projectGit'))
const terminalMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('terminal'))
const skillsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('skills'))
const chatMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('chat'))
const projectGitSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('projectGit'))
const terminalSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('terminal'))
const settingsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('settings'))
const skillsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('skills'))

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export async function invokeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
): Promise<unknown> {
  const browserShell = window.browserShell
  if (path === 'projectGit.reportHeightTrace') {
    browserShell.projectGit.reportHeightTrace?.(toRecord(args[0]))
    return null
  }
  if (projectGitMethodPaths.has(path)) {
    const method = path.slice('projectGit.'.length) as keyof typeof browserShell.projectGit
    const handler = browserShell.projectGit[method]
    if (typeof handler !== 'function') throw new Error(`projectGit method unavailable: ${method}`)
    return await (handler as (...methodArgs: unknown[]) => unknown)(...args)
  }
  if (terminalMethodPaths.has(path)) {
    const method = path.slice('terminal.'.length) as keyof typeof browserShell.terminal
    const handler = browserShell.terminal[method]
    if (typeof handler !== 'function') throw new Error(`terminal method unavailable: ${method}`)
    return await (handler as (...methodArgs: unknown[]) => unknown)(...args)
  }
  if (path === 'settings.getPreferences') {
    return await browserShell.getSettingsPreferences()
  }
  if (skillsMethodPaths.has(path)) {
    const method = path.slice('skills.'.length) as keyof typeof browserShell.skills
    const handler = browserShell.skills?.[method]
    if (typeof handler !== 'function') throw new Error(`skills method unavailable: ${method}`)
    return await (handler as (...methodArgs: unknown[]) => unknown)(...args)
  }
  if (chatMethodPaths.has(path)) {
    if (path === 'chat.generateTitle') {
      return await browserShell.generateChatTitle(
        args[0] as Parameters<typeof browserShell.generateChatTitle>[0],
      )
    }
  }
  throw new Error(`Sol Core API path is not allowed: ${path}`)
}

export function subscribeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
  emit: (payload: unknown) => void,
): (() => void) | null {
  if (projectGitSubscriptionPaths.has(path)) {
    return window.browserShell.projectGit.onChanged((payload) => emit(payload))
  }
  if (terminalSubscriptionPaths.has(path)) {
    const terminalId = toStringValue(args[0])
    if (!terminalId) throw new Error(`${path} requires a terminal id`)
    if (path === 'terminal.onData') {
      return window.browserShell.terminal.onData(terminalId, (payload) => emit(payload))
    }
    if (path === 'terminal.onState') {
      return window.browserShell.terminal.onState(terminalId, (payload) => emit(payload))
    }
  }
  if (settingsSubscriptionPaths.has(path)) {
    return window.browserShell.onSettingsPreferencesUpdated((preferences) => emit(preferences))
  }
  if (skillsSubscriptionPaths.has(path)) {
    return window.browserShell.skills.onChanged(() => emit({}))
  }
  throw new Error(`Sol Core API subscription is not allowed: ${path}`)
}
