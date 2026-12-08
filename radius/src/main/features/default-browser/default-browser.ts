import { createServer, type Server } from 'node:http'

import { app, ipcMain } from 'electron'

import {
  DEFAULT_BROWSER_GET_STATUS_CHANNEL,
  DEFAULT_BROWSER_SET_CHANNEL,
  type DefaultBrowserStatus,
  type SetDefaultBrowserResponse,
} from '@shared/default-browser/contracts'
import {
  DEFAULT_BROWSER_SCHEMES,
  createDefaultBrowserStatus,
  createSetDefaultBrowserResponse,
  selectDefaultBrowserRegistrationSchemes,
  type DefaultBrowserProtocolStatus,
  type DefaultBrowserScheme,
} from './default-browser-selection'

export {
  DEFAULT_BROWSER_SCHEMES,
  createDefaultBrowserStatus,
  createSetDefaultBrowserResponse,
  selectDefaultBrowserRegistrationSchemes,
  type DefaultBrowserProtocolStatus,
  type DefaultBrowserScheme,
}

type DefaultBrowserUrlHandlers = {
  openUrlInProfile: (profileId: string, url: string) => void
  resolveProfileId: () => string
}

const DEFAULT_BROWSER_DEBUG_PORT = Number(process.env.RADIUS_DEFAULT_BROWSER_DEBUG_PORT || 0)
const DEFAULT_BROWSER_DEBUG_LOGS = process.env.RADIUS_DEFAULT_BROWSER_DEBUG_LOGS === '1'
const MAX_PENDING_DEFAULT_BROWSER_URLS = 32

let defaultBrowserDebugServer: Server | null = null
let defaultBrowserSetRequestId = 0
let defaultBrowserUrlRoutingReady = false
const pendingDefaultBrowserUrls: string[] = []
const defaultBrowserDebugEvents: Array<{
  timestamp: string
  event: string
  detail: Record<string, unknown>
}> = []

function recordDefaultBrowserDebugEvent(event: string, detail: Record<string, unknown>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    event,
    detail,
  }
  defaultBrowserDebugEvents.push(entry)
  if (defaultBrowserDebugEvents.length > 80) defaultBrowserDebugEvents.shift()
  if (DEFAULT_BROWSER_DEBUG_LOGS || DEFAULT_BROWSER_DEBUG_PORT > 0) {
    console.info('[browser-shell:default-browser]', event, detail)
  }
}

function describeDefaultBrowserRuntime(): Record<string, unknown> {
  return {
    platform: process.platform,
    isPackaged: app.isPackaged,
    appName: app.getName(),
    appPath: app.getAppPath(),
    exePath: app.getPath('exe'),
    processExecPath: process.execPath,
  }
}

function readDefaultBrowserProtocolStatus(): DefaultBrowserProtocolStatus {
  return Object.fromEntries(
    DEFAULT_BROWSER_SCHEMES.map((scheme) => [scheme, app.isDefaultProtocolClient(scheme)]),
  ) as DefaultBrowserProtocolStatus
}

export function getDefaultBrowserStatus(): DefaultBrowserStatus {
  const protocols = readDefaultBrowserProtocolStatus()
  const status = createDefaultBrowserStatus(protocols)
  recordDefaultBrowserDebugEvent('status', {
    ...status,
    protocols,
    appName: app.getName(),
  })
  return status
}

function isDefaultBrowserNavigationUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return DEFAULT_BROWSER_SCHEMES.includes(url.protocol.replace(':', '') as DefaultBrowserScheme)
  } catch {
    return false
  }
}

function describeDefaultBrowserNavigationUrl(value: string): Record<string, unknown> {
  try {
    const url = new URL(value)
    return {
      origin: url.origin,
      pathname: url.pathname,
      queryKeys: Array.from(new Set(url.searchParams.keys())).sort(),
      urlLength: value.length,
    }
  } catch {
    return {
      invalidUrl: true,
      urlLength: value.length,
    }
  }
}

export function openDefaultBrowserUrl(
  url: string,
  handlers: DefaultBrowserUrlHandlers,
): void {
  if (!isDefaultBrowserNavigationUrl(url)) {
    recordDefaultBrowserDebugEvent('incoming-url-ignored', describeDefaultBrowserNavigationUrl(url))
    return
  }

  if (!app.isReady() || !defaultBrowserUrlRoutingReady) {
    // Bound the queue and drop duplicates so a slow or failed startup can't grow it
    // without limit; if the cap is exceeded, keep the most recent URLs.
    if (!pendingDefaultBrowserUrls.includes(url)) {
      pendingDefaultBrowserUrls.push(url)
      if (pendingDefaultBrowserUrls.length > MAX_PENDING_DEFAULT_BROWSER_URLS) {
        pendingDefaultBrowserUrls.shift()
      }
    }
    recordDefaultBrowserDebugEvent('incoming-url-queued', describeDefaultBrowserNavigationUrl(url))
    return
  }

  const profileId = handlers.resolveProfileId()
  recordDefaultBrowserDebugEvent('incoming-url-opened', {
    ...describeDefaultBrowserNavigationUrl(url),
    profileId,
  })
  handlers.openUrlInProfile(profileId, url)
}

