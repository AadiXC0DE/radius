import { ipcMain, net } from 'electron'

import { getWorkOSAuthAccessToken } from '@main/lib/workos-auth'
import {
  PRODUCT_ANALYTICS_CAPTURE_CHANNEL,
  type ProductAnalyticsEvent,
} from '@shared/product-analytics/contracts'

const ANALYTICS_ENDPOINT_PATH = '/api/analytics/events'
const PRODUCT_ANALYTICS_EVENTS = new Set<ProductAnalyticsEvent>([
  'sol_message_sent',
  'sol_omnibox_search',
])

let registered = false

function getBackendBaseUrl(): string | null {
  const value = import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim()
  return value ? value.replace(/\/$/, '') : null
}

function isProductAnalyticsEvent(value: unknown): value is ProductAnalyticsEvent {
  return typeof value === 'string' && PRODUCT_ANALYTICS_EVENTS.has(value as ProductAnalyticsEvent)
}

async function sendProductAnalyticsEvent(event: ProductAnalyticsEvent): Promise<void> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) return

  const accessToken = await getWorkOSAuthAccessToken().catch(() => null)
  if (!accessToken) return

  await net.fetch(new URL(ANALYTICS_ENDPOINT_PATH, `${backendBaseUrl}/`).toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event }),
  }).catch(() => undefined)
}

export function registerProductAnalyticsHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.on(PRODUCT_ANALYTICS_CAPTURE_CHANNEL, (_ipcEvent, event: unknown) => {
    if (isProductAnalyticsEvent(event)) void sendProductAnalyticsEvent(event)
  })
}
