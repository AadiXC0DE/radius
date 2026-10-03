export interface PrintPreviewOwnerCandidate {
  active?: boolean
  destroyed?: boolean
  id?: number
  url?: string
  webContentsId?: number
}

export interface PrintPreviewOwnerSelection {
  openerTabId?: number
  previewBrowserTabId?: number
  previewWebContentsId: number
  tabs: readonly PrintPreviewOwnerCandidate[]
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null
}

function candidateTabId(candidate: PrintPreviewOwnerCandidate): number | null {
  return positiveInteger(candidate.id) ?? positiveInteger(candidate.webContentsId)
}

function isEligibleOwner(
  candidate: PrintPreviewOwnerCandidate,
  selection: PrintPreviewOwnerSelection,
): boolean {
  const tabId = candidateTabId(candidate)
  if (tabId === null || candidate.destroyed === true) return false
  if (tabId === positiveInteger(selection.previewBrowserTabId)) return false
  if (positiveInteger(candidate.webContentsId) === selection.previewWebContentsId) return false
  return !candidate.url?.startsWith('chrome://print')
}

/** Selects the stable browser-tab owner for a main-owned print preview. */
export function resolvePrintPreviewOwnerTabId(
  selection: PrintPreviewOwnerSelection,
): number | undefined {
  const eligible = selection.tabs.filter((candidate) => (
    isEligibleOwner(candidate, selection)
  ))
  const openerTabId = positiveInteger(selection.openerTabId)
  const owner = (
    openerTabId === null
      ? null
      : eligible.find((candidate) => candidateTabId(candidate) === openerTabId)
  ) ?? eligible.find((candidate) => candidate.active === true) ?? eligible[0]
  return owner ? candidateTabId(owner) ?? undefined : undefined
}
