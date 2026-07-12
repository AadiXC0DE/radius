import {
  getCoronaSurfaceCapabilitySnapshot,
  getSolCoreHostApiRequestGroupPaths,
  getSolCoreHostApiSubscriptionGroupPaths,
  isCoronaCapabilityAllowedForSurface,
} from '@shared/sol-core-surfaces/capabilities'
import { CORONA_API_VERSION } from '@shared/sol-core-surfaces/corona-api'
import type { CoronaSurfaceState } from '@shared/sol-core-surfaces/corona-api'
import type { SolCoreSurfaceName } from '@shared/sol-core-surfaces/manifest'
import type {
  NativeBrowserCredentialChooseRequest,
  NativeBrowserCredentialChooseResponse,
  NativeBrowserCredentialFillRequest,
  NativeBrowserCredentialSuggestionsRequest,
} from '@shared/native-browser/contracts'

const runtimeMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('runtime'))
const capabilityMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('capabilities'))
const permissionMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('permissions'))
const viewMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('views'))
const tabsReadMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('tabsRead'))
const tabsMutateMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('tabsMutate'))
const credentialsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('credentials'))
const windowsReadMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('windowsRead'))
const windowsMutateMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('windowsMutate'))
const profilesReadMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('profilesRead'))
const profilesMutateMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('profilesMutate'))
const commandsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('commands'))
const workspaceMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('workspace'))
const fsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('fs'))
const agentMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('agent'))
const projectGitMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('projectGit'))
const debugLogMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('debugLog'))
const terminalMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('terminal'))
const skillsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('skills'))
const chatMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('chat'))

const runtimeSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('runtime'))
const permissionSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('permissions'))
const tabsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('tabs'))
const windowsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('windows'))
const profilesSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('profiles'))
const commandsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('commands'))
const workspaceSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('workspace'))
const agentSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('agent'))
const projectGitSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('projectGit'))
const terminalSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('terminal'))
const settingsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('settings'))
const skillsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('skills'))
const chatSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('chat'))

/**
 * The identity the host binds to a surface, derived from the surface's own URL
 * and host metadata. The extension page can use this as a convenient default,
 * but cannot forge it in request payloads.
 */
export interface SolCoreSurfaceScope {
  chatConversationId: string | null
  surfaceName?: SolCoreSurfaceName | null
  href?: string | null
}

const chatConversationScopedPaths = new Set<string>([
  'chat.hydrateConversation',
  'chat.activeTurnForConversation',
  'chat.resumeTurn',
  'chat.resumeAdvice',
  'chat.stopBackgroundTask',
  'agent.hydrateConversation',
  'agent.activeTurnForConversation',
  'agent.resumeTurn',
  'agent.resumeAdvice',
  'agent.stopBackgroundTask',
])

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function toNumberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const numberValue = Number(value)
    return Number.isFinite(numberValue) ? numberValue : null
  }
  return null
}

function firstArg(args: unknown[]): Record<string, unknown> {
  return toRecord(args[0])
}

function capabilityFromArg(value: unknown): string {
  if (typeof value === 'string') return value
  const record = toRecord(value)
  return toStringValue(record.capability) || toStringValue(record.permission)
}

function requireChatConversationId(path: string, scope: SolCoreSurfaceScope | undefined): string {
  const conversationId = scope?.chatConversationId
  if (!conversationId) {
    throw new Error(`Corona agent path requires a bound conversation surface: ${path}`)
  }
  return conversationId
}

function nativeTabId(request: Record<string, unknown>): number {
  const tabId = toNumberValue(request.tabId ?? request.id)
  if (tabId === null) throw new Error('Corona tabs request requires a numeric tabId')
  return tabId
}

function requestForNativeTab(args: unknown[]): { tabId: number } {
  return { tabId: nativeTabId(firstArg(args)) }
}

function withNativeTabId(args: unknown[]): Record<string, unknown> {
  const request = firstArg(args)
  return {
    ...request,
    tabId: nativeTabId(request),
  }
}