export function handleDefaultBrowserOpenUrl(
  url: string,
  handlers: DefaultBrowserUrlHandlers,
): void {
  recordDefaultBrowserDebugEvent('open-url', describeDefaultBrowserNavigationUrl(url))
  openDefaultBrowserUrl(url, handlers)
}

function flushPendingDefaultBrowserUrls(handlers: DefaultBrowserUrlHandlers): void {
  if (pendingDefaultBrowserUrls.length === 0) return
  const urls = pendingDefaultBrowserUrls.splice(0)
  for (const url of urls) {
    openDefaultBrowserUrl(url, handlers)
  }
}

export function markDefaultBrowserUrlRoutingReady(
  handlers: DefaultBrowserUrlHandlers,
): void {
  defaultBrowserUrlRoutingReady = true
  flushPendingDefaultBrowserUrls(handlers)
}

export function extractDefaultBrowserUrlsFromArgv(argv: readonly string[]): string[] {
  return argv.filter(isDefaultBrowserNavigationUrl)
}

export function registerDefaultBrowserHandlers(): void {
  ipcMain.handle(DEFAULT_BROWSER_GET_STATUS_CHANNEL, () => getDefaultBrowserStatus())
  ipcMain.handle(DEFAULT_BROWSER_SET_CHANNEL, (): SetDefaultBrowserResponse => {
    recordDefaultBrowserDebugEvent('set-ipc-received', describeDefaultBrowserRuntime())
    return setDefaultBrowser()
  })
}

export function setDefaultBrowser(): SetDefaultBrowserResponse {
  const requestId = ++defaultBrowserSetRequestId
  const protocols = readDefaultBrowserProtocolStatus()
  const requestedSchemes = selectDefaultBrowserRegistrationSchemes(protocols)
  recordDefaultBrowserDebugEvent('set-request-start', {
    requestId,
    protocolsBefore: protocols,
    requestedSchemes,
    ...describeDefaultBrowserRuntime(),
  })

  const requested: Partial<Record<DefaultBrowserScheme, boolean>> = {}
  for (const scheme of requestedSchemes) {
    recordDefaultBrowserDebugEvent('set-protocol-attempt', {
      requestId,
      scheme,
      wasDefaultBefore: protocols[scheme],
    })
    try {
      const result = app.setAsDefaultProtocolClient(scheme)
      requested[scheme] = result
      recordDefaultBrowserDebugEvent('set-protocol-result', {
        requestId,
        scheme,
        result,
        isDefaultAfterCall: app.isDefaultProtocolClient(scheme),
      })
    } catch (error: unknown) {
      requested[scheme] = false
      recordDefaultBrowserDebugEvent('set-protocol-error', {
        requestId,
        scheme,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const status = getDefaultBrowserStatus()
  const response = createSetDefaultBrowserResponse(status)
  recordDefaultBrowserDebugEvent('set-request', {
    requestId,
    requested,
    requestedSchemes,
    protocolsBefore: protocols,
    protocolsAfter: readDefaultBrowserProtocolStatus(),
    ...response,
  })
  return response
}

export function startDefaultBrowserDebugServer(): void {
  if (app.isPackaged || !DEFAULT_BROWSER_DEBUG_PORT || defaultBrowserDebugServer) return
  defaultBrowserDebugServer = createServer((_request, response) => {
    const status = getDefaultBrowserStatus()
    const body = JSON.stringify({
      status,
      events: defaultBrowserDebugEvents,
    }, null, 2)
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    response.end(body)
  })
  defaultBrowserDebugServer.listen(DEFAULT_BROWSER_DEBUG_PORT, '127.0.0.1', () => {
    recordDefaultBrowserDebugEvent('debug-server-listening', {
      url: `http://127.0.0.1:${DEFAULT_BROWSER_DEBUG_PORT}`,
    })
  })
  defaultBrowserDebugServer.on('error', (error) => {
    console.warn('[browser-shell:default-browser] debug server failed', error)
  })
}
