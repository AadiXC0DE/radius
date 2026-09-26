import {
  PAGE_ZOOM_INDICATOR_EVENT,
  type PageZoomIndicatorEventDetail,
  type PageZoomIndicatorState,
} from '@shared/page-zoom'

interface RendererPageZoomIndicatorEventHost {
  addEventListener: (type: string, listener: EventListener) => void
  removeEventListener: (type: string, listener: EventListener) => void
}

function createWindowEventHost(): RendererPageZoomIndicatorEventHost | null {
  return typeof window === 'undefined' ? null : window
}

function indicatorFromEvent(event: Event): {
  indicator: PageZoomIndicatorState
  tabId: number
} | null {
  const detail = (event as CustomEvent<PageZoomIndicatorEventDetail>).detail
  if (
    !detail ||
    !Number.isSafeInteger(detail.tabId) ||
    detail.tabId <= 0 ||
    !Number.isSafeInteger(detail.sequence) ||
    !Number.isSafeInteger(detail.occurredAtMs) ||
    detail.occurredAtMs <= 0 ||
    !Number.isFinite(detail.zoomPercent) ||
    (detail.command !== 'in' && detail.command !== 'out' && detail.command !== 'reset')
  ) return null
  return {
    indicator: {
      sequence: detail.sequence,
      command: detail.command,
      zoomPercent: Math.round(detail.zoomPercent),
      occurredAtMs: detail.occurredAtMs,
    },
    tabId: detail.tabId,
  }
}

/** Window-lifetime, framework-independent projection of page zoom commands. */
export class RendererPageZoomIndicatorService {
  private readonly indicatorsByTabId = new Map<number, PageZoomIndicatorState>()
  private readonly listeners = new Set<() => void>()
  private listening = false
  private revision = 0

  constructor(private readonly host: RendererPageZoomIndicatorEventHost | null) {}

  readonly getSnapshot = (): number => this.revision

  readonly getIndicator = (tabId: number | null): PageZoomIndicatorState | null => (
    tabId === null ? null : this.indicatorsByTabId.get(tabId) ?? null
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    const shouldStart = this.listeners.size === 0
    this.listeners.add(listener)
    if (shouldStart) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  private readonly handleZoomIndicator = (event: Event): void => {
    const next = indicatorFromEvent(event)
    if (!next) return
    const current = this.indicatorsByTabId.get(next.tabId)
    if (
      current?.sequence === next.indicator.sequence &&
      current.command === next.indicator.command &&
      current.zoomPercent === next.indicator.zoomPercent &&
      current.occurredAtMs === next.indicator.occurredAtMs
    ) return
    this.indicatorsByTabId.set(next.tabId, next.indicator)
    this.revision += 1
    for (const listener of this.listeners) listener()
  }

  private start(): void {
    if (this.listening || !this.host) return
    this.listening = true
    this.host.addEventListener(PAGE_ZOOM_INDICATOR_EVENT, this.handleZoomIndicator)
  }

  private stop(): void {
    if (!this.listening || !this.host) return
    this.listening = false
    this.host.removeEventListener(PAGE_ZOOM_INDICATOR_EVENT, this.handleZoomIndicator)
  }
}

export const rendererPageZoomIndicatorService = new RendererPageZoomIndicatorService(
  createWindowEventHost(),
)