function permissionResult(scope: SolCoreSurfaceScope | undefined, permission: string) {
  const granted = isCoronaCapabilityAllowedForSurface(scope?.surfaceName ?? null, permission)
  return {
    permission,
    state: granted ? 'granted' : 'denied',
    ...(granted ? {} : { reason: 'Capability is not declared for this surface.' }),
  }
}

/**
 * Stamp the surface's own conversation onto a conversation-scoped chat request,
 * overwriting any caller-supplied conversation id. Pure so the scoping rule can
 * be unit-tested without the IPC bridge.
 */
export function scopeChatRequestArgs(
  path: string,
  args: unknown[],
  scope: SolCoreSurfaceScope | undefined,
): unknown[] {
  if (!chatConversationScopedPaths.has(path)) return args
  const conversationId = requireChatConversationId(path, scope)
  return [{ ...toRecord(args[0]), conversationId }]
}

export function subscribeChatTurnStream(
  kind: 'events' | 'end',
  turnId: string,
  conversationId: string,
  emit: (payload: unknown) => void,
): () => void {
  const shell = window.browserShell
  const off = kind === 'events'
    ? shell.onChatTurnEvents(turnId, (payload) => emit(payload))
    : shell.onChatTurnEnd(turnId, (payload) => emit(payload))
  let leased = false
  let disposed = false
  void shell.chatTurnSubscribe({ turnId, conversationId })
    .then((response) => {
      if (!response?.ok || response.active === false) return
      if (disposed) shell.chatTurnUnsubscribe({ turnId, conversationId })
      else leased = true
    })
    .catch(() => undefined)
  return () => {
    disposed = true
    off()
    if (leased) {
      leased = false
      shell.chatTurnUnsubscribe({ turnId, conversationId })
    }
  }
}

function getRuntimeContext(scope?: SolCoreSurfaceScope) {
  return {
    apiVersion: CORONA_API_VERSION,
    surfaceName: scope?.surfaceName ?? null,
    href: scope?.href ?? (typeof window.location?.href === 'string' ? window.location.href : null),
    hostReady: true,
    chatConversationId: scope?.chatConversationId ?? null,
  }
}

function getRuntimeSurfaceState(scope?: SolCoreSurfaceScope): CoronaSurfaceState {
  const context = getRuntimeContext(scope)
  return {
    ...context,
    namespace: 'corona',
    disposed: false,
    webContentsId: 0,
    page: null,
    activeSubscriptions: [],
    webContents: {
      id: 0,
      url: context.href,
      ready: true,
      destroyed: false,
      state: {},
    },
  }
}

