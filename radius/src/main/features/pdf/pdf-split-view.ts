import { app, webContents, type WebContents, type WebFrameMain } from 'electron'
import { isPdfViewerFrame, pdfSplitViewScript, splitPdfTabIds } from './pdf-split-view-policy'

const splits = new Map<string, Set<number>>()
const knownTabs = new Set<number>()
const applied = new WeakMap<WebFrameMain, boolean>()
const watched = new WeakSet<WebContents>()
const pending = new Set<number>()
let enabled = true
let initialized = false

function schedule(id: number): void {
  if (!initialized || pending.has(id)) return
  pending.add(id)
  queueMicrotask(() => {
    pending.delete(id)
    const page = webContents.fromId(id)
    if (!page || page.isDestroyed()) { knownTabs.delete(id); return }
    const fit = enabled && [...splits.values()].some(ids => ids.has(id))
    for (const frame of page.mainFrame.framesInSubtree) {
      if (!isPdfViewerFrame(frame.url) || applied.get(frame) === fit) continue
      // Serialize changes per frame: a stale request must not win a toggle or
      // unsplit race. JS tasks execute in dispatch order; recheck after reply.
      applied.set(frame, fit)
      void frame.executeJavaScript(pdfSplitViewScript(fit)).then(ok => {
        if (!ok && applied.get(frame) === fit) applied.delete(frame)
      }).catch(() => { if (applied.get(frame) === fit) applied.delete(frame) })
    }
  })
}

function watch(page: WebContents): void {
  if (watched.has(page)) return
  watched.add(page)
  const refresh = () => {
    if (page.isDestroyed()) return
    // A new document in a reused frame needs the current policy again.
    for (const frame of page.mainFrame.framesInSubtree) applied.delete(frame)
    if (knownTabs.has(page.id)) schedule(page.id)
  }
  page.on('did-frame-finish-load', refresh)
  page.on('did-stop-loading', refresh)
  page.once('destroyed', () => { knownTabs.delete(page.id) })
}

export function initializePdfSplitView(fit: boolean): void {
  enabled = fit
  if (!initialized) {
    initialized = true
    app.on('web-contents-created', (_event, page) => watch(page))
    for (const page of webContents.getAllWebContents()) watch(page)
  }
  for (const id of knownTabs) schedule(id)
}

export function syncPdfSplitView(shellId: string, slots: Parameters<typeof splitPdfTabIds>[0] | null): void {
  const previous = splits.get(shellId) ?? new Set<number>()
  const next = slots ? splitPdfTabIds(slots) : new Set<number>()
  if (slots) splits.set(shellId, next)
  else splits.delete(shellId)
  for (const id of new Set([...previous, ...next])) {
    knownTabs.add(id)
    if (previous.has(id) !== next.has(id)) schedule(id)
  }
}
