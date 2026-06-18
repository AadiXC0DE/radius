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
const chatSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('chat'))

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
    if (path === 'chat.resumeTurn') {
      return await browserShell.chatTurnResume(
        args[0] as Parameters<typeof browserShell.chatTurnResume>[0],
      )
    }
    if (path === 'chat.activeTurnForConversation') {
      return await browserShell.chatTurnActiveForConversation(
        args[0] as Parameters<typeof browserShell.chatTurnActiveForConversation>[0],
      )
    }
    if (path === 'chat.hydrateConversation') {
      return await browserShell.chatTurnHydrate(
        args[0] as Parameters<typeof browserShell.chatTurnHydrate>[0],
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
  if (chatSubscriptionPaths.has(path)) {
    const turnId = toStringValue(args[0])
    if (!turnId) throw new Error(`${path} requires a turn id`)
    if (path === 'chat.turnEvents') {
      // Register this host webContents as a main-side subscriber so events fan
      // out to it even for turns it did not originate (e.g. a reloaded surface
      // or a popout window), then relay each raw batch to the surface. The
      // relay is synchronous IPC — it does not depend on this document painting.
      void window.browserShell.chatTurnSubscribe({ turnId })
      const off = window.browserShell.onChatTurnEvents(turnId, (payload) => emit(payload))
      return () => {
        off()
        window.browserShell.chatTurnUnsubscribe({ turnId })
      }
    }
    if (path === 'chat.turnEnd') {
      return window.browserShell.onChatTurnEnd(turnId, (payload) => emit(payload))
    }
  }
  throw new Error(`Sol Core API subscription is not allowed: ${path}`)
}
