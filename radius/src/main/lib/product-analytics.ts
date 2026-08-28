import { ipcMain, net } from 'electron'

import { getInstallId } from '@main/lib/install-id'
import { getWorkOSAuthAccessToken } from '@main/lib/workos-auth'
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
): Promise<void> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) return

  const isNuxEvent = isProductAnalyticsNuxEvent(event)
  const accessToken = shouldLoadProductAnalyticsAuthentication(event, options.includeAuthentication)
    ? await getWorkOSAuthAccessToken().catch(() => null)
    : null
  if (!accessToken && !isNuxEvent) return
  const properties = normalizeProductAnalyticsProperties(event, rawProperties)
  if (isNuxEvent && !properties) return

  await net.fetch(new URL(ANALYTICS_ENDPOINT_PATH, `${backendBaseUrl}/`).toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Install-Id': getInstallId(),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ event, ...(properties ? { properties } : {}) }),
  }).catch(() => undefined)
}

export function captureNuxProductAnalyticsEvent(
  event: ProductAnalyticsNuxEvent,
  properties: ProductAnalyticsNuxProperties,
  options?: { includeAuthentication?: boolean },
): void {
  nuxDeliveryQueue = nuxDeliveryQueue
    .then(() => sendProductAnalyticsEvent(event, properties, options))
    .catch(() => undefined)
}

export function registerProductAnalyticsHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.on(PRODUCT_ANALYTICS_CAPTURE_CHANNEL, (_ipcEvent, event: unknown, properties: unknown) => {
    if (isProductAnalyticsEvent(event)) void sendProductAnalyticsEvent(event, properties)
  })
}
