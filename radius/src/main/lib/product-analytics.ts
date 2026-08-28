import { app, BrowserWindow, ipcMain, net, powerMonitor } from 'electron'

import { getInstallId } from '@main/lib/install-id'
import { getWorkOSAuthAccessToken } from '@main/lib/workos-auth'
import {
  createProductAnalyticsActivityTracker,
  PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS,
} from '@main/lib/product-analytics-activity'
import {
  isProductAnalyticsNuxEvent,
  normalizeProductAnalyticsProperties,
  PRODUCT_ANALYTICS_CAPTURE_CHANNEL,
  PRODUCT_ANALYTICS_NUX_EVENTS,
  shouldLoadProductAnalyticsAuthentication,
  type ProductAnalyticsEvent,
  type ProductAnalyticsNuxEvent,
  type ProductAnalyticsNuxProperties,
} from '@shared/product-analytics/contracts'

const ANALYTICS_ENDPOINT_PATH = '/api/analytics/events'
const PRODUCT_ANALYTICS_EVENTS = new Set<ProductAnalyticsEvent>([
  'radius_active_interval',
  'radius_message_sent',
  'radius_omnibox_search',
  ...PRODUCT_ANALYTICS_NUX_EVENTS,
])

let registered = false
let nuxDeliveryQueue = Promise.resolve()

function getBackendBaseUrl(): string | null {
  const value = import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim()
  return value ? value.replace(/\/$/, '') : null
}

function isProductAnalyticsEvent(value: unknown): value is ProductAnalyticsEvent {
  return typeof value === 'string' && PRODUCT_ANALYTICS_EVENTS.has(value as ProductAnalyticsEvent)
}

async function sendProductAnalyticsEvent(
  event: ProductAnalyticsEvent,
  rawProperties?: unknown,
  options: { includeAuthentication?: boolean } = {},
): Promise<boolean> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) return false

  const isNuxEvent = isProductAnalyticsNuxEvent(event)
  const accessToken = shouldLoadProductAnalyticsAuthentication(event, options.includeAuthentication)
    ? await getWorkOSAuthAccessToken().catch(() => null)
    : null
  if (!accessToken && !isNuxEvent) return false
  const properties = normalizeProductAnalyticsProperties(event, rawProperties)
  if (isNuxEvent && !properties) return false

  try {
    const response = await net.fetch(new URL(ANALYTICS_ENDPOINT_PATH, `${backendBaseUrl}/`).toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Install-Id': getInstallId(),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ event, ...(properties ? { properties } : {}) }),
    })
    return response.ok
  } catch {
    return false
  }
}

export function captureNuxProductAnalyticsEvent(
  event: ProductAnalyticsNuxEvent,
  properties: ProductAnalyticsNuxProperties,
  options?: { includeAuthentication?: boolean },
): void {
  nuxDeliveryQueue = nuxDeliveryQueue
    .then(async () => { await sendProductAnalyticsEvent(event, properties, options) })
    .catch(() => undefined)
}

// Requiring both focus and recent system input keeps background update checks and
// hidden/prewarmed surfaces out of the active-user signal.
const captureActiveInterval = createProductAnalyticsActivityTracker({
  capture: () => sendProductAnalyticsEvent('radius_active_interval'),
  getSystemIdleTimeSeconds: () => powerMonitor.getSystemIdleTime(),
  hasFocusedWindow: () => Boolean(BrowserWindow.getFocusedWindow()),
  now: Date.now,
})

export function registerProductAnalyticsHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.on(PRODUCT_ANALYTICS_CAPTURE_CHANNEL, (_ipcEvent, event: unknown, properties: unknown) => {
    if (isProductAnalyticsEvent(event)) void sendProductAnalyticsEvent(event, properties)
  })
  app.on('browser-window-focus', () => void captureActiveInterval())
  const activeIntervalTimer = setInterval(
    () => void captureActiveInterval(),
    PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS,
  )
  activeIntervalTimer.unref()
}
