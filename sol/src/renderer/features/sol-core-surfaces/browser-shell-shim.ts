import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
  type SolCoreApiEvent,
  type SolCoreApiRequest,
  type SolCoreApiResponse,
  type SolCoreApiSubscriptionRequest,
  type SolCoreApiUnsubscribeRequest,
} from '@shared/sol-core-surfaces/api-bridge'

type ContentViewPageLike = {
  postMessage(channel: string, payload?: unknown): void
  onMessage(channel: string, listener: (payload: unknown) => void): () => void
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type SolCoreExtensionWindow = Window & {
  browserShell?: Record<string, unknown>
  chrome?: Record<string, unknown>
}

function bridgeOrThrow(): ContentViewPageLike {
  const bridge = getBridge()
  if (!bridge) {
    throw new Error('Sol Core bridge is unavailable')
  }
  return bridge
}

function getBridge(): ContentViewPageLike | null {
  return window.contentViewPage ?? null
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}:${crypto.randomUUID()}`
  }
  return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2)}`
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function logChatSendDebug(stage: string, detail: Record<string, unknown> = {}): void {
  console.info('[browser-shell:chat-send-debug]', stage, detail)
}

function summarizeChatCommand(command: unknown): Record<string, unknown> {
  const record = toRecord(command)
  const type = typeof record.type === 'string' ? record.type : '(unknown)'
  if (type === 'send' || type === 'steer') {
    return {
      type,
      chatId: typeof record.chatId === 'string' ? record.chatId : null,
      clientMessageId: typeof record.clientMessageId === 'string' ? record.clientMessageId : null,
      textLength: typeof record.text === 'string' ? record.text.length : 0,
      hasHtmlContent: typeof record.htmlContent === 'string' && record.htmlContent.length > 0,
      mentionContextCount: Array.isArray(record.mentionContexts) ? record.mentionContexts.length : 0,
      imageAttachmentCount: Array.isArray(record.imageAttachments) ? record.imageAttachments.length : 0,
      tabAttachmentCount: Array.isArray(record.tabAttachments) ? record.tabAttachments.length : 0,
    }
  }
  return {
    type,
    chatId: typeof record.chatId === 'string' ? record.chatId : null,
  }
}

function installSolApiClient() {
  const bridge = getBridge()
  if (!bridge) {
    return {
      request: async () => {
        throw new Error('Sol Core bridge is unavailable')
      },
      subscribe: () => () => {},
    }
  }

  const pendingRequests = new Map<string, PendingRequest>()
  const subscriptions = new Map<string, (payload: unknown) => void>()

  bridge.onMessage(SOL_CORE_API_RESPONSE_CHANNEL, (payload: unknown) => {
    const response = toRecord(payload) as Partial<SolCoreApiResponse>
    const requestId = typeof response.requestId === 'string' ? response.requestId : ''
    const pending = requestId ? pendingRequests.get(requestId) : null
    if (!pending) return
    pendingRequests.delete(requestId)
    if (response.success === true) {
      pending.resolve(response.result)
      return
    }
    pending.reject(new Error(typeof response.error === 'string' ? response.error : 'Sol Core API request failed'))
  })

  bridge.onMessage(SOL_CORE_API_EVENT_CHANNEL, (payload: unknown) => {
    const event = toRecord(payload) as Partial<SolCoreApiEvent>
    const subscriptionId = typeof event.subscriptionId === 'string' ? event.subscriptionId : ''
    const callback = subscriptionId ? subscriptions.get(subscriptionId) : null
    callback?.(event.payload)
  })

  const request = (path: string, ...args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    const requestId = createId('sol-api')
    pendingRequests.set(requestId, { resolve, reject })
    const payload: SolCoreApiRequest = { requestId, path, args }
    bridge.postMessage(SOL_CORE_API_REQUEST_CHANNEL, payload)
  })

  const subscribe = (path: string, args: unknown[], callback: (payload: unknown) => void) => {
    const subscriptionId = createId('sol-subscription')
    subscriptions.set(subscriptionId, callback)
    const payload: SolCoreApiSubscriptionRequest = { subscriptionId, path, args }
    bridge.postMessage(SOL_CORE_API_SUBSCRIBE_CHANNEL, payload)
    return () => {
      subscriptions.delete(subscriptionId)
      const unsubscribePayload: SolCoreApiUnsubscribeRequest = { subscriptionId }
      bridge.postMessage(SOL_CORE_API_UNSUBSCRIBE_CHANNEL, unsubscribePayload)
    }
  }

  return { request, subscribe }
}

