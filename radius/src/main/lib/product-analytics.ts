import { app, BrowserWindow, ipcMain, net, powerMonitor } from 'electron'

import { getWorkOSAuthAccessToken } from '@main/lib/workos-auth'
import {
  createProductAnalyticsActivityTracker,
  PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS,
} from '@main/lib/product-analytics-activity'
import {
  normalizeProductAnalyticsProperties,
  PRODUCT_ANALYTICS_CAPTURE_CHANNEL,
  type ProductAnalyticsEvent,
  type ProductAnalyticsProperties,
} from '@shared/product-analytics/contracts'

const ANALYTICS_ENDPOINT_PATH = '/api/analytics/events'
const PRODUCT_ANALYTICS_EVENTS = new Set<ProductAnalyticsEvent>([
  'radius_active_interval',
  'radius_message_sent',
  'radius_omnibox_search',
])

let registered = false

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
): Promise<boolean> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) return false

  const accessToken = await getWorkOSAuthAccessToken().catch(() => null)
  if (!accessToken) return false
  const properties: ProductAnalyticsProperties | undefined =
    normalizeProductAnalyticsProperties(event, rawProperties)

  try {
    const response = await net.fetch(new URL(ANALYTICS_ENDPOINT_PATH, `${backendBaseUrl}/`).toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event, ...(properties ? { properties } : {}) }),
    })
    return response.ok
  } catch {
    return false
  }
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
