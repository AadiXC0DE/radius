import { canUseTabPreview, tabPreviewPolicy, subscribeTabPreviewPolicy } from './tab-preview-policy'
import { ensureFaviconDataUri, getCachedFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

export type PreviewCapableWebContents = WebContentsHandle & {
  getPreview?: (options?: {
    includeThumbnail?: boolean
    includePreview?: boolean
    preferLastFrame?: boolean
    previewSize?: { width: number; height: number }
  }) => Promise<{
    title: string
    url: string
    thumbnailPngData: Uint8Array | null
    previewPngData: Uint8Array | null
    thumbnailError: string
    previewError: string
    previewSource?: string
    previewCapturedAt?: number
    previewAgeMs?: number
    previewSequence?: number
    previewFromLastFrame?: boolean
    lastFramePreviewAvailable?: boolean
    previewWidth?: number
    previewHeight?: number
  } | null>
}

export interface TabPreviewSource {
  capturedAt: number
  identity: TabPreviewIdentity
  previewDataUri?: string
  previewSource?: 'last-frame' | 'live-capture' | 'native' | 'synthetic'
  thumbnailDataUri?: string
  thumbnailSource?: 'favicon' | 'native'
}

export interface TabPreviewIdentity {
  tabId: number
  webContentsId: number
  url: string
}

type TabPreviewTab = Pick<BrowserTab, 'favicons' | 'tabId' | 'title' | 'url'> &
  Partial<Pick<BrowserTab, 'displayTitle'>>

interface EnsureTabPreviewSourceOptions {
  isCurrentIdentity?: (identity: TabPreviewIdentity) => boolean
  /** Refresh undersized cached frames on hover, not during background warming. */
  upgradeCachedPreview?: boolean
  /** Logical pane size; captures use 2x pixels with the same aspect ratio. */
  previewSize?: { width: number; height: number }
}

export const TAB_PREVIEW_SIZE = { width: 264, height: 168 } as const
const TAB_PREVIEW_CAPTURE_SCALE = 2
const PREVIEW_WIDTH = TAB_PREVIEW_SIZE.width
const PREVIEW_HEIGHT = TAB_PREVIEW_SIZE.height
const SYNTHETIC_PREVIEW_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='

const cache = new Map<string, TabPreviewSource>()
const inflight = new Map<string, Promise<TabPreviewSource | null>>()
subscribeTabPreviewPolicy(() => { cache.clear(); inflight.clear() })

function tabPreviewIdentity(tab: Pick<TabPreviewTab, 'tabId' | 'url'>): TabPreviewIdentity {
  const tabId = Number(tab.tabId)
  // One id per tab: the preview's WebContents id is the tab id.
  const webContentsId = tabId
  return {
    tabId,
    webContentsId,
    url: typeof tab.url === 'string' ? tab.url : '',
  }
}

function identityKey(identity: TabPreviewIdentity): string {
  return `${identity.tabId}:${identity.webContentsId}:${identity.url}`
}

export function isTabPreviewIdentityForTab(
  tab: Pick<TabPreviewTab, 'tabId' | 'url'> & { webContentsId?: number },
  identity: TabPreviewIdentity,
): boolean {
  const current = tabPreviewIdentity(tab)
  return current.tabId === identity.tabId &&
    current.webContentsId === identity.webContentsId &&
    current.url === identity.url
}

function cachedByTabId(tabId: number): TabPreviewSource | undefined {
  let newest: TabPreviewSource | undefined
  for (const source of cache.values()) {
    if (source.identity.tabId !== tabId) continue
    if (!newest || source.capturedAt > newest.capturedAt) {
      newest = source
    }
  }
  return newest
}

function bytesToDataUri(bytes: Uint8Array | null | undefined, type = 'image/png'): Promise<string | null> {
  if (!bytes || bytes.length === 0) return Promise.resolve(null)
  const buffer = new ArrayBuffer(bytes.byteLength)
  const view = new Uint8Array(buffer)
  view.set(bytes)
  const blob = new Blob([view], { type })
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onerror = () => resolve(null)
    reader.onload = () => {
      const result = reader.result
      resolve(typeof result === 'string' ? result : null)
    }
    reader.readAsDataURL(blob)
  })
}

function blobToDataUri(blob: Blob): Promise<string | null> {
  if (typeof FileReader === 'undefined') {
    return blob.arrayBuffer()
      .then((buffer) => {
        const bytes = new Uint8Array(buffer)
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
      })
      .catch(() => null)
  }

  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onerror = () => resolve(null)
    reader.onload = () => {
      const result = reader.result
      resolve(typeof result === 'string' ? result : null)
    }
    reader.readAsDataURL(blob)
  })
}

function ellipsizeCanvasText(
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (context.measureText(text).width <= maxWidth) return text
  let next = text
  while (next.length > 1 && context.measureText(`${next}...`).width > maxWidth) {
    next = next.slice(0, -1)
  }
  return `${next}...`
}

function displayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`
    }
  } catch {
    // Fall through to raw display.
  }
  return rawUrl || 'New Tab'
}

function firstTitleLetter(title: string): string {
  const trimmed = title.trim()
  return (trimmed[0] || 'S').toUpperCase()
}

async function drawFavicon(
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  faviconDataUri: string | null,
  title: string,
): Promise<void> {
  const x = 24
  const y = 24
  const size = 44

  if (faviconDataUri && typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    try {
      const response = await fetch(faviconDataUri)
      const blob = await response.blob()
      const bitmap = await createImageBitmap(blob)
      context.drawImage(bitmap, x, y, size, size)
      bitmap.close()
      return
    } catch {
      // Use the letter fallback below.
    }
  }

  context.fillStyle = '#4f8cff'
  context.beginPath()
  context.roundRect(x, y, size, size, 12)
  context.fill()
  context.fillStyle = '#ffffff'
  context.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(firstTitleLetter(title), x + size / 2, y + size / 2 + 1)
}

async function createSyntheticPreviewDataUri(
  tab: TabPreviewTab,
  faviconDataUri: string | null,
): Promise<string> {
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(PREVIEW_WIDTH, PREVIEW_HEIGHT)
      : typeof document !== 'undefined'
        ? document.createElement('canvas')
        : null
    if (!canvas) return SYNTHETIC_PREVIEW_DATA_URI
    canvas.width = PREVIEW_WIDTH
    canvas.height = PREVIEW_HEIGHT
    const context = canvas.getContext('2d') as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null
    if (!context) return SYNTHETIC_PREVIEW_DATA_URI

    const title = tab.displayTitle || tab.title || displayUrl(tab.url)
    const subtitle = displayUrl(tab.url)

    context.fillStyle = '#20242c'
    context.fillRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT)
    context.fillStyle = '#2d3440'
    context.fillRect(0, 0, PREVIEW_WIDTH, 8)
    context.fillStyle = '#171a20'
    context.fillRect(0, PREVIEW_HEIGHT - 32, PREVIEW_WIDTH, 32)

    await drawFavicon(context, faviconDataUri, title)

    context.textAlign = 'left'
    context.textBaseline = 'alphabetic'
    context.fillStyle = '#f4f7fb'
    context.font = '600 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    context.fillText(ellipsizeCanvasText(context, title, 184), 82, 48)
    context.fillStyle = '#aab4c4'
    context.font = '13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    context.fillText(ellipsizeCanvasText(context, subtitle, 216), 24, 105)
    context.fillStyle = '#5e6878'
    context.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    context.fillText('Preview pending', 24, 146)

    if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      return await blobToDataUri(blob) ?? SYNTHETIC_PREVIEW_DATA_URI
    }
    if ('toDataURL' in canvas && typeof canvas.toDataURL === 'function') {
      return canvas.toDataURL('image/png')
    }
  } catch {
    // Fall through to fixed PNG.
  }
  return SYNTHETIC_PREVIEW_DATA_URI
}

export function getCachedTabPreviewSource(
  tab: number | (Pick<TabPreviewTab, 'tabId' | 'url'> & { webContentsId?: number }),
): TabPreviewSource | undefined {
  if (!canUseTabPreview()) return undefined
  if (typeof tab === 'number') return cachedByTabId(tab)
  return cache.get(identityKey(tabPreviewIdentity(tab)))
}

export function getCachedTabPreviewPaneSource(
  tab: number | (Pick<TabPreviewTab, 'tabId' | 'url'> & { webContentsId?: number }),
): string | undefined {
  return getCachedTabPreviewSource(tab)?.previewDataUri
}

export function hasRealTabPreviewSource(source: TabPreviewSource | undefined): boolean {
  return Boolean(
    source?.previewDataUri &&
    source.previewSource !== 'synthetic',
  )
}

export function pruneTabPreviewSources(activeTabIds: ReadonlySet<number>): void {
  for (const [key, source] of cache) {
    if (!activeTabIds.has(source.identity.tabId)) cache.delete(key)
  }
  for (const [key, task] of inflight) {
    void task
    const tabId = Number(key.split(':', 1)[0])
    if (!activeTabIds.has(tabId)) inflight.delete(key)
  }
}

export async function ensureSyntheticTabPreviewSource(tab: TabPreviewTab): Promise<TabPreviewSource> {
  const identity = tabPreviewIdentity(tab)
  const key = identityKey(identity)
  const generation = tabPreviewPolicy().generation
  const existing = cache.get(key)
  if (existing?.previewDataUri && canUseTabPreview()) return existing

  const favicon = tab.favicons[0]
  const faviconDataUri = getCachedFaviconDataUri(favicon) ?? await ensureFaviconDataUri(favicon)
  const previewDataUri = await createSyntheticPreviewDataUri(tab, faviconDataUri)
  const next: TabPreviewSource = {
    ...existing,
    capturedAt: Date.now(),
    identity,
    previewDataUri,
    previewSource: 'synthetic',
    thumbnailDataUri: existing?.thumbnailDataUri ?? faviconDataUri ?? undefined,
    thumbnailSource: existing?.thumbnailSource ?? (faviconDataUri ? 'favicon' : undefined),
  }
  if (!canUseTabPreview(generation)) return { capturedAt: Date.now(), identity }
  cache.set(key, next)
  return next
}

export function setLiveCapturedTabPreviewSource(
  tab: TabPreviewTab,
  previewDataUri: string | null | undefined,
): TabPreviewSource | null {
  if (!previewDataUri || !canUseTabPreview()) return null
  const identity = tabPreviewIdentity(tab)
  const key = identityKey(identity)
  const existing = cache.get(key)
  const next: TabPreviewSource = {
    ...existing,
    capturedAt: Date.now(),
    identity,
    previewDataUri,
    previewSource: 'live-capture',
  }
  cache.set(key, next)
  return next
}

export async function ensureTabPreviewSource(
  wc: PreviewCapableWebContents | null | undefined,
  tab: TabPreviewTab,
  options: EnsureTabPreviewSourceOptions = {},
): Promise<TabPreviewSource | null> {
  const identity = tabPreviewIdentity(tab)
  const key = identityKey(identity)
  const getPreview = wc?.getPreview
  if (!getPreview || !tab.tabId || !canUseTabPreview()) return null
  const generation = tabPreviewPolicy().generation

  const logicalSize = options.previewSize ?? TAB_PREVIEW_SIZE
  const previewSize = {
    width: Math.max(2, Math.round(logicalSize.width * TAB_PREVIEW_CAPTURE_SCALE)),
    height: Math.max(2, Math.round(logicalSize.height * TAB_PREVIEW_CAPTURE_SCALE)),
  }
  // A small split-pane request must not satisfy a concurrent full-card request.
  const requestKey = `${key}:${previewSize.width}x${previewSize.height}:${Boolean(options.upgradeCachedPreview)}`
  const existing = inflight.get(requestKey)
  if (existing) return existing

  const task = (async () => {
    try {
      const request = {
        includeThumbnail: true,
        includePreview: true,
        preferLastFrame: true,
        previewSize,
      }
      let result = await getPreview.call(wc, request)
      if (!canUseTabPreview(generation) || (options.isCurrentIdentity && !options.isCurrentIdentity(identity))) return null
      if (!result) return cache.get(key) ?? null

      // The fork's last-frame fast path ignores previewSize. Upgrade a small
      // cached frame once through its native capture API, without selecting
      // the tab. A missing/discarded surface can still return the old frame.
      if (options.upgradeCachedPreview && (result.previewSource === 'last-frame' || result.previewFromLastFrame) &&
          (!(result.previewWidth && result.previewWidth >= previewSize.width) ||
           !(result.previewHeight && result.previewHeight >= previewSize.height))) {
        try {
          const upgraded = await getPreview.call(wc, { ...request, preferLastFrame: false })
          if (upgraded?.previewPngData?.length) result = upgraded
        } catch {
          // Keep the available cached image if the tab surface disappeared.
        }
        if (!canUseTabPreview(generation) || (options.isCurrentIdentity && !options.isCurrentIdentity(identity))) return null
      }

      const [nativeThumbnail, nativePreview] = await Promise.all([
        bytesToDataUri(result.thumbnailPngData),
        bytesToDataUri(result.previewPngData),
      ])
      if (!canUseTabPreview(generation) || (options.isCurrentIdentity && !options.isCurrentIdentity(identity))) return null

      const favicon = tab.favicons[0]
      const faviconThumbnail = nativeThumbnail
        ? null
        : getCachedFaviconDataUri(favicon) ?? await ensureFaviconDataUri(favicon)
      const thumbnailDataUri = nativeThumbnail ?? faviconThumbnail ?? undefined
      const previous = cache.get(key)
      const retainedPreview = nativePreview
        ? null
        : hasRealTabPreviewSource(previous) ? previous?.previewDataUri : null
      if (!canUseTabPreview(generation) || (options.isCurrentIdentity && !options.isCurrentIdentity(identity))) return null

      const next: TabPreviewSource = {
        capturedAt: result.previewCapturedAt && result.previewCapturedAt > 0
          ? result.previewCapturedAt
          : Date.now(),
        identity,
        previewDataUri: nativePreview ?? retainedPreview ?? undefined,
        previewSource: nativePreview
          ? result.previewSource === 'last-frame' ? 'last-frame' : 'native'
          : retainedPreview ? previous?.previewSource : undefined,
        thumbnailDataUri,
        thumbnailSource: nativeThumbnail ? 'native' : faviconThumbnail ? 'favicon' : undefined,
      }
      cache.set(key, next)
      return next
    } catch {
      if (!canUseTabPreview(generation) || (options.isCurrentIdentity && !options.isCurrentIdentity(identity))) return null
      return cache.get(key) ?? null
    }
  })().finally(() => {
    if (inflight.get(requestKey) === task) inflight.delete(requestKey)
  })

  inflight.set(requestKey, task)
  return task
}