export function installSolCoreSurfaceBrowserShellShim(): void {
  const client = installSolApiClient()
  const requestOne = <T>(path: string, request?: unknown) =>
    client.request(path, request) as Promise<T>

  const chat = {
    sendCommand: (command: unknown) => {
      logChatSendDebug('sol-core-shim:send-command', summarizeChatCommand(command))
      bridgeOrThrow().postMessage('chat:command', command)
    },
    generateTitle: (request: unknown) => requestOne('chat.generateTitle', request),
    onSnapshot: (callback: (snapshot: unknown) => void) => {
      const bridge = getBridge()
      if (!bridge) return () => {}
      return bridge.onMessage('chat:snapshot', callback)
    },
    // Raw turn-event stream: the surface owns its own reducer and subscribes
    // directly (relayed synchronously by the host, fanned out by main). This is
    // what lets agent events render live without depending on a host snapshot.
    resumeTurn: (request: unknown) => requestOne('chat.resumeTurn', request),
    activeTurnForConversation: (request: unknown) =>
      requestOne('chat.activeTurnForConversation', request),
    hydrateConversation: (request: unknown) => requestOne('chat.hydrateConversation', request),
    onTurnEvents: (turnId: string, callback: (payload: unknown) => void) =>
      client.subscribe('chat.turnEvents', [turnId], callback),
    onTurnEnd: (turnId: string, callback: (payload: unknown) => void) =>
      client.subscribe('chat.turnEnd', [turnId], callback),
  }

  const diffs = {
    status: (request: unknown) => requestOne('projectGit.status', request),
    branchDiff: (request: unknown) => requestOne('projectGit.branchDiff', request),
    branchDiffEnumerate: (request: unknown) => requestOne('projectGit.branchDiffEnumerate', request),
    branchDiffPathSummary: (request: unknown) => requestOne('projectGit.branchDiffPathSummary', request),
    branchDiffFile: (request: unknown) => requestOne('projectGit.branchDiffFile', request),
    branchDiffFiles: (request: unknown) => requestOne('projectGit.branchDiffFiles', request),
    turnDiffEnumerate: (request: unknown) => requestOne('projectGit.turnDiffEnumerate', request),
    turnDiffFiles: (request: unknown) => requestOne('projectGit.turnDiffFiles', request),
    openFile: (request: unknown) => requestOne('projectGit.openFile', request),
    watchChanges: (request: unknown) => requestOne('projectGit.watchChanges', request),
    unwatchChanges: (request: unknown) => requestOne('projectGit.unwatchChanges', request),
    checkoutBranch: (request: unknown) => requestOne('projectGit.checkoutBranch', request),
    createAndCheckoutBranch: (request: unknown) => requestOne('projectGit.createAndCheckoutBranch', request),
    commitAndCheckoutBranch: (request: unknown) => requestOne('projectGit.commitAndCheckoutBranch', request),
    reportHeightTrace: (payload: Record<string, unknown>) => {
      void client.request('projectGit.reportHeightTrace', payload)
    },
    onChanged: (callback: (payload: unknown) => void) =>
      client.subscribe('projectGit.onChanged', [], callback),
  }
  const projectGit = diffs

  const terminal = {
    start: (request: unknown) => requestOne('terminal.start', request),
    write: (request: unknown) => requestOne('terminal.write', request),
    resize: (request: unknown) => requestOne('terminal.resize', request),
    stop: (request: unknown) => requestOne('terminal.stop', request),
    stopSession: (request: unknown) => requestOne('terminal.stopSession', request),
    list: (request?: unknown) => requestOne('terminal.list', request),
    onData: (terminalId: string, callback: (payload: unknown) => void) =>
      client.subscribe('terminal.onData', [terminalId], callback),
    onState: (terminalId: string, callback: (payload: unknown) => void) =>
      client.subscribe('terminal.onState', [terminalId], callback),
  }

  const skills = {
    load: () => client.request('skills.load'),
    get: (skillId: string) => client.request('skills.get', skillId),
    onChanged: (callback: () => void) =>
      client.subscribe('skills.onChanged', [], () => callback()),
  }

  const getSettingsPreferences = () =>
    client.request('settings.getPreferences') as Promise<Record<string, unknown>>

  const onSettingsPreferencesUpdated = (callback: (preferences: Record<string, unknown>) => void) =>
    client.subscribe('settings.onPreferencesUpdated', [], (payload) => {
      callback(toRecord(payload))
    })

  const root = window as SolCoreExtensionWindow
  root.chrome = root.chrome ?? {}
  const solApi = {
    ...(toRecord(root.chrome.sol)),
    chat,
    request: client.request,
    settings: {
      getPreferences: getSettingsPreferences,
      onPreferencesUpdated: onSettingsPreferencesUpdated,
    },
    diffs,
    projectGit,
    terminal,
  }
  root.chrome.sol = solApi

  const existingBrowserShell = root.browserShell ?? {}
  root.browserShell = {
    ...existingBrowserShell,
    getSettingsPreferences: existingBrowserShell.getSettingsPreferences ?? getSettingsPreferences,
    onSettingsPreferencesUpdated: existingBrowserShell.onSettingsPreferencesUpdated ?? onSettingsPreferencesUpdated,
    onBrowserShortcut: existingBrowserShell.onBrowserShortcut ?? (() => () => {}),
    setKeybindingConflictPolicy: existingBrowserShell.setKeybindingConflictPolicy ?? (() => Promise.resolve()),
    openSettings: existingBrowserShell.openSettings ?? ((options?: { section?: string }) => {
      bridgeOrThrow().postMessage('chat:command', {
        type: 'open-settings',
        ...(options?.section ? { section: options.section } : {}),
      })
      return Promise.resolve()
    }),
    chatPermissionReply: existingBrowserShell.chatPermissionReply ?? ((payload: unknown) => {
      bridgeOrThrow().postMessage('chat:command', { type: 'permission-reply', payload })
    }),
    skills: existingBrowserShell.skills ?? skills,
    projectGit: existingBrowserShell.projectGit ?? solApi.diffs,
    terminal: existingBrowserShell.terminal ?? solApi.terminal,
  }
}
