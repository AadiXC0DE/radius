// Pure helpers for the per-cell native find-in-page integration. The
// hook side wires these up to the contentview's `found-in-page` event
// and the cross-window `browser-shell:find-command` custom event.

export const FIND_COMMAND_EVENT = 'browser-shell:find-command'

export type FindCommand = 'open' | 'next' | 'previous'

export type FindCommandEventDetail = {
  command?: FindCommand
  query?: string
}

export interface FoundInPageResult {
  activeMatchOrdinal?: number
  activeMatch?: number
  activeOrdinal?: number
  active_match_ordinal?: number
  final?: boolean
  finalUpdate?: boolean
  matches?: number
  matchCount?: number
  totalMatches?: number
  requestId?: number
}

export function getFoundInPageResult(event: Event): FoundInPageResult | null {
  const eventWithResult = event as Event & {
    activeMatch?: number
    activeMatchOrdinal?: number
    activeOrdinal?: number
    active_match_ordinal?: number
    detail?: FoundInPageResult & { result?: FoundInPageResult }
    finalUpdate?: boolean
    matchCount?: number
    matches?: number
    result?: FoundInPageResult
    totalMatches?: number
  }
  return (
    eventWithResult.result ??
    eventWithResult.detail?.result ??
    eventWithResult.detail ??
    eventWithResult
  )
}

export function firstFiniteNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

export function firstNonNegativeFiniteNumber(...values: unknown[]): number | null {
  const value = firstFiniteNumber(...values)
  return value !== null && value >= 0 ? value : null
}

export function getFoundInPageFinalUpdate(result: FoundInPageResult): boolean {
  return result.finalUpdate === true || result.final === true
}

export function getViewportRect(element: HTMLElement | null) {
  if (!element) return { x: 0, y: 0, width: 0, height: 0 }
  const rect = element.getBoundingClientRect()
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  }
}
