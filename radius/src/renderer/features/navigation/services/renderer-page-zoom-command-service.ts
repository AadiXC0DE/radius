import {
  applyPageZoom,
  PAGE_ZOOM_INDICATOR_EVENT,
  type PageZoomCommand,
  type PageZoomIndicatorEventDetail,
  type PageZoomTarget,
  zoomFactorToPercent,
  zoomLevelToFactor,
} from '@shared/page-zoom'
import { logShortcutDebug } from '@renderer/lib/shortcuts/shortcut-debug'

export type RendererPageZoomCommandTarget = PageZoomTarget & {
  id: number
  url?: string
}

export interface RendererPageZoomCommandHost {
  now: () => number
  publish: (detail: PageZoomIndicatorEventDetail) => void
  log: (stage: string, detail: Record<string, unknown>) => void
}

function createWindowPageZoomCommandHost(): RendererPageZoomCommandHost {
  return {
    now: Date.now,
    publish: (detail) => {
      window.dispatchEvent(new CustomEvent(PAGE_ZOOM_INDICATOR_EVENT, { detail }))
    },
    log: logShortcutDebug,
  }
}

function readPageZoomValue(
  target: PageZoomTarget | null,
  method: 'getZoomFactor' | 'getZoomLevel',
): number | string | null {
  const read = target?.[method]
  if (typeof read !== 'function') return null
  try {
    return read.call(target)
  } catch (error) {
    return `<threw: ${error instanceof Error ? error.message : String(error)}>`
  }
}

/**
 * Framework-independent page-zoom command boundary.
 *
 * Electron's WebContents remains authoritative for the committed zoom factor.
 * This service applies one browser mutation, reads the resulting value back,
 * and publishes a timestamped semantic event for AppKit presentation.
 */
export class RendererPageZoomCommandService {
  private sequence = 0

  constructor(private readonly host: RendererPageZoomCommandHost) {}

  execute(
    target: RendererPageZoomCommandTarget | null | undefined,
    command: PageZoomCommand,
  ): boolean {
    if (!target || !Number.isSafeInteger(target.id) || target.id <= 0) {
      this.host.log('tabs.pageZoom', {
        command,
        targetKind: 'none',
        activeWebContentsId: null,
        url: null,
        applied: false,
        error: 'missing-active-web-contents',
      })
      return false
    }

    const beforeFactor = readPageZoomValue(target, 'getZoomFactor')
    const beforeLevel = readPageZoomValue(target, 'getZoomLevel')
    const applied = applyPageZoom(target, command)
    const afterFactor = readPageZoomValue(target, 'getZoomFactor')
    const afterLevel = readPageZoomValue(target, 'getZoomLevel')
    const afterFactorNumber = typeof afterFactor === 'number' ? afterFactor : null
    const afterLevelNumber = typeof afterLevel === 'number' ? afterLevel : null
    const zoomPercent = afterFactorNumber !== null
      ? zoomFactorToPercent(afterFactorNumber)
      : afterLevelNumber !== null
        ? zoomFactorToPercent(zoomLevelToFactor(afterLevelNumber))
        : null

    this.host.log('tabs.pageZoom', {
      command,
      targetKind: 'webContents-handle',
      activeWebContentsId: target.id,
      url: target.url ?? null,
      hasGetZoomFactor: typeof target.getZoomFactor === 'function',
      hasSetZoomFactor: typeof target.setZoomFactor === 'function',
      hasGetZoomLevel: typeof target.getZoomLevel === 'function',
      hasSetZoomLevel: typeof target.setZoomLevel === 'function',
      beforeFactor,
      afterFactor,
      beforeLevel,
      afterLevel,
      applied,
    })

    if (!applied || zoomPercent === null) return applied
    this.sequence += 1
    this.host.publish({
      sequence: this.sequence,
      tabId: target.id,
      command,
      zoomPercent,
      occurredAtMs: this.host.now(),
    })
    return true
  }
}

export const rendererPageZoomCommandService = new RendererPageZoomCommandService(
  createWindowPageZoomCommandHost(),
)
