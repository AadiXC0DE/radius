type SplitNode = { kind: 'leaf'; tabId: number } | { kind: 'split'; children: readonly SplitNode[] }

/** Read-only projection of native split membership, never a second tab model. */
export function splitPdfTabIds(slots: readonly { root: SplitNode }[]): Set<number> {
  const leaves = (node: SplitNode): number[] => node.kind === 'leaf' ? [node.tabId] : node.children.flatMap(leaves)
  return new Set(slots.flatMap(slot => {
    const ids = leaves(slot.root)
    return ids.length > 1 ? ids : []
  }))
}

export function isPdfViewerFrame(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:' && parsed.hostname === 'mhjfbmdgcfjbbpaeojofohoefgiehjai'
      && parsed.pathname === '/index.html'
  } catch { return false }
}

/** Only a boolean crosses into the bundled PDF viewer, never arbitrary script from a page. */
export function pdfSplitViewScript(enabled: boolean): string {
  return `(()=>{if(location.protocol!=='chrome-extension:' || location.hostname!=='mhjfbmdgcfjbbpaeojofohoefgiehjai' || location.pathname!=='/index.html')return false;const v=document.querySelector('pdf-viewer');return typeof v?.setSplitViewFitWidth==='function' && v.setSplitViewFitWidth(${enabled});})()`
}