async function invokeTabsPath(path: string, args: unknown[]): Promise<unknown> {
  const nativeBrowser = window.browserShell.nativeBrowser
  if (path === 'tabs.getSnapshot') return await nativeBrowser.getTabsSnapshot()
  if (path === 'tabs.list') return (await nativeBrowser.getTabsSnapshot()).tabs
  if (path === 'tabs.get') {
    const tabId = nativeTabId(firstArg(args))
    return (await nativeBrowser.getTabsSnapshot()).tabs.find((tab) => tab.id === tabId) ?? null
  }
  if (path === 'tabs.activate') return await nativeBrowser.setActive(requestForNativeTab(args))
  if (path === 'tabs.move') return await nativeBrowser.move(withNativeTabId(args) as never)
  if (path === 'tabs.close') return await nativeBrowser.close(requestForNativeTab(args))
  if (path === 'tabs.duplicate') return await nativeBrowser.duplicate(requestForNativeTab(args))
  if (path === 'tabs.navigate') return await nativeBrowser.navigate(withNativeTabId(args) as never)
  if (path === 'tabs.reload') return await nativeBrowser.reload(withNativeTabId(args) as never)
  if (path === 'tabs.goBack') return await nativeBrowser.goBack(requestForNativeTab(args))
  if (path === 'tabs.goForward') return await nativeBrowser.goForward(requestForNativeTab(args))
  if (path === 'tabs.stop') return await nativeBrowser.stop(requestForNativeTab(args))
  if (path === 'tabs.group') return await nativeBrowser.groupTabs(firstArg(args) as never)
  if (path === 'tabs.ungroup') return await nativeBrowser.ungroupTabs(firstArg(args) as never)
  if (path === 'tabs.updateGroup') return await nativeBrowser.updateGroup(firstArg(args) as never)
  if (path === 'tabs.moveGroup') return await nativeBrowser.moveGroup(firstArg(args) as never)
  if (path === 'tabs.getSession') return await nativeBrowser.getSession()
  if (path === 'tabs.getSessionWindow') return await nativeBrowser.getSessionWindow(args[0] as never)
  if (path === 'tabs.getSessionWindows') return await nativeBrowser.getSessionWindows()
  if (path === 'tabs.setSessionWindow') return await nativeBrowser.setSessionWindow(firstArg(args) as never)
  if (path === 'tabs.getRecentlyClosed') return await nativeBrowser.getRecentlyClosed()
  if (path === 'tabs.getSavedGroups') return await nativeBrowser.getSavedGroups()
  if (path === 'tabs.openSavedGroup') return await nativeBrowser.openSavedGroup(firstArg(args) as never)
  if (path === 'tabs.removeSavedGroup') return await nativeBrowser.removeSavedGroup(firstArg(args) as never)
  if (path === 'tabs.update') {
    const request = withNativeTabId(args)
    const tabId = request.tabId as number
    if (typeof request.url === 'string') await nativeBrowser.navigate({ tabId, url: request.url })
    if (typeof request.active === 'boolean' && request.active) await nativeBrowser.setActive({ tabId })
    if (typeof request.pinned === 'boolean') await nativeBrowser.setPinned({ tabId, value: request.pinned })
    if (typeof request.muted === 'boolean') await nativeBrowser.setMuted({ tabId, value: request.muted })
    if (typeof request.highlighted === 'boolean') await nativeBrowser.setHighlighted({ tabId, value: request.highlighted })
    if (typeof request.frozen === 'boolean') await nativeBrowser.setFrozen({ tabId, value: request.frozen })
    if (typeof request.autoDiscardable === 'boolean') {
      await nativeBrowser.setAutoDiscardable({ tabId, value: request.autoDiscardable })
    }
    return (await nativeBrowser.getTabsSnapshot()).tabs.find((tab) => tab.id === tabId) ?? null
  }
  throw new Error(`Corona tabs method unavailable: ${path}`)
}

function suggestionIdFromRequest(request: Record<string, unknown>): string {
  const suggestionId = toStringValue(request.suggestionId)
  return suggestionId || toStringValue(request.id)
}

async function invokeCredentialsPath(path: string, args: unknown[]): Promise<unknown> {
  const nativeBrowser = window.browserShell.nativeBrowser
  const request = firstArg(args)
  const tabId = nativeTabId(request)
  if (path === 'credentials.getSuggestions') {
    return await nativeBrowser.getCredentialSuggestions({
      tabId,
      ...(request.reason === 'login' ? { reason: 'login' as const } : {}),
    } satisfies NativeBrowserCredentialSuggestionsRequest)
  }

  if (path === 'credentials.choose') {
    const suggestionId = suggestionIdFromRequest(request)
    if (!suggestionId) {
      throw new Error('Corona credentials.choose requires a suggestionId')
    }
    const choice = await nativeBrowser.chooseCredential({
      tabId,
      suggestionId,
    } satisfies NativeBrowserCredentialChooseRequest) as NativeBrowserCredentialChooseResponse
    if (!choice.credentialRef || !choice.username) {
      throw new Error(choice.reason || 'Corona credentials.choose could not find the requested suggestion')
    }
    return {
      credentialRef: choice.credentialRef,
      username: choice.username,
    }
  }

  if (path === 'credentials.fill') {
    const credentialRef = toStringValue(request.credentialRef)
    const suggestionId = suggestionIdFromRequest(request)
    const username = toStringValue(request.username)
    const fieldHint = request.fieldHint === 'username' || request.fieldHint === 'password'
      ? request.fieldHint
      : null
    return await nativeBrowser.fillCredential({
      tabId,
      ...(credentialRef ? { credentialRef } : {}),
      ...(suggestionId ? { suggestionId } : {}),
      ...(username ? { username } : {}),
      ...(fieldHint ? { fieldHint } : {}),
      submit: request.submit === true,
    } satisfies NativeBrowserCredentialFillRequest)
  }

  throw new Error(`Corona credentials method unavailable: ${path}`)
}

