import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server, type Socket } from 'node:net'

import { app, BrowserWindow, ipcMain } from 'electron'

import {
  RADIUS_AUTOMATION_CAPABILITIES,
  RADIUS_AUTOMATION_PROTOCOL_MAX,
  RADIUS_AUTOMATION_PROTOCOL_MIN,
  RADIUS_AUTOMATION_RENDERER_EVENT_CHANNEL,
  RADIUS_AUTOMATION_RENDERER_REQUEST_CHANNEL,
  RADIUS_AUTOMATION_RENDERER_RESPONSE_CHANNEL,
  decodeWindowId,
  encodeWindowId,
  type RadiusAutomationCommand,
  type RadiusAutomationError,
  type RadiusAutomationEvent,
  type RadiusAutomationInstanceDescriptor,
  type RadiusAutomationRendererResponse,
  type RadiusAutomationRequest,
  type RadiusAutomationResponse,
} from '@sandbox-technologies/radius-cli/protocol'
import { findHostBrowserShellWindow, isBrowserShellWindow } from '@main/lib/browser-shell-windows'

import {
  AGENT_FOREGROUND_FOCUS_ERROR,
  automationCapabilitiesForAccess,
  isAgentForegroundCommand,
  type RadiusAutomationAccess,
} from './automation-access-policy'

type Subscriber = {
  filters: Record<string, unknown>
  socket: Socket
}

type PendingRendererRequest = {
  reject: (error: Error) => void
  resolve: (value: unknown) => void
  timer: ReturnType<typeof setTimeout>
  windowId: number
}

const subscribers = new Set<Subscriber>()
const pendingRendererRequests = new Map<string, PendingRendererRequest>()
let server: Server | null = null
let endpoint = ''
let token = ''
let agentToken = ''
let instanceId = ''
let registryFile = ''

function appChannel(): string {
  const version = app.getVersion()
  if (version.includes('nightly')) return 'nightly'
  if (version.includes('preview')) return 'preview'
  return app.isPackaged ? 'stable' : 'development'
}

function registryDirectory(): string {
  return process.env.RADIUS_AUTOMATION_REGISTRY_DIR?.trim() || join(homedir(), '.radius', 'instances')
}

function socketEndpoint(): string {
  if (process.platform === 'win32') return `\\\\.\\pipe\\radius-automation-${process.pid}-${instanceId}`
  const digest = createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 12)
  return join(tmpdir(), `radius-${process.getuid?.() ?? 'user'}-${digest}-${process.pid}.sock`)
}

