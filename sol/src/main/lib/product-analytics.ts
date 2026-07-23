import {
  app,
  BrowserWindow,
  ipcMain,
  net,
  powerMonitor,
} from 'electron'
import { randomUUID } from 'node:crypto'

import {
  normalizeSolProductAnalyticsCapture,
  type SolProductAnalyticsBatchEvent,
  type SolProductAnalyticsCapture,
} from '@inspector/contracts'
import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import { getSolBrowserBuildMetadata } from '@main/lib/build-metadata'
import { getWorkOSAuthAccessToken } from '@main/lib/workos-auth'
import { PRODUCT_ANALYTICS_CAPTURE_CHANNEL } from '@shared/product-analytics/contracts'

const ANALYTICS_ENDPOINT_PATH = '/api/analytics/events'
const FLUSH_DELAY_MS = 10_000
const RETRY_DELAY_MS = 60_000
const MAX_BATCH_SIZE = 50
const MAX_QUEUE_SIZE = 1_000
const ACTIVITY_SAMPLE_INTERVAL_MS = 60_000
const ACTIVITY_FLUSH_SECONDS = 300
const IDLE_THRESHOLD_SECONDS = 120

let registered = false
let started = false
let suspended = false
let queue: SolProductAnalyticsBatchEvent[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let activityTimer: ReturnType<typeof setInterval> | null = null
let flushInFlight: Promise<void> | null = null
let lastActivitySampleAt = Date.now()
let activeSecondsBuffer = 0

function isEnabled(): boolean {
  return getNativeSettingsPreferences().shareProductAnalytics
}

function getBackendBaseUrl(): string | null {
  const value = import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim()
  return value ? value.replace(/\/$/, '') : null
}

function platform(): SolProductAnalyticsBatchEvent['platform'] {
  return process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
    ? process.platform
    : 'other'
}

function arch(): SolProductAnalyticsBatchEvent['arch'] {
  return process.arch === 'arm64' || process.arch === 'x64' ? process.arch : 'other'
}

function scheduleFlush(delayMs = FLUSH_DELAY_MS): void {
  if (flushTimer || queue.length === 0) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushProductAnalytics()
  }, delayMs)
  flushTimer.unref?.()
}

export function clearQueuedProductAnalytics(): void {
  queue = []
  activeSecondsBuffer = 0
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
}

export function captureProductAnalytics(value: unknown): void {
  if (!isEnabled()) {
    clearQueuedProductAnalytics()
    return
  }
  const event = normalizeSolProductAnalyticsCapture(value)
  if (!event) return

  const buildMetadata = getSolBrowserBuildMetadata()
  queue.push({
    ...event,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    releaseChannel: buildMetadata.releaseChannel || 'stable',
    platform: platform(),
    arch: arch(),
  })
  if (queue.length > MAX_QUEUE_SIZE) {
    queue = queue.slice(-MAX_QUEUE_SIZE)
  }
  scheduleFlush(queue.length >= MAX_BATCH_SIZE ? 0 : FLUSH_DELAY_MS)
}

async function sendBatch(batch: SolProductAnalyticsBatchEvent[]): Promise<'sent' | 'drop' | 'retry'> {
  const backendBaseUrl = getBackendBaseUrl()
  if (!backendBaseUrl) return 'drop'

  const accessToken = await getWorkOSAuthAccessToken().catch(() => null)
  if (!accessToken) return 'drop'

  try {
    const response = await net.fetch(new URL(ANALYTICS_ENDPOINT_PATH, `${backendBaseUrl}/`).toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ events: batch }),
      signal: AbortSignal.timeout(5_000),
    })
    if (response.ok) return 'sent'
    if (response.status === 400 || response.status === 401 || response.status === 403) return 'drop'
    return 'retry'
  } catch {
    return 'retry'
  }
}

export async function flushProductAnalytics(): Promise<void> {
  if (flushInFlight) return flushInFlight
  if (!isEnabled()) {
    clearQueuedProductAnalytics()
    return
  }
  if (queue.length === 0) return

  const batch = queue.splice(0, MAX_BATCH_SIZE)
  flushInFlight = sendBatch(batch)
    .then((result) => {
      if (result === 'retry') {
        queue = [...batch, ...queue].slice(0, MAX_QUEUE_SIZE)
        scheduleFlush(RETRY_DELAY_MS)
      } else if (queue.length > 0) {
        scheduleFlush(0)
      }
    })
    .finally(() => {
      flushInFlight = null
    })
  return flushInFlight
}

function anySolWindowFocused(): boolean {
  return BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused())
}

function systemIsActive(): boolean {
  if (suspended) return false
  try {
    return powerMonitor.getSystemIdleState(IDLE_THRESHOLD_SECONDS) === 'active'
  } catch {
    return false
  }
}

function flushActivityBuffer(): void {
  while (activeSecondsBuffer > 0) {
    const activeSeconds = Math.min(ACTIVITY_FLUSH_SECONDS, activeSecondsBuffer)
    activeSecondsBuffer -= activeSeconds
    captureProductAnalytics({
      event: 'sol_active_interval',
      properties: { activeSeconds },
    })
  }
}

function sampleActivity(options: { assumeWindowWasFocused?: boolean; flush?: boolean } = {}): void {
  const now = Date.now()
  const elapsedSeconds = Math.min(
    60,
    Math.max(0, Math.floor((now - lastActivitySampleAt) / 1_000)),
  )
  lastActivitySampleAt = now

  if (!isEnabled()) {
    activeSecondsBuffer = 0
    return
  }
  const focused = options.assumeWindowWasFocused === true || anySolWindowFocused()
  if (focused && systemIsActive()) {
    activeSecondsBuffer += elapsedSeconds
  }
  if (
    activeSecondsBuffer >= ACTIVITY_FLUSH_SECONDS ||
    options.flush === true ||
    (!focused && activeSecondsBuffer > 0)
  ) {
    flushActivityBuffer()
  }
}

export function registerProductAnalyticsHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.on(PRODUCT_ANALYTICS_CAPTURE_CHANNEL, (_event, request: SolProductAnalyticsCapture) => {
    captureProductAnalytics(request)
  })
}

export function startProductAnalyticsActivityTracking(): void {
  if (started) return
  started = true
  lastActivitySampleAt = Date.now()

  activityTimer = setInterval(() => sampleActivity(), ACTIVITY_SAMPLE_INTERVAL_MS)
  activityTimer.unref?.()

  app.on('browser-window-focus', () => {
    lastActivitySampleAt = Date.now()
  })
  app.on('browser-window-blur', () => {
    sampleActivity({ assumeWindowWasFocused: true })
  })
  powerMonitor.on('suspend', () => {
    sampleActivity({ assumeWindowWasFocused: anySolWindowFocused(), flush: true })
    suspended = true
  })
  powerMonitor.on('lock-screen', () => {
    sampleActivity({ assumeWindowWasFocused: anySolWindowFocused(), flush: true })
    suspended = true
  })
  powerMonitor.on('resume', () => {
    suspended = false
    lastActivitySampleAt = Date.now()
  })
  powerMonitor.on('unlock-screen', () => {
    suspended = false
    lastActivitySampleAt = Date.now()
  })
}

export async function shutdownProductAnalytics(): Promise<void> {
  if (activityTimer) clearInterval(activityTimer)
  activityTimer = null
  if (flushInFlight) await flushInFlight
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  sampleActivity({ assumeWindowWasFocused: anySolWindowFocused(), flush: true })

  while (queue.length > 0) {
    const queuedBeforeFlush = queue.length
    await flushProductAnalytics()
    if (queue.length >= queuedBeforeFlush) break
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = null
  }
}
