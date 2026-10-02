import { BrowserWindow, ipcMain, session, type IpcMainInvokeEvent, type Session } from 'electron'

import {
  CONTENT_BLOCKING_GET_SITE_STATE_CHANNEL,
  CONTENT_BLOCKING_SET_SITE_ENABLED_CHANNEL,
  type BrowserShellContentBlockingSetSiteEnabledRequest,
  type BrowserShellContentBlockingSiteRequest,
  type BrowserShellContentBlockingSiteState,
} from '@shared/content-blocking/contracts'

// UI bridge only. Request matching/canceling lives in Electron's native
// content-blocking network path.
type ElectronContentBlockingSession = Session & {
  getContentBlockingStateForURL?: (url: string) => BrowserShellContentBlockingSiteState
  setContentBlockingPrefs?: (prefs: {
    enabled?: boolean
    blockAds?: boolean
    blockTrackers?: boolean
  }) => boolean
  setContentBlockingEnabledForURL?: (
    url: string,
    enabled: boolean,
  ) => BrowserShellContentBlockingSiteState
}

type RegisterContentBlockingHandlersOptions = {
  resolveSessionForWindow?: (window: BrowserWindow | null) => Session | null | undefined
  enableConfiguredBlockingForWindow?: (window: BrowserWindow | null) => void
}

let contentBlockingHandlersRegistered = false

function hostnameFromHttpUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return ''
  }
}

function fallbackStateForUrl(url: string): BrowserShellContentBlockingSiteState {
  const host = hostnameFromHttpUrl(url)
  return {
    url,
    host,
    enabled: false,
    globalEnabled: false,
    defaultEnabled: true,
    effectiveEnabled: false,
    categoryPreferences: {
      enabled: false,
      ads: true,
      trackers: true,
      cookieBanners: true,
    },
    source: host ? 'default' : 'unsupported-url',
  }
}

function normalizeSiteState(
  url: string,
  state: BrowserShellContentBlockingSiteState | undefined,
): BrowserShellContentBlockingSiteState {
  if (!state || typeof state !== 'object') return fallbackStateForUrl(url)
  const fallback = fallbackStateForUrl(url)
  const source = state.source === 'site-exception' || state.source === 'unsupported-url'
    ? state.source
    : 'default'
  return {
    url: typeof state.url === 'string' ? state.url : fallback.url,
    host: typeof state.host === 'string' ? state.host : fallback.host,
    enabled: typeof state.enabled === 'boolean' ? state.enabled : fallback.enabled,
    globalEnabled: typeof state.globalEnabled === 'boolean'
      ? state.globalEnabled
      : fallback.globalEnabled,
    defaultEnabled: typeof state.defaultEnabled === 'boolean'
      ? state.defaultEnabled
      : fallback.defaultEnabled,
    effectiveEnabled: typeof state.effectiveEnabled === 'boolean'
      ? state.effectiveEnabled
      : fallback.effectiveEnabled,
    categoryPreferences: {
      enabled: Boolean(state.categoryPreferences?.enabled),
      ads: Boolean(state.categoryPreferences?.ads),
      trackers: Boolean(state.categoryPreferences?.trackers),
      cookieBanners: Boolean(state.categoryPreferences?.cookieBanners),
    },
    source,
  }
}

function resolveSessionForEvent(
  event: IpcMainInvokeEvent,
  options: RegisterContentBlockingHandlersOptions,
): ElectronContentBlockingSession {
  const window = BrowserWindow.fromWebContents(event.sender)
  return (options.resolveSessionForWindow?.(window) ?? session.defaultSession) as ElectronContentBlockingSession
}

function getSiteState(
  browserSession: ElectronContentBlockingSession,
  request: BrowserShellContentBlockingSiteRequest,
): BrowserShellContentBlockingSiteState {
  const url = String(request?.url || '')
  return normalizeSiteState(url, browserSession.getContentBlockingStateForURL?.(url))
}

function setSiteEnabled(
  browserSession: ElectronContentBlockingSession,
  request: BrowserShellContentBlockingSetSiteEnabledRequest,
  enableConfiguredBlocking?: () => void,
): BrowserShellContentBlockingSiteState {
  const url = String(request?.url || '')
  if (request?.enabled === true) {
    if (enableConfiguredBlocking) enableConfiguredBlocking()
    else browserSession.setContentBlockingPrefs?.({
      enabled: true,
      blockAds: true,
      blockTrackers: true,
    })
  }
  return normalizeSiteState(
    url,
    browserSession.setContentBlockingEnabledForURL?.(url, request?.enabled === true),
  )
}

export function registerContentBlockingHandlers(
  options: RegisterContentBlockingHandlersOptions = {},
): void {
  if (contentBlockingHandlersRegistered) return
  contentBlockingHandlersRegistered = true

  ipcMain.handle(
    CONTENT_BLOCKING_GET_SITE_STATE_CHANNEL,
    (event, request: BrowserShellContentBlockingSiteRequest) => {
      return getSiteState(resolveSessionForEvent(event, options), request)
    },
  )
  ipcMain.handle(
    CONTENT_BLOCKING_SET_SITE_ENABLED_CHANNEL,
    (event, request: BrowserShellContentBlockingSetSiteEnabledRequest) => {
      return setSiteEnabled(resolveSessionForEvent(event, options), request,
        options.enableConfiguredBlockingForWindow
          ? () => options.enableConfiguredBlockingForWindow?.(BrowserWindow.fromWebContents(event.sender))
          : undefined)
    },
  )
}
