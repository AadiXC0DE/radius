import { ensureFaviconDataUri, getCachedFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

export type PreviewCapableWebContents = WebContentsHandle & {
  getPreview?: (options?: {
    includeThumbnail?: boolean
    includePreview?: boolean
    previewSize?: { width: number; height: number }
  }) => Promise<{
    title: string
    url: string
    thumbnailPngData: Uint8Array | null
    previewPngData: Uint8Array | null
    thumbnailError: string
    previewError: string
  } | null>
}

export interface TabPreviewSource {
  previewDataUri?: string
  thumbnailDataUri?: string
  thumbnailSource?: 'favicon' | 'native'
}

const PREVIEW_WIDTH = 264
const PREVIEW_HEIGHT = 168

const cache = new Map<number, TabPreviewSource>()
const inflight = new Map<number, Promise<TabPreviewSource | null>>()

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

export function getCachedTabPreviewSource(tabId: number): TabPreviewSource | undefined {
  return cache.get(tabId)
}

export function getCachedTabPreviewPaneSource(tabId: number): string | undefined {
  const source = cache.get(tabId)
  if (!source) return undefined
  if (source.previewDataUri) return source.previewDataUri
  return source.thumbnailSource === 'native' ? source.thumbnailDataUri : undefined
}

export function pruneTabPreviewSources(activeTabIds: ReadonlySet<number>): void {
  for (const tabId of cache.keys()) {
    if (!activeTabIds.has(tabId)) cache.delete(tabId)
  }
}

export async function ensureTabPreviewSource(
  wc: PreviewCapableWebContents | null | undefined,
  tab: Pick<BrowserTab, 'favicons' | 'tabId' | 'title' | 'url'>,
): Promise<TabPreviewSource | null> {
  const getPreview = wc?.getPreview
  if (!getPreview || !tab.tabId) return null

  const existing = inflight.get(tab.tabId)
  if (existing) return existing

  const task = (async () => {
    try {
      const result = await getPreview.call(wc, {
        includeThumbnail: true,
        includePreview: true,
        previewSize: { width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT },
      })
      if (!result) return null

      const [nativeThumbnail, nativePreview] = await Promise.all([
        bytesToDataUri(result.thumbnailPngData),
        bytesToDataUri(result.previewPngData),
      ])

      const favicon = tab.favicons[0]
      const faviconThumbnail = nativeThumbnail
        ? null
        : getCachedFaviconDataUri(favicon) ?? await ensureFaviconDataUri(favicon)
      const thumbnailDataUri = nativeThumbnail ?? faviconThumbnail ?? undefined

      const next: TabPreviewSource = {
        previewDataUri: nativePreview ?? undefined,
        thumbnailDataUri,
        thumbnailSource: nativeThumbnail ? 'native' : faviconThumbnail ? 'favicon' : undefined,
      }
      cache.set(tab.tabId, next)
      return next
    } catch {
      return null
    } finally {
      inflight.delete(tab.tabId)
    }
  })()

  inflight.set(tab.tabId, task)
  return task
}