async function invokeWindowsPath(path: string, args: unknown[]): Promise<unknown> {
  const nativeBrowser = window.browserShell.nativeBrowser
  if (path === 'windows.getSnapshot' || path === 'windows.list') return await nativeBrowser.getSessionWindows()
  if (path === 'windows.get') return await nativeBrowser.getSessionWindow(args[0] as never)
  if (path === 'windows.update') return await nativeBrowser.setSessionWindow(firstArg(args) as never)
  if (path === 'windows.focus') {
    throw new Error('Corona windows.focus is not available in this host build')
  }
  throw new Error(`Corona windows method unavailable: ${path}`)
}

async function invokeProfilesPath(path: string, args: unknown[]): Promise<unknown> {
  const profiles = window.browserShell.profiles
  if (path === 'profiles.list') return await profiles.listProfiles()
  if (path === 'profiles.getCurrent') return await profiles.getCurrentProfile()
  if (path === 'profiles.openWindow') return await profiles.openProfileWindow(toStringValue(args[0]))
  if (path === 'profiles.switch') return await profiles.switchProfile(toStringValue(args[0]))
  throw new Error(`Corona profiles method unavailable: ${path}`)
}

async function invokeCommandsPath(path: string, args: unknown[]): Promise<unknown> {
  const extensions = window.browserShell.extensions
  if (path === 'commands.list') return await extensions.getCommands(args[0] as never)
  if (path === 'commands.execute') return await extensions.executeCommand(firstArg(args) as never)
  throw new Error(`Corona commands method unavailable: ${path}`)
}

async function invokeWorkspacePath(path: string, args: unknown[]): Promise<unknown> {
  const recentWorkspaces = window.browserShell.recentWorkspaces
  if (path === 'workspace.getSnapshot' || path === 'workspace.listRecent') {
    return await recentWorkspaces.list()
  }
  if (path === 'workspace.recordRecent') return await recentWorkspaces.record(firstArg(args) as never)
  if (path === 'workspace.removeRecent') return await recentWorkspaces.remove(firstArg(args) as never)
  if (path === 'workspace.clearRecent') return await recentWorkspaces.clear()
  throw new Error(`Corona workspace method unavailable: ${path}`)
}

async function invokeAgentPath(path: string, args: unknown[], scope?: SolCoreSurfaceScope): Promise<unknown> {
  const browserShell = window.browserShell
  const scopedArgs = scopeChatRequestArgs(path, args, scope)
  if (path === 'agent.resumeTurn') {
    return await browserShell.chatTurnResume(
      scopedArgs[0] as Parameters<typeof browserShell.chatTurnResume>[0],
    )
  }
  if (path === 'agent.activeTurnForConversation') {
    return await browserShell.chatTurnActiveForConversation(
      scopedArgs[0] as Parameters<typeof browserShell.chatTurnActiveForConversation>[0],
    )
  }
  if (path === 'agent.hydrateConversation') {
    return await browserShell.chatTurnHydrate(
      scopedArgs[0] as Parameters<typeof browserShell.chatTurnHydrate>[0],
    )
  }
  if (path === 'agent.resumeAdvice') {
    return await browserShell.chatTurnResumeAdvice(
      scopedArgs[0] as Parameters<typeof browserShell.chatTurnResumeAdvice>[0],
    )
  }
  if (path === 'agent.dismissResumeWarning') {
    return await browserShell.chatResumeWarningDismiss(
      scopedArgs[0] as Parameters<typeof browserShell.chatResumeWarningDismiss>[0],
    )
  }
  if (path === 'agent.stopBackgroundTask') {
    return await browserShell.chatBackgroundTaskStop(
      scopedArgs[0] as Parameters<typeof browserShell.chatBackgroundTaskStop>[0],
    )
  }
  if (path === 'agent.start') return await browserShell.chatTurnStart(args[0] as never)
  if (path === 'agent.send') return await browserShell.chatTurnContinue(args[0] as never)
  if (path === 'agent.steer') return await browserShell.chatTurnSteer(args[0] as never)
  if (path === 'agent.stop') {
    browserShell.chatTurnCancel(args[0] as never)
    return null
  }
  throw new Error(`Corona agent method unavailable: ${path}`)
}

