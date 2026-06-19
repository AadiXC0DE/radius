import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_READY_CHANNEL,
  SOL_CORE_API_READY_REQUEST_CHANNEL,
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
  path: string
  timeoutId: number
  retryTimeoutIds: number[]
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type BrowserShellDebugLogPayload = {
  runId: string
  hypothesisId: string
  location: string
  message: string
  data: Record<string, unknown>
}

type SolCoreExtensionWindow = Window & {
  browserShell?: Record<string, unknown> & {
    debugLog?: (payload: BrowserShellDebugLogPayload) => Promise<boolean>
  }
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

function unwrapBridgePayload(value: unknown): unknown {
  return Array.isArray(value) && value.length === 1 ? value[0] : value
}

function logChatSendDebug(stage: string, detail: Record<string, unknown> = {}): void {
  console.info('[browser-shell:chat-send-debug]', stage, detail)
}

function isProjectGitPath(path: string): boolean {
  return path.startsWith('projectGit.')
}

function summarizeSolCoreApiValue(value: unknown): Record<string, unknown> {
  const record = toRecord(value)
  if (typeof record.projectPath === 'string') {
    return {
      projectPath: record.projectPath,
      mode: typeof record.mode === 'string' ? record.mode : null,
      baseBranch: typeof record.baseBranch === 'string' ? record.baseBranch : null,
      turnId: typeof record.turnId === 'string' ? record.turnId : null,
      path: typeof record.path === 'string' ? record.path : null,
      success: typeof record.success === 'boolean' ? record.success : null,
      isGitRepository: typeof record.isGitRepository === 'boolean' ? record.isGitRepository : null,
      currentBranch: typeof record.currentBranch === 'string' ? record.currentBranch : null,
      fileCount: Array.isArray(record.files) ? record.files.length : null,
      error: typeof record.error === 'string' ? record.error : null,
    }
  }
  return {
    kind: value === null ? 'null' : typeof value,
    keys: Object.keys(record).slice(0, 12),
  }
}

function logSolCoreDiffDebug(event: string, detail: Record<string, unknown> = {}): void {
  const data = {
    href: window.location.href,
    hasContentViewPage: Boolean(window.contentViewPage),
    ...detail,
  }
  console.info('[project-git:diff-debug]', event, data)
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
    logSolCoreDiffDebug('shim:no-content-view-bridge')
    return {
      request: async () => {
        throw new Error('Sol Core bridge is unavailable')
      },
      subscribe: () => () => {},
    }
  }

  const pendingRequests = new Map<string, PendingRequest>()
  const subscriptions = new Map<string, (payload: unknown) => void>()
  let hostReady = false
  let readyIntervalId: number | null = null
  let readyTimeoutId: number | null = null

  const clearReadyTimers = () => {
    if (readyIntervalId !== null) {
      window.clearInterval(readyIntervalId)
      readyIntervalId = null
    }
    if (readyTimeoutId !== null) {
      window.clearTimeout(readyTimeoutId)
      readyTimeoutId = null
    }
  }

  const markHostReady = () => {
    if (hostReady) return
    hostReady = true
    clearReadyTimers()
    logSolCoreDiffDebug('shim:host-ready', { pendingRequestCount: pendingRequests.size })
  }

  const clearPendingRequestTimers = (pending: PendingRequest) => {
    window.clearTimeout(pending.timeoutId)
    for (const retryTimeoutId of pending.retryTimeoutIds) {
      window.clearTimeout(retryTimeoutId)
    }
  }

  const requestHostReady = () => {
    bridge.postMessage(SOL_CORE_API_READY_REQUEST_CHANNEL, { href: window.location.href })
  }

  bridge.onMessage(SOL_CORE_API_READY_CHANNEL, markHostReady)
  readyIntervalId = window.setInterval(requestHostReady, 50)
  readyTimeoutId = window.setTimeout(() => {
    if (hostReady) return
    clearReadyTimers()
    logSolCoreDiffDebug('shim:host-ready-timeout', { pendingRequestCount: pendingRequests.size })
  }, 10000)
  requestHostReady()

  bridge.onMessage(SOL_CORE_API_RESPONSE_CHANNEL, (payload: unknown) => {
    const response = toRecord(unwrapBridgePayload(payload)) as Partial<SolCoreApiResponse>
    const requestId = typeof response.requestId === 'string' ? response.requestId : ''
    const pending = requestId ? pendingRequests.get(requestId) : null
    if (!pending) return
    pendingRequests.delete(requestId)
    clearPendingRequestTimers(pending)
    if (response.success === true && isProjectGitPath(pending.path)) {
      logSolCoreDiffDebug('shim:response:success', {
        requestId,
        path: pending.path,
        result: summarizeSolCoreApiValue(response.result),
      })
    }
    if (response.success === true) {
      pending.resolve(response.result)
      return
    }
    const error = typeof response.error === 'string' ? response.error : 'Sol Core API request failed'
    if (isProjectGitPath(pending.path)) {
      logSolCoreDiffDebug('shim:response:error', { requestId, path: pending.path, error })
    }
    pending.reject(new Error(error))
  })

  bridge.onMessage(SOL_CORE_API_EVENT_CHANNEL, (payload: unknown) => {
    const event = toRecord(unwrapBridgePayload(payload)) as Partial<SolCoreApiEvent>
    const subscriptionId = typeof event.subscriptionId === 'string' ? event.subscriptionId : ''
    const callback = subscriptionId ? subscriptions.get(subscriptionId) : null
    callback?.(event.payload)
  })

  const request = (path: string, ...args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    const requestId = createId('sol-api')
    const timeoutId = window.setTimeout(() => {
      const pending = pendingRequests.get(requestId)
      if (pending) clearPendingRequestTimers(pending)
      pendingRequests.delete(requestId)
      reject(new Error(`Sol Core API request timed out: ${path}`))
    }, 15000)
    const retryTimeoutIds: number[] = []
    pendingRequests.set(requestId, { path, timeoutId, retryTimeoutIds, resolve, reject })
    const payload: SolCoreApiRequest = { requestId, path, args }
    const postPayload = () => bridge.postMessage(SOL_CORE_API_REQUEST_CHANNEL, payload)
    if (isProjectGitPath(path)) {
      logSolCoreDiffDebug('shim:request', {
        requestId,
        path,
        arg: summarizeSolCoreApiValue(args[0]),
        hostReady,
      })
    }
    postPayload()
    for (const retryDelayMs of [50, 150, 500, 1000, 2500, 5000, 10000]) {
      const retryTimeoutId = window.setTimeout(() => {
        if (!pendingRequests.has(requestId)) return
        postPayload()
      }, retryDelayMs)
      retryTimeoutIds.push(retryTimeoutId)
    }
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
  const debugLog = (payload: BrowserShellDebugLogPayload) =>
    client.request('debugLog.record', payload) as Promise<boolean>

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
    debugLog,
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
    debugLog: existingBrowserShell.debugLog ?? debugLog,
    skills: existingBrowserShell.skills ?? skills,
    projectGit: existingBrowserShell.projectGit ?? solApi.diffs,
    terminal: existingBrowserShell.terminal ?? solApi.terminal,
  }
}
