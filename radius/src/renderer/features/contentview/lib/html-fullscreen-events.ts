import { permissionSiteTrace } from '@renderer/shared/permission-site-trace'

export const CONTENTVIEW_HTML_FULLSCREEN_CHANGE_EVENT =
  'browser-shell:contentview-html-fullscreen-change'

export interface ContentViewHtmlFullscreenChangeDetail {
  webContentsId: number
  fullscreen: boolean
  source?: string
}

interface RequestContentViewHtmlFullscreenOptions extends ContentViewHtmlFullscreenChangeDetail {
  url?: string | null
}

function normalizeWebContentsId(value: unknown): number | null {
  const webContentsId = Number(value)
  return Number.isInteger(webContentsId) && webContentsId > 0 ? webContentsId : null
}

function rendererViewportForTrace(): Record<string, unknown> {
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    devicePixelRatio: window.devicePixelRatio,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    screenAvailWidth: window.screen.availWidth,
    screenAvailHeight: window.screen.availHeight,
    rootClientWidth: document.documentElement.clientWidth,
    rootClientHeight: document.documentElement.clientHeight,
    rootDatasetFullscreen:
      document.documentElement.dataset.contentviewHtmlFullscreen ?? null,
    rootDatasetFullscreenWebContentsId:
      document.documentElement.dataset.contentviewHtmlFullscreenWebcontentsId ?? null,
  }
}

export function parseContentViewHtmlFullscreenChangeDetail(
  value: unknown,
): ContentViewHtmlFullscreenChangeDetail | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const webContentsId = normalizeWebContentsId(record.webContentsId)
  if (webContentsId === null || typeof record.fullscreen !== 'boolean') return null
  return {
    webContentsId,
    fullscreen: record.fullscreen,
    source: typeof record.source === 'string' ? record.source : undefined,
  }
}

export function dispatchContentViewHtmlFullscreenChange(
  detail: ContentViewHtmlFullscreenChangeDetail,
): void {
  window.dispatchEvent(
    new CustomEvent<ContentViewHtmlFullscreenChangeDetail>(
      CONTENTVIEW_HTML_FULLSCREEN_CHANGE_EVENT,
      { detail },
    ),
  )
}

export function requestContentViewHtmlFullscreenSync({
  webContentsId,
  fullscreen,
  source,
  url,
}: RequestContentViewHtmlFullscreenOptions): Promise<boolean> {
  const normalizedWebContentsId = normalizeWebContentsId(webContentsId)
  if (normalizedWebContentsId === null) {
    permissionSiteTrace('radius.renderer.fullscreen', 'ignored invalid html fullscreen sync', {
      webContentsId,
      fullscreen,
      source,
      url,
    })
    return Promise.resolve(false)
  }

  const detail: ContentViewHtmlFullscreenChangeDetail = {
    webContentsId: normalizedWebContentsId,
    fullscreen,
    source,
  }
  permissionSiteTrace('radius.renderer.fullscreen', '[H18][H19] request html fullscreen sync', {
    ...detail,
    url: url ?? null,
    rendererViewport: rendererViewportForTrace(),
  })

  dispatchContentViewHtmlFullscreenChange(detail)
  permissionSiteTrace('radius.renderer.fullscreen', '[H18][H19] html fullscreen state dispatched', {
    ...detail,
    rendererViewport: rendererViewportForTrace(),
  })
  return Promise.resolve(true)
}
