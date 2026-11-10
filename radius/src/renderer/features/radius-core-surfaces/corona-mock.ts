import {
  CORONA_API_VERSION,
  CORONA_DOMAIN_REGISTRY,
  CoronaApiError,
  allCoronaRegistryPaths,
  createCoronaLiveState,
  getCoronaActionPath,
  type CoronaCapabilitySnapshot,
  type CoronaRuntimeContext,
  type CoronaSurfaceState,
} from '@shared/radius-core-surfaces/corona-api'

type MockCoronaHandler = (...args: unknown[]) => unknown

type MockCoronaOptions = {
  context?: Partial<CoronaRuntimeContext>
  capabilities?: Partial<CoronaCapabilitySnapshot>
  handlers?: Record<string, MockCoronaHandler>
  strictHandlers?: boolean
  state?: Record<string, unknown>
}

type MockCoronaRequest = {
  path: string
  args: unknown[]
}

type MockCoronaState<T> = ReturnType<typeof makeState<T>>

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort()
}

function domainForPath(path: string): string {
  const index = path.indexOf('.')
  return index === -1 ? path : path.slice(0, index)
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function capabilityFromRequest(value: unknown): string {
  if (typeof value === 'string') return value
  const record = toRecord(value)
  return typeof record.permission === 'string'
    ? record.permission
    : typeof record.capability === 'string'
      ? record.capability
      : ''
}

function makeDefaultCapabilitySnapshot(context: CoronaRuntimeContext): CoronaCapabilitySnapshot {
  const actions = allCoronaRegistryPaths('actions')
  const subscriptions = allCoronaRegistryPaths('subscriptions')
  return {
    surfaceName: context.surfaceName,
    domains: uniqueSorted([...actions, ...subscriptions].map(domainForPath)),
    actions,
    subscriptions,
    requestPaths: actions,
    subscriptionPaths: subscriptions,
  }
}

function hasGrant(snapshot: CoronaCapabilitySnapshot, capability: string): boolean {
  return snapshot.actions.includes(capability) ||
    snapshot.subscriptions.includes(capability) ||
    snapshot.requestPaths.includes(capability) ||
    snapshot.subscriptionPaths.includes(capability)
}

function makeState<T>(initialSnapshot: T) {
  let snapshot = initialSnapshot
  const listeners = new Set<(nextSnapshot: T) => void>()
  const emit = (nextSnapshot: T) => {
    snapshot = nextSnapshot
    for (const listener of [...listeners]) listener(snapshot)
  }
  return {
    getSnapshot: async () => snapshot,
    subscribe: (callback: (nextSnapshot: T) => void) => {
      callback(snapshot)
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    watch: createCoronaLiveState(
      async () => snapshot,
      (callback) => {
        listeners.add(callback)
        return () => listeners.delete(callback)
      },
    ).watch,
    setSnapshot: emit,
    emit,
  }
}

function createActionDomain(
  domain: keyof typeof CORONA_DOMAIN_REGISTRY,
  handlers: Record<string, MockCoronaHandler>,
  requests: MockCoronaRequest[],
  strictHandlers: boolean,
) {
  const actions = CORONA_DOMAIN_REGISTRY[domain].actions ?? {}
  return Object.fromEntries(Object.keys(actions).map((action) => [
    action,
    async (...args: unknown[]) => {
      const path = getCoronaActionPath(domain, action)
      requests.push({ path, args })
      const handler = handlers[path]
      if (!handler) {
        if (strictHandlers) throw new CoronaApiError('REQUEST_FAILED', `Mock Corona handler missing: ${path}`, { path })
        return undefined
      }
      return await handler(...args)
    },
  ]))
}

export function createMockCorona(options: MockCoronaOptions = {}) {
  const context: CoronaRuntimeContext = {
    apiVersion: CORONA_API_VERSION,
    surfaceName: 'mock',
    href: 'chrome-extension://mock/pages/mock.html',
    hostReady: true,
    ...options.context,
  }
  let capabilitySnapshot: CoronaCapabilitySnapshot = {
    ...makeDefaultCapabilitySnapshot(context),
    ...options.capabilities,
  }
  const handlers = { ...(options.handlers ?? {}) }
  const requests: MockCoronaRequest[] = []
  const strictHandlers = options.strictHandlers ?? false

  const states = new Map<string, MockCoronaState<unknown>>()
  const stateFor = <T>(domain: string, fallback: T): MockCoronaState<T> => {
    const existing = states.get(domain)
    if (existing) return existing as MockCoronaState<T>
    const state = makeState((domain in (options.state ?? {}) ? options.state?.[domain] : fallback) as T)
    states.set(domain, state as MockCoronaState<unknown>)
    return state
  }

  const runtimeState = stateFor<CoronaSurfaceState>('runtime', {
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
  })
  const tabsState = stateFor('tabs', { tabs: [], groups: [], surfaceTabs: [], windowId: 1 })
  const windowsState = stateFor('windows', [])
  const profilesState = stateFor('profiles', [])
  const commandsState = stateFor('commands', [])
  const workspaceState = stateFor('workspace', { recentWorkspaces: [] })
  const projectGitState = stateFor('projectGit', {})
  const terminalState = stateFor('terminal', [])
  const settingsState = stateFor('settings', {})
  const skillsState = stateFor('skills', { skills: [] })

  const grant = (capability: string) => {
    capabilitySnapshot = {
      ...capabilitySnapshot,
      actions: uniqueSorted([...capabilitySnapshot.actions, capability]),
      requestPaths: uniqueSorted([...capabilitySnapshot.requestPaths, capability]),
      domains: uniqueSorted([...capabilitySnapshot.domains, domainForPath(capability)]),
    }
  }
  const revoke = (capability: string) => {
    const without = (values: readonly string[]) => values.filter((value) => value !== capability)
    capabilitySnapshot = {
      ...capabilitySnapshot,
      actions: without(capabilitySnapshot.actions),
      subscriptions: without(capabilitySnapshot.subscriptions),
      requestPaths: without(capabilitySnapshot.requestPaths),
      subscriptionPaths: without(capabilitySnapshot.subscriptionPaths),
    }
  }

  const mock = {
    requests,
    setHandler(path: string, handler: MockCoronaHandler) {
      handlers[path] = handler
    },
    setCapabilities(nextSnapshot: Partial<CoronaCapabilitySnapshot>) {
      capabilitySnapshot = { ...capabilitySnapshot, ...nextSnapshot }
    },
    grant,
    revoke,
    setState(domain: string, snapshot: unknown) {
      stateFor(domain, snapshot).setSnapshot(snapshot)
    },
    emitState(domain: string, snapshot: unknown) {
      stateFor(domain, snapshot).emit(snapshot)
    },
    getState(domain: string) {
      return stateFor(domain, null).getSnapshot()
    },
  }

  return {
    ready: Promise.resolve(context),
    runtime: {
      ...runtimeState,
      context,
      whenReady: async () => context,
      getContext: async () => context,
      getSurfaceState: runtimeState.getSnapshot,
      onSurfaceStateChanged: runtimeState.subscribe,
      explain: async () => ({
        context,
        surfaceState: await runtimeState.getSnapshot(),
        capabilities: capabilitySnapshot,
        transport: { kind: 'mock' },
        client: {
          transport: { kind: 'mock', available: true },
          hostReady: true,
          pendingRequests: [],
          activeSubscriptions: [],
          lastError: null,
        },
      }),
    },
    capabilities: {
      get: async () => capabilitySnapshot,
      list: async () => capabilitySnapshot.actions,
      has: async (capability: string) => hasGrant(capabilitySnapshot, capability),
      require: async (capability: string) => {
        if (!hasGrant(capabilitySnapshot, capability)) {
          throw new CoronaApiError('MISSING_CAPABILITY', `Missing mock Corona capability: ${capability}`, {
            capability,
          })
        }
      },
    },
    permissions: {
      query: async (request: unknown) => {
        const permission = capabilityFromRequest(request)
        return {
          permission,
          state: hasGrant(capabilitySnapshot, permission) ? 'granted' : 'denied',
        }
      },
      request: async (request: unknown) => {
        const permission = capabilityFromRequest(request)
        return {
          permission,
          state: hasGrant(capabilitySnapshot, permission) ? 'granted' : 'denied',
        }
      },
      revoke: async (request: unknown) => {
        const permission = capabilityFromRequest(request)
        revoke(permission)
        return {
          permission,
          state: 'denied',
        }
      },
      subscribe: () => () => {},
    },
    state: { create: createCoronaLiveState },
    tabs: {
      ...tabsState,
      ...createActionDomain('tabs', handlers, requests, strictHandlers),
      list: async () => tabsState.getSnapshot().then((snapshot) => (snapshot as { tabs?: unknown[] }).tabs ?? []),
    },
    credentials: createActionDomain('credentials', handlers, requests, strictHandlers),
    windows: {
      ...windowsState,
      ...createActionDomain('windows', handlers, requests, strictHandlers),
    },
    profiles: {
      ...profilesState,
      ...createActionDomain('profiles', handlers, requests, strictHandlers),
      list: profilesState.getSnapshot,
    },
    commands: {
      ...commandsState,
      ...createActionDomain('commands', handlers, requests, strictHandlers),
      list: commandsState.getSnapshot,
    },
    workspace: {
      ...workspaceState,
      ...createActionDomain('workspace', handlers, requests, strictHandlers),
      listRecent: workspaceState.getSnapshot,
    },
    worktrees: createActionDomain('worktrees', handlers, requests, strictHandlers),
    views: createActionDomain('views', handlers, requests, strictHandlers),
    fs: createActionDomain('fs', handlers, requests, strictHandlers),
    agent: {
      ...createActionDomain('agent', handlers, requests, strictHandlers),
      sendCommand: async (command: unknown) => handlers['agent.sendCommand']?.(command),
      onSnapshot: () => () => {},
    },
    projectGit: {
      ...projectGitState,
      ...createActionDomain('projectGit', handlers, requests, strictHandlers),
    },
    terminal: {
      ...terminalState,
      ...createActionDomain('terminal', handlers, requests, strictHandlers),
    },
    settings: {
      ...settingsState,
      ...createActionDomain('settings', handlers, requests, strictHandlers),
      getPreferences: settingsState.getSnapshot,
      onPreferencesUpdated: settingsState.subscribe,
    },
    skills: {
      ...skillsState,
      ...createActionDomain('skills', handlers, requests, strictHandlers),
    },
    debugLog: async (payload: unknown) => {
      requests.push({ path: 'debugLog.record', args: [payload] })
      return await handlers['debugLog.record']?.(payload)
    },
    __mock: mock,
  }
}