function writeResponse(socket: Socket, response: RadiusAutomationResponse): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(response)}\n`)
}

function automationError(code: RadiusAutomationError['code'], message: string, details?: Record<string, unknown>): RadiusAutomationError {
  return { code, message, ...(details ? { details } : {}) }
}

function browserWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && isBrowserShellWindow(window.id))
}

function requestedWindow(command: RadiusAutomationCommand): BrowserWindow | null {
  const requested = command.options?.windowId
  if (typeof requested === 'string') {
    const windowId = decodeWindowId(requested)
    const window = windowId === null ? null : BrowserWindow.fromId(windowId)
    return window && !window.isDestroyed() && isBrowserShellWindow(window.id) ? window : null
  }
  return findHostBrowserShellWindow() ?? browserWindows()[0] ?? null
}

function serializeWindow(window: BrowserWindow): Record<string, unknown> {
  return {
    active: window.isFocused(),
    bounds: window.getBounds(),
    id: encodeWindowId(window.id),
    nativeId: window.id,
    visible: window.isVisible(),
  }
}

function routeToRenderer(window: BrowserWindow, command: RadiusAutomationCommand, timeoutMs = 15_000): Promise<unknown> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return Promise.reject(Object.assign(new Error('Target window is unavailable'), { code: 'WINDOW_NOT_READY' }))
  }
  const requestId = randomUUID()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRendererRequests.delete(requestId)
      reject(Object.assign(new Error('Renderer command timed out'), { code: 'COMMAND_TIMEOUT' }))
    }, timeoutMs)
    pendingRendererRequests.set(requestId, { reject, resolve, timer, windowId: window.id })
    window.webContents.send(RADIUS_AUTOMATION_RENDERER_REQUEST_CHANNEL, {
      command,
      requestId,
      windowId: window.id,
    })
  })
}

async function executeCommand(command: RadiusAutomationCommand, access: RadiusAutomationAccess): Promise<unknown> {
  if (command.resource === 'app') {
    if (command.verb === 'version' || command.verb === 'status' || command.verb === 'doctor') {
      return {
        appVersion: app.getVersion(),
        capabilities: automationCapabilitiesForAccess(RADIUS_AUTOMATION_CAPABILITIES, access),
        channel: appChannel(),
        instanceId,
        pid: process.pid,
        protocol: RADIUS_AUTOMATION_PROTOCOL_MAX,
        windows: browserWindows().map(serializeWindow),
      }
    }
    throw Object.assign(new Error(`Unsupported app command: ${command.verb}`), { code: 'CAPABILITY_UNAVAILABLE' })
  }

  if (command.resource === 'window') {
    const windows = browserWindows()
    if (command.verb === 'list') return windows.map(serializeWindow)
    const windowId = command.subject ? decodeWindowId(command.subject) : null
    const window = windowId === null ? requestedWindow(command) : BrowserWindow.fromId(windowId)
    if (!window || window.isDestroyed() || !isBrowserShellWindow(window.id)) {
      throw Object.assign(new Error('Window not found'), { code: 'WINDOW_NOT_FOUND' })
    }
    if (command.verb === 'get') return serializeWindow(window)
    if (command.verb === 'focus') {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      return serializeWindow(window)
    }
    throw Object.assign(new Error(`Unsupported window command: ${command.verb}`), { code: 'CAPABILITY_UNAVAILABLE' })
  }

  const window = requestedWindow(command)
  if (!window) throw Object.assign(new Error('No browser window is ready'), { code: 'WINDOW_NOT_READY' })
  return await routeToRenderer(window, command)
}

function matchesSubscriber(subscriber: Subscriber, event: RadiusAutomationEvent): boolean {
  const windowId = subscriber.filters.windowId
  if (typeof windowId === 'string' && event.windowId !== windowId) return false
  const groupId = subscriber.filters.groupId
  if (typeof groupId === 'string') {
    const payload = event.payload as { groupId?: unknown } | null
    if (!payload || payload.groupId !== groupId) return false
  }
  return true
}

export function publishRadiusAutomationEvent(event: RadiusAutomationEvent): void {
  for (const subscriber of subscribers) {
    if (subscriber.socket.destroyed || !matchesSubscriber(subscriber, event)) continue
    subscriber.socket.write(`${JSON.stringify(event)}\n`)
  }
}

async function handleRequest(socket: Socket, request: RadiusAutomationRequest): Promise<void> {
  const access: RadiusAutomationAccess | null = request.token === token
    ? 'user'
    : request.token === agentToken
      ? 'agent'
      : null
  if (!token || !agentToken || !access) {
    writeResponse(socket, { id: request.id, ok: false, error: automationError('AUTHENTICATION_FAILED', 'Invalid automation token') })
    return
  }
  if (request.method === 'handshake') {
    const requestedProtocol = request.params?.protocol as { min?: unknown; max?: unknown } | undefined
    const requestedMin = typeof requestedProtocol?.min === 'number' ? requestedProtocol.min : RADIUS_AUTOMATION_PROTOCOL_MIN
    const requestedMax = typeof requestedProtocol?.max === 'number' ? requestedProtocol.max : RADIUS_AUTOMATION_PROTOCOL_MAX
    const negotiatedProtocol = Math.min(RADIUS_AUTOMATION_PROTOCOL_MAX, requestedMax)
    if (negotiatedProtocol < RADIUS_AUTOMATION_PROTOCOL_MIN || negotiatedProtocol < requestedMin) {
      writeResponse(socket, {
        id: request.id,
        ok: false,
        error: automationError('PROTOCOL_INCOMPATIBLE', 'The CLI and Radius app have no compatible automation protocol', {
          appProtocol: { min: RADIUS_AUTOMATION_PROTOCOL_MIN, max: RADIUS_AUTOMATION_PROTOCOL_MAX },
          clientProtocol: { min: requestedMin, max: requestedMax },
        }),
      })
      return
    }
    writeResponse(socket, {
      id: request.id,
      ok: true,
      value: {
        appVersion: app.getVersion(),
        capabilities: automationCapabilitiesForAccess(RADIUS_AUTOMATION_CAPABILITIES, access),
        channel: appChannel(),
        instanceId,
        protocol: negotiatedProtocol,
      },
    })
    return
  }
  if (request.method === 'subscribe') {
    subscribers.add({ filters: request.params ?? {}, socket })
    writeResponse(socket, { id: request.id, ok: true, value: { subscribed: true } })
    return
  }
  const command = request.params?.command as RadiusAutomationCommand | undefined
  if (!command?.resource || !command.verb) {
    writeResponse(socket, { id: request.id, ok: false, error: automationError('INVALID_REQUEST', 'Missing automation command') })
    return
  }
  if (access === 'agent' && isAgentForegroundCommand(command)) {
    writeResponse(socket, {
      id: request.id,
      ok: false,
      error: automationError('FOREGROUND_FOCUS_NOT_ALLOWED', AGENT_FOREGROUND_FOCUS_ERROR),
    })
    return
  }
  const startedAt = new Date().toISOString()
  publishRadiusAutomationEvent({ event: 'command.started', payload: { command, requestId: request.id }, timestamp: startedAt })
  try {
    const value = await executeCommand(command, access)
    writeResponse(socket, { id: request.id, ok: true, value })
    publishRadiusAutomationEvent({ event: 'command.finished', payload: { command, requestId: request.id, value }, timestamp: new Date().toISOString() })
  } catch (error) {
    const candidate = error as { code?: RadiusAutomationError['code']; details?: Record<string, unknown>; message?: string }
    const normalized = automationError(candidate.code ?? 'COMMAND_CONFLICT', candidate.message ?? String(error), candidate.details)
    writeResponse(socket, { id: request.id, ok: false, error: normalized })
    publishRadiusAutomationEvent({ event: 'command.failed', payload: { command, error: normalized, requestId: request.id }, timestamp: new Date().toISOString() })
  }
}

function acceptConnection(socket: Socket): void {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('close', () => {
    for (const subscriber of subscribers) {
      if (subscriber.socket === socket) subscribers.delete(subscriber)
    }
  })
  socket.on('data', (chunk) => {
    buffer += chunk
    while (true) {
      const newline = buffer.indexOf('\n')
      if (newline < 0) break
      const raw = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (!raw) continue
      try {
        const request = JSON.parse(raw) as RadiusAutomationRequest
        void handleRequest(socket, request)
      } catch {
        writeResponse(socket, { id: 'unknown', ok: false, error: automationError('INVALID_REQUEST', 'Request must be valid JSON') })
      }
    }
  })
}

export async function startRadiusAutomationServer(): Promise<RadiusAutomationInstanceDescriptor> {
  if (server) throw new Error('Radius automation server is already running')
  token = randomBytes(32).toString('base64url')
  agentToken = randomBytes(32).toString('base64url')
  instanceId = randomUUID()
  endpoint = socketEndpoint()
  if (process.platform !== 'win32' && existsSync(endpoint)) rmSync(endpoint, { force: true })
  server = createServer(acceptConnection)

  ipcMain.on(RADIUS_AUTOMATION_RENDERER_RESPONSE_CHANNEL, (event, response: RadiusAutomationRendererResponse) => {
    const pending = pendingRendererRequests.get(response.requestId)
    if (!pending || event.sender.id !== BrowserWindow.fromId(pending.windowId)?.webContents.id) return
    clearTimeout(pending.timer)
    pendingRendererRequests.delete(response.requestId)
    if (response.error) pending.reject(Object.assign(new Error(response.error.message), response.error))
    else pending.resolve(response.value)
  })
  ipcMain.on(RADIUS_AUTOMATION_RENDERER_EVENT_CHANNEL, (event, automationEvent: RadiusAutomationEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || !isBrowserShellWindow(window.id)) return
    publishRadiusAutomationEvent({ ...automationEvent, windowId: encodeWindowId(window.id) })
  })

  await new Promise<void>((resolve, reject) => {
    server?.once('error', reject)
    server?.listen(endpoint, () => resolve())
  })
  if (process.platform !== 'win32') chmodSync(endpoint, 0o600)

  const descriptor: RadiusAutomationInstanceDescriptor = {
    appVersion: app.getVersion(),
    channel: appChannel(),
    endpoint,
    instanceId,
    pid: process.pid,
    protocol: { min: RADIUS_AUTOMATION_PROTOCOL_MIN, max: RADIUS_AUTOMATION_PROTOCOL_MAX },
    token,
    updatedAt: new Date().toISOString(),
  }
  const directory = registryDirectory()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  registryFile = join(directory, `${instanceId}.json`)
  writeFileSync(registryFile, `${JSON.stringify(descriptor, null, 2)}\n`, { mode: 0o600 })
  return descriptor
}

export function stopRadiusAutomationServer(): void {
  for (const pending of pendingRendererRequests.values()) {
    clearTimeout(pending.timer)
    pending.reject(new Error('Radius automation server stopped'))
  }
  pendingRendererRequests.clear()
  subscribers.clear()
  server?.close()
  server = null
  if (registryFile) rmSync(registryFile, { force: true })
  if (endpoint && process.platform !== 'win32') rmSync(endpoint, { force: true })
  registryFile = ''
  endpoint = ''
  token = ''
  agentToken = ''
}

export function radiusAutomationEnvironment(context: {
  groupId?: string
  tabId?: string
  windowId?: string
} = {}, options: {
  access?: RadiusAutomationAccess
} = {}): Record<string, string> {
  const access = options.access ?? 'user'
  return {
    RADIUS_APP_PID: String(process.pid),
    RADIUS_APP_VERSION: app.getVersion(),
    RADIUS_AUTOMATION_ENDPOINT: endpoint,
    RADIUS_AUTOMATION_ACCESS: access,
    RADIUS_AUTOMATION_TOKEN: access === 'agent' ? agentToken : token,
    RADIUS_CHANNEL: appChannel(),
    RADIUS_INSTANCE_ID: instanceId,
    ...(context.groupId ? { RADIUS_GROUP_ID: context.groupId } : {}),
    ...(context.tabId ? { RADIUS_TAB_ID: context.tabId } : {}),
    ...(context.windowId ? { RADIUS_WINDOW_ID: context.windowId } : {}),
  }
}
