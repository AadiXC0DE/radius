import {
  getSolCoreHostApiRequestGroupPaths,
  getSolCoreHostApiSubscriptionGroupPaths,
} from '@shared/sol-core-surfaces/capabilities'

const projectGitMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('projectGit'))
const debugLogMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('debugLog'))
const terminalMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('terminal'))
const skillsMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('skills'))
const chatMethodPaths = new Set(getSolCoreHostApiRequestGroupPaths('chat'))
const projectGitSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('projectGit'))
const terminalSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('terminal'))
const settingsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('settings'))
const skillsSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('skills'))
const chatSubscriptionPaths = new Set(getSolCoreHostApiSubscriptionGroupPaths('chat'))

/**
 * The identity the host binds to a surface, derived from the surface's own URL
 * (never trusted from the surface's request payload). For chat surfaces this is
 * the conversation the page is rendering; the host stamps it onto chat requests
 * so main can refuse cross-conversation reads.
 */
export interface SolCoreSurfaceScope {
  chatConversationId: string | null
}

/**
 * Chat request paths whose conversation must be the surface's own. The caller's
 * conversation id (if any) is overwritten with the host-derived one; resume
 * carries it so main can verify the turn's ownership.
 */
const chatConversationScopedPaths = new Set<string>([
  'chat.hydrateConversation',
  'chat.activeTurnForConversation',
  'chat.resumeTurn',
])

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function requireChatConversationId(path: string, scope: SolCoreSurfaceScope | undefined): string {
  const conversationId = scope?.chatConversationId
  if (!conversationId) {
    throw new Error(`Sol Core chat path requires a bound conversation surface: ${path}`)
  }
  return conversationId
}

/**
 * Stamp the surface's own conversation onto a conversation-scoped chat request,
 * overwriting any caller-supplied conversation id. Pure so the scoping rule can
 * be unit-tested without the IPC bridge. Non-chat paths pass through untouched.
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

/**
 * Subscribe a chat surface to a turn's raw stream.
 *
 * Both the events and end channels register the host webContents as a main-side
 * subscriber (ref-counted in main), so end fans out even if a caller only wants
 * completion, and end still arrives when the events subscription is torn down
 * first. The subscribe ack is awaited rather than fire-and-forgotten: a failed
 * or already-ended subscribe must not leave a silent listener — the surface
 * backfills from the journal via resume, and we never orphan the rejection.
 *
 * We release exactly the lease main granted. A denied/failed subscribe never
 * incremented main's per-webContents refcount, so unsubscribing anyway would
 * decrement a *different* legitimate subscription this host holds for the turn
 * (e.g. the originator's, which starts at refcount 1) and silently drop it from
 * the fan-out. So unsubscribe runs only after a successful subscribe, and the
 * unmount-before-ack race releases as soon as the lease lands.
 */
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
      // Subscribe established a lease. If we were already torn down while the
      // ack was in flight, release it now so the refcount stays balanced.
      if (disposed) shell.chatTurnUnsubscribe({ turnId, conversationId })
      else leased = true
    })
    .catch(() => {
      // No lease was established (IPC error). Nothing to release; the surface
      // still converges via its resume backfill.
    })
  return () => {
    disposed = true
    off()
    if (leased) {
      leased = false
      shell.chatTurnUnsubscribe({ turnId, conversationId })
    }
  }
}

export async function invokeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
  scope?: SolCoreSurfaceScope,
): Promise<unknown> {
  const browserShell = window.browserShell
  if (path === 'projectGit.reportHeightTrace') {
    browserShell.projectGit.reportHeightTrace?.(toRecord(args[0]))
    return null
  }
  if (debugLogMethodPaths.has(path)) {
    return await browserShell.debugLog(toRecord(args[0]))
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
    // Bind the request to the surface's own conversation before it reaches main.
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
  }
  throw new Error(`Sol Core API path is not allowed: ${path}`)
}

export function subscribeSolCoreBrowserShellPath(
  path: string,
  args: unknown[],
  emit: (payload: unknown) => void,
  scope?: SolCoreSurfaceScope,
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
    const conversationId = requireChatConversationId(path, scope)
    if (path === 'chat.turnEvents') {
      return subscribeChatTurnStream('events', turnId, conversationId, emit)
    }
    if (path === 'chat.turnEnd') {
      return subscribeChatTurnStream('end', turnId, conversationId, emit)
    }
  }
  throw new Error(`Sol Core API subscription is not allowed: ${path}`)
}