export async function invokeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
  scope?: SolCoreSurfaceScope,
): Promise<unknown> {
  const browserShell = window.browserShell
  if (runtimeMethodPaths.has(path)) {
    const context = getRuntimeContext(scope)
    if (path === 'runtime.getContext') return context
    const surfaceState = getRuntimeSurfaceState(scope)
    if (path === 'runtime.getSurfaceState') return surfaceState
    return {
      context,
      surfaceState,
      capabilities: getCoronaSurfaceCapabilitySnapshot(scope?.surfaceName ?? null),
      transport: {
        kind: 'contentview',
        privateChannels: true,
      },
    }
  }
  if (capabilityMethodPaths.has(path)) {
    const snapshot = getCoronaSurfaceCapabilitySnapshot(scope?.surfaceName ?? null)
    const capability = capabilityFromArg(args[0])
    if (path === 'capabilities.get') return snapshot
    if (path === 'capabilities.list') return snapshot.actions
    if (path === 'capabilities.has') {
      return isCoronaCapabilityAllowedForSurface(scope?.surfaceName ?? null, capability)
    }
    if (path === 'capabilities.require') {
      if (isCoronaCapabilityAllowedForSurface(scope?.surfaceName ?? null, capability)) return true
      throw new Error(`Missing Corona capability: ${capability}`)
    }
  }
  if (permissionMethodPaths.has(path)) {
    const permission = capabilityFromArg(args[0])
    if (path === 'permissions.revoke') {
      return {
        permission,
        state: 'denied',
        reason: 'First-party Corona permissions are manifest-controlled in v1.',
      }
    }
    return permissionResult(scope, permission)
  }
  if (viewMethodPaths.has(path)) {
    if (path === 'views.openSettings') return await browserShell.openSettings(firstArg(args))
  }
  if (tabsReadMethodPaths.has(path) || tabsMutateMethodPaths.has(path)) return await invokeTabsPath(path, args)
  if (credentialsMethodPaths.has(path)) return await invokeCredentialsPath(path, args)
  if (windowsReadMethodPaths.has(path) || windowsMutateMethodPaths.has(path)) return await invokeWindowsPath(path, args)
  if (profilesReadMethodPaths.has(path) || profilesMutateMethodPaths.has(path)) return await invokeProfilesPath(path, args)
  if (commandsMethodPaths.has(path)) return await invokeCommandsPath(path, args)
  if (workspaceMethodPaths.has(path)) return await invokeWorkspacePath(path, args)
  if (fsMethodPaths.has(path)) {
    if (path === 'fs.read') return await browserShell.readTextFile(firstArg(args))
    if (path === 'fs.list') return await browserShell.listWorkspaceFiles(firstArg(args))
    throw new Error(`Corona fs method unavailable: ${path}`)
  }
  if (agentMethodPaths.has(path)) return await invokeAgentPath(path, args, scope)
  if (path === 'projectGit.reportHeightTrace') {
    browserShell.projectGit.reportHeightTrace?.(toRecord(args[0]))
    return null
  }
  if (debugLogMethodPaths.has(path)) {
    return await browserShell.debugLog(toRecord(args[0]) as Parameters<typeof browserShell.debugLog>[0])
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
    const scopedArgs = scopeChatRequestArgs(path, args, scope)
    if (path === 'chat.resumeTurn') {
      return await browserShell.chatTurnResume(
        scopedArgs[0] as Parameters<typeof browserShell.chatTurnResume>[0],
      )
    }
    if (path === 'chat.activeTurnForConversation') {
      return await browserShell.chatTurnActiveForConversation(
        scopedArgs[0] as Parameters<typeof browserShell.chatTurnActiveForConversation>[0],
      )
    }
    if (path === 'chat.hydrateConversation') {
      return await browserShell.chatTurnHydrate(
        scopedArgs[0] as Parameters<typeof browserShell.chatTurnHydrate>[0],
      )
    }
    if (path === 'chat.resumeAdvice') {
      return await browserShell.chatTurnResumeAdvice(
        scopedArgs[0] as Parameters<typeof browserShell.chatTurnResumeAdvice>[0],
      )
    }
    if (path === 'chat.dismissResumeWarning') {
      return await browserShell.chatResumeWarningDismiss(
        scopedArgs[0] as Parameters<typeof browserShell.chatResumeWarningDismiss>[0],
      )
    }
    if (path === 'chat.stopBackgroundTask') {
      return await browserShell.chatBackgroundTaskStop(
        scopedArgs[0] as Parameters<typeof browserShell.chatBackgroundTaskStop>[0],
      )
    }
  }
  throw new Error(`Corona API path is not allowed: ${path}`)
}

export function subscribeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
  emit: (payload: unknown) => void,
  scope?: SolCoreSurfaceScope,
): (() => void) | null {
  if (runtimeSubscriptionPaths.has(path)) {
    emit(getRuntimeSurfaceState(scope))
    return () => {}
  }
  if (permissionSubscriptionPaths.has(path)) {
    emit({ permissions: getCoronaSurfaceCapabilitySnapshot(scope?.surfaceName ?? null).actions })
    return () => {}
  }
  if (tabsSubscriptionPaths.has(path)) {
    return window.browserShell.nativeBrowser.onTabsChanged((payload) => emit(payload))
  }
  if (windowsSubscriptionPaths.has(path)) {
    return window.browserShell.nativeBrowser.onTabsChanged(async () => {
      emit(await window.browserShell.nativeBrowser.getSessionWindows())
    })
  }
  if (profilesSubscriptionPaths.has(path)) {
    return window.browserShell.profiles.onProfilesUpdated(() => {
      void window.browserShell.profiles.listProfiles().then((profiles) => emit(profiles))
    })
  }
  if (commandsSubscriptionPaths.has(path)) {
    return window.browserShell.extensions.onCommandUpdated((payload) => emit(payload))
  }
  if (workspaceSubscriptionPaths.has(path)) {
    return window.browserShell.recentWorkspaces.onChanged((payload) => emit(payload))
  }
  if (agentSubscriptionPaths.has(path) || chatSubscriptionPaths.has(path)) {
    if (path === 'agent.onChanged') return () => {}
    // Conversation-scoped (no turn id): fires when main starts a turn the
    // renderer didn't request, e.g. a background-task follow-up.
    if (path === 'agent.turnStarted' || path === 'chat.turnStarted') {
      const conversationId = requireChatConversationId(path, scope)
      return window.browserShell.onChatConversationTurnStarted(conversationId, (payload) => emit(payload))
    }
    const turnId = toStringValue(args[0])
    if (!turnId) throw new Error(`${path} requires a turn id`)
    const conversationId = requireChatConversationId(path, scope)
    if (path === 'agent.turnEvents' || path === 'chat.turnEvents') {
      return subscribeChatTurnStream('events', turnId, conversationId, emit)
    }
    if (path === 'agent.turnEnd' || path === 'chat.turnEnd') {
      return subscribeChatTurnStream('end', turnId, conversationId, emit)
    }
  }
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
  throw new Error(`Corona API subscription is not allowed: ${path}`)
}
